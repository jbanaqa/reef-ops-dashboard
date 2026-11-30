import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import {
  createDashboardSession, verifyDashboardSession,
  DASHBOARD_SESSION_MAX_AGE_SECONDS, POST_PURCHASE_DASHBOARD_COOKIE,
} from "../lib/post-purchase/dashboard-session";
import { signToken } from "../lib/post-purchase/checkout-token";

const env = { DASHBOARD_USERNAME: "staff", DASHBOARD_PASSWORD: "test-only:password:with-colons-and-strong-entropy" };
const now = Date.parse("2026-11-30T04:00:00Z");
const purpose = "reef-ops:post-purchase:dashboard-session:v1";

function payloadOf(token: string) {
  return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
}

// A correctly signed but invalid claim must still fail semantic validation.
function signedPayload(payload: unknown) {
  const key = createHmac("sha256", env.DASHBOARD_PASSWORD)
    .update(JSON.stringify([purpose, "signing-key", env.DASHBOARD_USERNAME])).digest();
  const data = `v1.${Buffer.from(JSON.stringify(payload)).toString("base64url")}`;
  return `${data}.${createHmac("sha256", key).update(`${purpose}\n${data}`).digest("base64url")}`;
}

test("dashboard sessions are scoped, randomized, credential-free tokens with a fixed eight-hour lifetime", () => {
  const first = createDashboardSession({ env, now })!;
  const second = createDashboardSession({ env, now })!;
  assert.ok(first);
  assert.notEqual(first, second);
  assert.equal(verifyDashboardSession(first, { env, now }), true);
  assert.equal(verifyDashboardSession(second, { env, now }), true);
  const claims = payloadOf(first);
  assert.equal(claims.exp - claims.iat, 8 * 60 * 60);
  assert.equal(claims.aud, purpose);
  assert.equal(JSON.stringify(claims).includes(env.DASHBOARD_USERNAME), false);
  assert.equal(JSON.stringify(claims).includes(env.DASHBOARD_PASSWORD), false);
  assert.equal(DASHBOARD_SESSION_MAX_AGE_SECONDS, 28800);
  assert.equal(POST_PURCHASE_DASHBOARD_COOKIE, "reef_ops_post_purchase_session");
});

test("expiry is enforced at its exact boundary without renewing the original token", () => {
  const token = createDashboardSession({ env, now })!;
  const expiresAt = now + DASHBOARD_SESSION_MAX_AGE_SECONDS * 1000;
  assert.equal(verifyDashboardSession(token, { env, now: expiresAt - 1 }), true);
  assert.equal(verifyDashboardSession(token, { env, now: expiresAt }), false);
  assert.equal(verifyDashboardSession(token, { env, now: expiresAt + 86400000 }), false);
});

test("rotating either existing credential revokes sessions and no Shopify secret can substitute", () => {
  const token = createDashboardSession({ env, now })!;
  for (const changed of [
    { ...env, DASHBOARD_USERNAME: "different-staff" },
    { ...env, DASHBOARD_PASSWORD: `${env.DASHBOARD_PASSWORD}-rotated` },
    {}, { DASHBOARD_USERNAME: env.DASHBOARD_USERNAME }, { DASHBOARD_PASSWORD: env.DASHBOARD_PASSWORD },
    { DASHBOARD_USERNAME: "", DASHBOARD_PASSWORD: env.DASHBOARD_PASSWORD },
    { ...env, DASHBOARD_PASSWORD: "", REEF_OPS_POST_PURCHASE_CLIENT_SECRET: env.DASHBOARD_PASSWORD },
  ]) {
    assert.equal(verifyDashboardSession(token, { env: changed, now }), false);
  }
  assert.equal(createDashboardSession({ env: {}, now }), null);
  assert.equal(createDashboardSession({ env: { DASHBOARD_USERNAME: "staff" }, now }), null);
  assert.equal(createDashboardSession({ env: { DASHBOARD_PASSWORD: "password" }, now }), null);
});

test("disabling ordinary dashboard authentication cannot bypass session verification", () => {
  const disabled = { DASHBOARD_AUTH_DISABLED: "true" };
  assert.equal(createDashboardSession({ env: disabled, now }), null);
  assert.equal(verifyDashboardSession("anything", { env: disabled, now }), false);
});

test("payload changes, signature changes, version changes and truncated tokens are rejected", () => {
  const token = createDashboardSession({ env, now })!;
  const [version, payload, signature] = token.split(".");
  const modified = { ...payloadOf(token), exp: payloadOf(token).exp + 1 };
  for (const value of [
    `${version}.${Buffer.from(JSON.stringify(modified)).toString("base64url")}.${signature}`,
    `${version}.${payload}.${signature[0] === "a" ? "b" : "a"}${signature.slice(1)}`,
    `v2.${payload}.${signature}`, `${version}.${payload}`, `${token}.extra`,
    `${version}.${payload}.${signature.slice(1)}`, `${version}.${payload}.${signature}=`,
    `${version}.${payload}=.${signature}`, `${version}.${payload}.!${signature.slice(1)}`,
  ]) assert.equal(verifyDashboardSession(value, { env, now }), false);
});

test("signed tokens with the wrong purpose, invalid timestamps or unbounded lifetime are rejected", () => {
  const valid = payloadOf(createDashboardSession({ env, now })!);
  const invalid = [
    null, [], "session", { ...valid, aud: "reef-ops:checkout" },
    { ...valid, exp: valid.exp + 3600 }, { ...valid, exp: valid.iat },
    { ...valid, iat: String(valid.iat) }, { ...valid, exp: String(valid.exp) },
    { ...valid, iat: valid.iat + 0.5, exp: valid.exp + 0.5 },
    { ...valid, iat: 0, exp: DASHBOARD_SESSION_MAX_AGE_SECONDS },
    { ...valid, nonce: "" }, { ...valid, nonce: "invalid nonce with spaces" },
  ];
  for (const payload of invalid) assert.equal(verifyDashboardSession(signedPayload(payload), { env, now }), false);
});

test("small clock skew is tolerated but future-dated sessions outside the bound are rejected", () => {
  const token = createDashboardSession({ env, now })!;
  assert.equal(verifyDashboardSession(token, { env, now: now - 60_000 }), true);
  assert.equal(verifyDashboardSession(token, { env, now: now - 61_000 }), false);
});

test("a checkout JWT or an ordinary password-key HMAC cannot be reused as a dashboard session", () => {
  const claims = payloadOf(createDashboardSession({ env, now })!);
  const jwt = signToken(claims, env.DASHBOARD_PASSWORD);
  assert.equal(verifyDashboardSession(jwt, { env, now }), false);
  const data = `v1.${Buffer.from(JSON.stringify(claims)).toString("base64url")}`;
  const unscoped = `${data}.${createHmac("sha256", env.DASHBOARD_PASSWORD).update(data).digest("base64url")}`;
  assert.equal(verifyDashboardSession(unscoped, { env, now }), false);
});

test("malformed or oversized input fails closed without exceptions", () => {
  for (const token of [undefined, null, "", "v1..", "bad", "a".repeat(1025), "v1.a.a", "v1.💥.💥"]) {
    assert.equal(verifyDashboardSession(token, { env, now }), false);
  }
  const token = createDashboardSession({ env, now })!;
  for (const time of [NaN, Infinity, -Infinity, 0, -1]) {
    assert.equal(createDashboardSession({ env, now: time }), null);
    assert.equal(verifyDashboardSession(token, { env, now: time }), false);
  }
});
