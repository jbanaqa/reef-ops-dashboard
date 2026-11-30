import { setTimeout as delay } from "node:timers/promises";
import { loadApprovedProducts } from "./catalog";
import { changesetId, readCheckoutSession, readToken, signToken } from "./checkout-token";
import { asObject, isOfferQuantity, isPostPurchaseMerchandise, isShopifyId, postPurchaseCheckoutDomains, readPostPurchaseConfigs, selectAvailableProducts } from "./offers";
import { loadPostPurchaseRecommendations } from "./recommendation-store";
import { rankOfferCandidates, type PairCounts } from "./recommendations";
import { readPostPurchaseSettings, type PostPurchaseSettings } from "./settings";

const OPTIONAL_READ_WAIT_MS = 175;

async function optionalRead<T>(load: () => Promise<T>) {
  const wait = new AbortController();
  try {
    return await Promise.race([
      Promise.resolve().then(load),
      delay(OPTIONAL_READ_WAIT_MS, undefined, { signal: wait.signal }),
    ]);
  } catch {
    return undefined;
  } finally {
    wait.abort();
  }
}

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Cache-Control": "no-store",
};

function json(value: object, status = 200) {
  return Response.json(value, { status, headers });
}

export function preflight() {
  return new Response(null, { status: 204, headers });
}

async function readBody(request: Request) {
  if (Number(request.headers.get("content-length")) > 8192) return null;
  try {
    const raw = await request.text();
    return raw.length <= 8192 ? asObject(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export async function handlePostPurchase(
  request: Request,
  action: "offer" | "accept",
  { env = process.env, catalog = loadApprovedProducts, recommendations = loadPostPurchaseRecommendations,
    settings = (shop: string) => readPostPurchaseSettings(shop, { env }), now = Date.now }: {
    env?: Record<string, string | undefined>;
    catalog?: typeof loadApprovedProducts;
    recommendations?: (shop: string, now: number) => Promise<PairCounts | undefined>;
    settings?: (shop: string) => Promise<Pick<PostPurchaseSettings, "paused">>;
    now?: () => number;
  } = {},
) {
  const configs = readPostPurchaseConfigs(env);
  if (!configs.length) return action === "offer" ? json({ offers: [] }) : json({ error: "Offer unavailable" }, 503);

  const currentTime = now();
  // Each attempt verifies Shopify's HMAC before its signed domain is compared
  // against this explicitly configured tenant. Request-body domains are ignored.
  const authenticated = configs.map(config => ({
    config,
    session: readCheckoutSession(request, config.clientSecret, postPurchaseCheckoutDomains(config.shopDomain), currentTime),
  })).find(({ session }) => session);
  const session = authenticated?.session;
  if (!authenticated || !session || (action === "accept" && session.extensionPoint !== "Checkout::PostPurchase::Render")) {
    return json({ error: "Invalid checkout session" }, 401);
  }
  const { config } = authenticated;
  const { reference, purchasedProductIds, country } = session;

  const body = await readBody(request);
  if (!body || body.referenceId !== reference) return json({ error: "Invalid checkout reference" }, 400);
  if (!country) return action === "offer" ? json({ offers: [] }) : json({ error: "Offer unavailable" }, 409);
  const offerIssuer = config.selection === "history" ? "reef-ops-recommended-offer" : "reef-ops-pool-offer";

  if (action === "offer") {
    // Pausing affects newly prepared offers. Already-issued tickets still use
    // the unchanged acceptance path, including its stock and pricing checks.
    const display = await optionalRead(() => settings(config.shopDomain));
    if (display?.paused !== false) return json({ offers: [] });
    let candidates: number[];
    if (config.selection === "history") {
      if (![...purchasedProductIds].some(id => isPostPurchaseMerchandise(config.shopDomain, id))) return json({ offers: [] });
      const pairs = await optionalRead(() => recommendations(config.shopDomain, currentTime));
      candidates = rankOfferCandidates(config.shopDomain, purchasedProductIds, pairs);
    } else {
      candidates = config.approvedProductIds.filter(id => !purchasedProductIds.has(id));
    }
    if (!candidates.length) return json({ offers: [] });

    const products = await catalog(config.shopDomain, candidates, country).catch(() => []);
    const selected = selectAvailableProducts(candidates, products, config.selection);
    const expiresAt = now() + 300000;
    const offers = selected.map(product => ({
      ...product,
      expiresAt,
      id: signToken({ iss: offerIssuer, sub: reference, shop: config.shopDomain, productId: product.productId, expiresAt }, config.clientSecret),
    }));
    return json({ offers });
  }

  const ticket = typeof body.offerId === "string" ? readToken(body.offerId, config.clientSecret) : null;
  if (ticket?.iss !== offerIssuer || ticket.sub !== reference || !isShopifyId(ticket.productId)
    || (config.selection === "history" && ticket.shop !== config.shopDomain)
    || typeof ticket.expiresAt !== "number" || ticket.expiresAt <= currentTime) {
    return json({ error: "Offer expired or unavailable" }, 409);
  }
  if (!isShopifyId(body.variantId) || !isOfferQuantity(body.quantity)) return json({ error: "Invalid variant or quantity" }, 400);
  const productId = ticket.productId;
  if (purchasedProductIds.has(productId) || !isPostPurchaseMerchandise(config.shopDomain, productId) ||
    (config.selection === "pool" && !config.approvedProductIds.includes(productId))) {
    return json({ error: "Offer unavailable" }, 409);
  }
  const products = await catalog(config.shopDomain, [productId], country).catch(() => []);
  const product = products.find(item => item.productId === productId);
  if (!product?.variants.some(variant => variant.variantId === body.variantId)) return json({ error: "Variant unavailable" }, 409);

  const issuedAt = now();
  if (ticket.expiresAt <= issuedAt) return json({ error: "Offer expired or unavailable" }, 409);
  // Shopify's product offer tutorial uses a millisecond timestamp for the changeset.
  const token = signToken({
    iss: config.clientId,
    sub: reference,
    jti: changesetId(config.clientSecret, reference, productId),
    iat: issuedAt,
    changes: [{ type: "add_variant", variantId: body.variantId, quantity: body.quantity }],
  }, config.clientSecret);
  return json({ token });
}
