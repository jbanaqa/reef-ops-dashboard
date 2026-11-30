import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { verifyShopifyOfferReportSession } from "../lib/offer-revenue/shopify-admin-session";
import { signToken } from "../lib/post-purchase/checkout-token";

const CA = "corals-anonymous.myshopify.com";
const MACRO = "macroalgaefarms.myshopify.com";
const MACRO_CANONICAL = "coralsanonymouswholesale.myshopify.com";
const env = {
  REEF_OPS_POST_PURCHASE_CLIENT_ID: "fixture-client-id",
  REEF_OPS_POST_PURCHASE_CLIENT_SECRET: "fixture-only-secret",
  REEF_OPS_POST_PURCHASE_SHOP: CA,
  REEF_OPS_POST_PURCHASE_ADDITIONAL_SHOP: MACRO,
};
const now = Date.parse("2026-11-30T05:00:00Z");
const seconds = now / 1000;

function claims(shop: string = CA) {
  return {
    iss: `https://${shop}/admin`, dest: `https://${shop}`, aud: env.REEF_OPS_POST_PURCHASE_CLIENT_ID,
    sub: "123456789", iat: seconds, nbf: seconds, exp: seconds + 60,
    jti: "b3a5660b-b74a-4d99-8641-17e1e216a933", sid: "fixture-staff-session",
  };
}
function authorization(payload: unknown = claims(), header: unknown = { alg: "HS256", typ: "JWT" }, secret = env.REEF_OPS_POST_PURCHASE_CLIENT_SECRET) {
  const data = `${Buffer.from(JSON.stringify(header)).toString("base64url")}.${Buffer.from(JSON.stringify(payload)).toString("base64url")}`;
  return `Bearer ${data}.${createHmac("sha256", secret).update(data).digest("base64url")}`;
}
function verify(value: string | null, config = env, time = now) {
  return verifyShopifyOfferReportSession(value, { env: config, now: time });
}

test("valid App Home staff tokens identify only their signed tenant and user", () => {
  assert.deepEqual(verify(authorization()), { shop: CA, userId: "123456789" });
  for (const macro of [MACRO, MACRO_CANONICAL]) {
    assert.deepEqual(verify(authorization(claims(macro))), { shop: MACRO, userId: "123456789" });
  }
  assert.deepEqual(verify(authorization().replace("Bearer", "bearer")), { shop: CA, userId: "123456789" });
});

test("only explicitly configured known stores are accepted, independent of offer display flags", () => {
  assert.equal(verify(authorization(claims(MACRO)), { ...env, REEF_OPS_POST_PURCHASE_ADDITIONAL_SHOP: "" }), null);
  assert.equal(verify(authorization(claims("third-store.myshopify.com"))), null);
  assert.equal(verify(authorization(), { ...env, REEF_OPS_POST_PURCHASE_SHOP: "third-store.myshopify.com" }), null);
  assert.deepEqual(verifyShopifyOfferReportSession(authorization(), { env: { ...env, REEF_OPS_POST_PURCHASE_ENABLED: "false" }, now }), { shop: CA, userId: "123456789" });
  assert.deepEqual(verify(authorization(claims(MACRO_CANONICAL)), { ...env, REEF_OPS_POST_PURCHASE_SHOP: MACRO_CANONICAL, REEF_OPS_POST_PURCHASE_ADDITIONAL_SHOP: "" }), { shop: MACRO, userId: "123456789" });
});

test("issuer and destination must match before Macro alias normalization", () => {
  for (const payload of [
    { ...claims(), iss: `https://${MACRO}/admin` },
    { ...claims(MACRO), iss: `https://${MACRO_CANONICAL}/admin` },
    { ...claims(), iss: `https://${CA}` },
    { ...claims(), iss: `https://${CA}/admin/` },
    { ...claims(), iss: "shopify" },
  ]) assert.equal(verify(authorization(payload)), null);
});

test("custom domains and deceptive origins cannot choose an authenticated store", () => {
  for (const dest of [
    CA, `http://${CA}`, `https://${CA}/`, `https://${CA}:443`, `https://${CA}/admin`,
    `https://${CA}.evil.example`, `https://${CA}@evil.example`, `https://evil.example@${CA}`,
    `https://${CA}?shop=${MACRO}`, `https://${CA}#fragment`, "https://www.macroalgaefarms.com",
  ]) assert.equal(verify(authorization({ ...claims(), dest, iss: `${dest}/admin` })), null);
});

