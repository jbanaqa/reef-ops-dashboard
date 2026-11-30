import { createHmac, timingSafeEqual } from "node:crypto";

const CORALS = "corals-anonymous.myshopify.com";
const MACRO = "macroalgaefarms.myshopify.com";
const MACRO_CANONICAL = "coralsanonymouswholesale.myshopify.com";
const MAX_ID_TOKEN_LIFETIME_SECONDS = 60;
const CLOCK_TOLERANCE_SECONDS = 10;

export type ShopifyOfferReportSession = {
  shop: typeof CORALS | typeof MACRO;
  userId: string;
};
export type ShopifyOfferReportSessionOptions = {
  env?: Record<string, string | undefined>;
  /** Epoch milliseconds. */
  now?: number;
};

function configuredShop(shop: unknown): ShopifyOfferReportSession["shop"] | null {
  if (shop === CORALS) return CORALS;
  if (shop === MACRO || shop === MACRO_CANONICAL) return MACRO;
  return null;
}

function decode(part: string): Record<string, unknown> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(part)) return null;
  const bytes = Buffer.from(part, "base64url");
  if (bytes.toString("base64url") !== part) return null;
  const value: unknown = JSON.parse(bytes.toString("utf8"));
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

/** Authenticates Shopify App Home staff identity for this shop's report only. */
export function verifyShopifyOfferReportSession(
  authorization: string | null,
  { env = process.env, now = Date.now() }: ShopifyOfferReportSessionOptions = {},
): ShopifyOfferReportSession | null {
  const clientId = env.REEF_OPS_POST_PURCHASE_CLIENT_ID;
  const secret = env.REEF_OPS_POST_PURCHASE_CLIENT_SECRET;
  const primaryShop = configuredShop(env.REEF_OPS_POST_PURCHASE_SHOP);
  // Display enable/pause flags never grant or revoke staff identity. The app
  // credentials and explicitly configured known tenants are the authority.
  if (!clientId || !secret || !primaryShop || typeof authorization !== "string" || authorization.length > 8192) return null;
  const bearer = authorization.match(/^Bearer ([A-Za-z0-9_.-]+)$/i);
  if (!bearer) return null;
  const parts = bearer[1].split(".");
  if (parts.length !== 3 || !/^[A-Za-z0-9_-]{43}$/.test(parts[2])) return null;

  try {
    const header = decode(parts[0]);
    if (header?.alg !== "HS256" || (header.typ !== undefined && header.typ !== "JWT") || "crit" in header) return null;
    const expected = createHmac("sha256", secret).update(`${parts[0]}.${parts[1]}`).digest("base64url");
    if (!timingSafeEqual(Buffer.from(parts[2], "ascii"), Buffer.from(expected, "ascii"))) return null;
    const claims = decode(parts[1]);
    if (!claims || claims.aud !== clientId || typeof claims.dest !== "string") return null;

    // Compare the raw signed issuer/destination before normalizing the two
    // previously verified Macro aliases. No custom domain, port, userinfo,
    // suffix match, query parameter or request-body shop can establish identity.
    const destination = claims.dest.match(/^https:\/\/([a-z0-9-]+\.myshopify\.com)$/);
    if (!destination || claims.iss !== `https://${destination[1]}/admin`) return null;
    const shop = configuredShop(destination[1]);
    const additionalShop = configuredShop(env.REEF_OPS_POST_PURCHASE_ADDITIONAL_SHOP);
    if (!shop || (shop !== primaryShop && shop !== additionalShop)) return null;

    const current = Math.floor(now / 1000);
    const { iat, nbf, exp, sub } = claims;
    if (!Number.isSafeInteger(current) || current <= 0 ||
        typeof iat !== "number" || !Number.isSafeInteger(iat) || iat <= 0 ||
        typeof nbf !== "number" || !Number.isSafeInteger(nbf) || nbf <= 0 ||
        typeof exp !== "number" || !Number.isSafeInteger(exp) ||
        exp <= current || exp <= iat || exp <= nbf ||
        exp - iat > MAX_ID_TOKEN_LIFETIME_SECONDS || exp - nbf > MAX_ID_TOKEN_LIFETIME_SECONDS ||
        iat > current + CLOCK_TOLERANCE_SECONDS || nbf > current + CLOCK_TOLERANCE_SECONDS ||
        typeof sub !== "string" || !/^[1-9]\d{0,19}$/.test(sub)) return null;

    // A signed user identity carries no Shopify staff permission claims. This
    // return value must not authorize another shop or general dashboard access.
    return { shop, userId: sub };
  } catch {
    return null;
  }
}
