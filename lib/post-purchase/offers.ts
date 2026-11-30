import type { CatalogProduct } from "./catalog";

export const MAX_OFFER_QUANTITY = 15;

const CORALS_ANONYMOUS_SHOP = "corals-anonymous.myshopify.com";
const MACROALGAE_SHOP = "macroalgaefarms.myshopify.com";
const MACROALGAE_ADMIN_SHOP = "coralsanonymouswholesale.myshopify.com";
const PREFERRED_UNIT_PRICE_USD = 30;
const CORALS_SERVICE_PRODUCTS = new Set([
  9275587821794, // Shipping protection
  8132094165218, // Other shipping protection product
  8216362287330, // Box fee
]);
const MACROALGAE_SERVICE_PRODUCTS = new Set([
  9349484708099, // Shipping insurance
  9349484740867, // Shipping insurance
  9719403118851, // Gift certificate
]);

export function isMacroalgaePostPurchaseShop(shopDomain: string) {
  return shopDomain === MACROALGAE_SHOP || shopDomain === MACROALGAE_ADMIN_SHOP;
}

export function normalizePostPurchaseShopDomain(shopDomain: string) {
  return isMacroalgaePostPurchaseShop(shopDomain) ? MACROALGAE_SHOP : shopDomain;
}

export function postPurchaseCheckoutDomains(shopDomain: string): readonly string[] {
  return isMacroalgaePostPurchaseShop(shopDomain)
    ? [MACROALGAE_SHOP, MACROALGAE_ADMIN_SHOP] : [shopDomain];
}

export function isPostPurchaseMerchandise(shopDomain: string, productId: number) {
  if (isMacroalgaePostPurchaseShop(shopDomain)) return !MACROALGAE_SERVICE_PRODUCTS.has(productId);
  return shopDomain !== CORALS_ANONYMOUS_SHOP || !CORALS_SERVICE_PRODUCTS.has(productId);
}

// Additional tenants are explicitly configured and share this checkout app's
// credentials. The legacy single-shop/pool configuration remains unchanged.
export function readPostPurchaseConfigs(env: Record<string, string | undefined>) {
  const primary = readPostPurchaseConfig(env);
  if (!primary) return [];
  const configs = [{ ...primary, shopDomain: normalizePostPurchaseShopDomain(primary.shopDomain) }];
  const additional = env.REEF_OPS_POST_PURCHASE_ADDITIONAL_SHOP;
  if (primary.selection === "history" && typeof additional === "string" &&
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/.test(additional)) {
    const shopDomain = normalizePostPurchaseShopDomain(additional);
    if (shopDomain !== configs[0].shopDomain) configs.push({ ...primary, shopDomain });
  }
  return configs;
}

export function asObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

export function isShopifyId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function isShopifyIdList(value: unknown): value is number[] {
  return Array.isArray(value) && value.length <= 250 && value.every(isShopifyId);
}

export function isOfferQuantity(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_OFFER_QUANTITY;
}

export function readPostPurchaseConfig(env: Record<string, string | undefined>) {
  if (env.REEF_OPS_POST_PURCHASE_ENABLED !== "true") return null;
  const shopDomain = env.REEF_OPS_POST_PURCHASE_SHOP;
  const clientId = env.REEF_OPS_POST_PURCHASE_CLIENT_ID;
  const clientSecret = env.REEF_OPS_POST_PURCHASE_CLIENT_SECRET;
  if (!shopDomain || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/.test(shopDomain) || !clientId || !clientSecret) return null;

  if (env.REEF_OPS_POST_PURCHASE_RECOMMENDATIONS_ENABLED === "true") {
    return { shopDomain, clientId, clientSecret, selection: "history" } as const;
  }

  try {
    const raw: unknown = JSON.parse(env.REEF_OPS_POST_PURCHASE_PRODUCTS ?? "[]");
    if (!isShopifyIdList(raw) || raw.length === 0 || raw.length > 32) return null;
    const approvedProductIds = [...new Set(raw)].filter(id => isPostPurchaseMerchandise(shopDomain, id));
    return { shopDomain, clientId, clientSecret, selection: "pool", approvedProductIds } as const;
  } catch {
    return null;
  }
}

export function selectAvailableProducts(candidateIds: number[], catalog: CatalogProduct[], selection: "history" | "pool") {
  const available = new Map(catalog.filter(product => product.variants.length > 0).map(product => [product.productId, product]));
  const ranked = candidateIds.flatMap(id => {
    const product = available.get(id);
    return product ? [product] : [];
  });
  if (selection === "pool") return ranked.slice(0, 2);

  const preferred: (CatalogProduct & { defaultVariantId: number })[] = [];
  const fallback: CatalogProduct[] = [];
  for (const product of ranked) {
    const affordableVariant = product.variants.find(({ price }) => price?.currencyCode === "USD" &&
      typeof price.amount === "string" && /^\d+(?:\.\d+)?$/.test(price.amount) && Number(price.amount) < PREFERRED_UNIT_PRICE_USD);
    if (affordableVariant) preferred.push({ ...product, defaultVariantId: affordableVariant.variantId });
    else fallback.push(product);
  }
  return [...preferred, ...fallback].slice(0, 2);
}