test("audience must be this exact app and signatures use the existing matching app secret", () => {
  for (const aud of ["other-client-id", [env.REEF_OPS_POST_PURCHASE_CLIENT_ID], null, ""]) {
    assert.equal(verify(authorization({ ...claims(), aud })), null);
  }
  assert.equal(verify(authorization(claims(), undefined, "other-secret")), null);
  assert.equal(verify(authorization(), { ...env, REEF_OPS_POST_PURCHASE_CLIENT_ID: "rotated-client" }), null);
  assert.equal(verify(authorization(), { ...env, REEF_OPS_POST_PURCHASE_CLIENT_SECRET: "rotated-secret" }), null);
  for (const name of ["REEF_OPS_POST_PURCHASE_CLIENT_ID", "REEF_OPS_POST_PURCHASE_CLIENT_SECRET", "REEF_OPS_POST_PURCHASE_SHOP"] as const) {
    assert.equal(verify(authorization(), { ...env, [name]: "" }), null);
  }
});

test("only HS256 JWT headers without unsupported critical extensions are accepted", () => {
  for (const header of [
    { alg: "none", typ: "JWT" }, { alg: "RS256", typ: "JWT" }, { alg: "HS512" },
    { alg: "HS256", typ: "something-else" }, { alg: "HS256", crit: ["b64"] },
    null, [], "HS256",
  ]) assert.equal(verify(authorization(claims(), header)), null);
  assert.deepEqual(verify(authorization(claims(), { alg: "HS256" })), { shop: CA, userId: "123456789" });
});

test("expired, future and longer-lived tokens fail, while cached tokens remain usable until expiry", () => {
  const auth = authorization();
  assert.deepEqual(verify(auth, env, now + 59_999), { shop: CA, userId: "123456789" });
  assert.equal(verify(auth, env, now + 60_000), null);
  assert.equal(verify(auth, env, now - 11_000), null);
  assert.deepEqual(verify(auth, env, now - 10_000), { shop: CA, userId: "123456789" });
  for (const payload of [
    { ...claims(), exp: seconds + 61 },
    { ...claims(), nbf: seconds + 11 },
    { ...claims(), iat: seconds + 11 },
    { ...claims(), iat: seconds - 1 },
    { ...claims(), nbf: seconds - 1 },
    { ...claims(), exp: seconds },
    { ...claims(), iat: "123" }, { ...claims(), nbf: null }, { ...claims(), exp: seconds + 0.5 },
  ]) assert.equal(verify(authorization(payload)), null);
});

test("the subject must be a Shopify staff user, not a customer or arbitrary identity", () => {
  for (const sub of ["", "0", "-1", 123, null, "staff@example.com", "gid://shopify/Customer/123", "gid://shopify/StaffMember/123", "1".repeat(21)]) {
    assert.equal(verify(authorization({ ...claims(), sub })), null);
  }
});

test("same-app post-purchase and checkout-customer JWTs cannot authenticate report access", () => {
  const postPurchase = signToken({ iss: "shopify", sub: "checkout-reference", iat: now, input_data: { shop: { domain: CA } } }, env.REEF_OPS_POST_PURCHASE_CLIENT_SECRET);
  const customerCheckout = signToken({ dest: CA, aud: env.REEF_OPS_POST_PURCHASE_CLIENT_ID, sub: "gid://shopify/Customer/123", iat: seconds, nbf: seconds, exp: seconds + 300 }, env.REEF_OPS_POST_PURCHASE_CLIENT_SECRET);
  assert.equal(verify(`Bearer ${postPurchase}`), null);
  assert.equal(verify(`Bearer ${customerCheckout}`), null);
});

test("malformed, tampered and oversized authorization fails closed", () => {
  const valid = authorization();
  const [prefixAndHeader, payload, signature] = valid.split(".");
  const changedPayload = Buffer.from(JSON.stringify({ ...claims(), sub: "987654321" })).toString("base64url");
  for (const value of [
    null, "", "Basic anything", valid.slice(7), ` ${valid}`, `${valid} `,
    `${prefixAndHeader}.${changedPayload}.${signature}`, `${prefixAndHeader}.${payload}.a${signature.slice(1)}`,
    `${valid}.extra`, `${prefixAndHeader}.${payload}=.${signature}`, `${prefixAndHeader}.${payload}.${signature}=`,
    `Bearer ${"a".repeat(8193)}`, "Bearer a.b.c",
  ]) assert.equal(verify(value), null);
  for (const time of [NaN, Infinity, -1]) assert.equal(verify(valid, env, time), null);
});

test("a correctly signed nonobject payload is rejected", () => {
  for (const value of [null, [], "authenticated", 42]) assert.equal(verify(authorization(value)), null);
});
