import { createHmac, timingSafeEqual } from "node:crypto";
import { asObject, isShopifyId } from "./offers";

export function signToken(payload: object, secret: string) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const data = `${header}.${body}`;
  return `${data}.${createHmac("sha256", secret).update(data).digest("base64url")}`;
}

export function readToken(token: string, secret: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts.every(part => /^[A-Za-z0-9_-]+$/.test(part))) return null;
  const [header, payload, signature] = parts;
  const expected = createHmac("sha256", secret).update(`${header}.${payload}`).digest("base64url");
  if (signature.length !== expected.length || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;

  try {
    const meta = JSON.parse(Buffer.from(header, "base64url").toString("utf8"));
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (meta?.alg === "HS256" && claims && typeof claims === "object" && !Array.isArray(claims)) return claims;
  } catch {
    return null;
  }
  return null;
}

export function readCheckoutSession(request: Request, secret: string, shopDomain: string | readonly string[], now: number) {
  const authorization = request.headers.get("authorization");
  const match = authorization?.match(/^Bearer ([\w.-]{1,32768})$/i);
  const claims = match ? readToken(match[1], secret) : null;
  if (claims?.iss !== "shopify" || typeof claims.sub !== "string" || !claims.sub || claims.sub.length > 256) return null;
  if (typeof claims.iat !== "number" || !Number.isSafeInteger(claims.iat) || claims.iat <= 0) return null;
  const issued = claims.iat >= 1e12 ? claims.iat : claims.iat * 1000;
  // Shopify post-purchase tokens don't carry an expiration claim. Its abandoned fulfillment hold lasts an hour.
  if (issued > now + 60000 || issued < now - 3660000) return null;

  const input = asObject(claims.input_data);
  const shop = asObject(input?.shop);
  const purchase = asObject(input?.initialPurchase);
  const extensionPoint = input?.extensionPoint;
  const domains = typeof shopDomain === "string" ? [shopDomain] : shopDomain;
  if (typeof shop?.domain !== "string" || !domains.includes(shop.domain) ||
      purchase?.referenceId !== claims.sub || !Array.isArray(purchase.lineItems) ||
      (extensionPoint !== "Checkout::PostPurchase::ShouldRender" && extensionPoint !== "Checkout::PostPurchase::Render")) return null;

  const purchasedProductIds = new Set<number>();
  for (const line of purchase.lineItems) {
    const id = asObject(asObject(line)?.product)?.id;
    if (!isShopifyId(id)) return null;
    purchasedProductIds.add(id);
  }
  const destination = purchase.destinationCountryCode;
  const country = typeof destination === "string" && /^[A-Z]{2}$/.test(destination) ? destination : undefined;
  return { reference: claims.sub, extensionPoint, purchasedProductIds, country };
}

export function changesetId(secret: string, reference: string, productId: number) {
  // Use the same identifier across tabs and restarts so Shopify can reject a repeated change.
  const bytes = createHmac("sha256", secret).update(JSON.stringify(["reef-ops-post-purchase", reference, productId])).digest();
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.subarray(0, 16).toString("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}
