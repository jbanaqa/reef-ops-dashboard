import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import { NextRequest } from "next/server";
import { POST } from "../app/api/cart-recovery/route";
import { proxy } from "../proxy";

const domain = "corals-anonymous.myshopify.com";
const origin = "https://staff.example";
const ownerId = "gid://shopify/Shop/1234";
const namespace = "reef_ops", key = "cart_refresh_190877696226", type = "single_line_text_field";
const passphrase = "only-for-tests-not-a-credential";
const authorization = "Basic " + Buffer.from("staff:test-only").toString("base64");
const confirm = "refresh-draft";
const expectedThemeId = "190877696226";
const otherTheme = "190877696227";
const sectionUrl = "https://coralsanonymous.com/?section_id=ca-session-state";
const template = (id = expectedThemeId) =>
  `<template data-ca-session-marker data-theme-id="${id}" data-scope="main" data-recovery-version="2"></template>`;
const html = (body: string) => new Response(body, { headers: { "content-type": "text/html; charset=utf-8" } });
const config = {
  SHOPIFY_SHOP_DOMAIN: domain, SHOPIFY_CLIENT_ID: "test-id", SHOPIFY_CLIENT_SECRET: "dummy-shopify-secret",
  REEF_OPS_PUBLIC_URL: origin, APP_BASE_URL: "", MARKETING_UNSUBSCRIBE_ORIGIN: "", WHOLESALE_SIGNUP_ORIGIN: "",
  DASHBOARD_AUTH_DISABLED: "true", DASHBOARD_USERNAME: "staff", DASHBOARD_PASSWORD: "test-only",
  CART_REFRESH_DRAFT_THEME_ID: "190877696226", CART_REFRESH_LIVE_THEME_ID: "", CART_REFRESH_ADMIN_SECRET: passphrase,
};
const oldEnv = { ...process.env }, oldFetch = globalThis.fetch;
type Operation = { query: string; variables: Record<string, Record<string, string>> };
let requests: Operation[], replies: unknown[], networkCalls: number;
let sections: (Response | Error)[], probes: RequestInit[];

beforeEach(() => {
  Object.assign(process.env, config);
  requests = [];
  replies = [];
  sections = [];
  probes = [];
  networkCalls = 0;
  globalThis.fetch = async (url, init) => {
    networkCalls++;
    if (url === sectionUrl) {
      probes.push(init!);
      const result = sections.shift() ?? html(template());
      if (result instanceof Error) throw result;
      return result;
    }
    if (url === `https://${domain}/admin/oauth/access_token`) {
      return Response.json({ access_token: "dummy-token", expires_in: 3600 });
    }
    assert.equal(url, `https://${domain}/admin/api/2026-07/graphql.json`);
    const operation = JSON.parse(String(init?.body));
    requests.push(operation);
    const next = replies.shift();
    if (next instanceof Error) throw next;
    return Response.json(typeof next === "function" ? next(operation) : next);
  };
});

afterEach(() => {
  for (const name of Object.keys(config)) {
    if (oldEnv[name] === undefined) delete process.env[name];
    else process.env[name] = oldEnv[name];
  }
  globalThis.fetch = oldFetch;
});

function request(body: unknown = { confirm, passphrase, expectedThemeId }, headers: Record<string, string> = {}, search = "") {
  return new Request("https://internal.example/api/cart-recovery" + search, {
    method: "POST", body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { authorization, origin, "content-type": "application/json", "sec-fetch-site": "same-origin",
      "x-reef-ops-action": confirm, ...headers },
  });
}
function snapshot(refresh: unknown = null, definition: unknown = { type: { name: type } }) {
  return { data: { shop: { id: ownerId, myshopifyDomain: domain, refresh }, metafieldDefinition: definition } };
}
const defined = { data: { metafieldDefinitionCreate: {
  userErrors: [], createdDefinition: { namespace, key, type: { name: type } },
} } };
const saved = ({ variables }: Operation) => ({
  data: { metafieldsSet: { userErrors: [], metafields: [{ namespace, key, value: variables.input.value }] } },
});

test("public dashboards still require explicit staff credentials for this page and route", async () => {
  assert.equal(proxy(new NextRequest(origin + "/sku-sync")).status, 200);
  assert.equal(proxy(new NextRequest(origin + "/cart-recovery")).status, 401);
  const page = proxy(new NextRequest(origin + "/cart-recovery", { headers: { authorization } }));
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("content-security-policy"), "frame-ancestors 'none'");
  for (const auth of ["", "Basic malformed", "Basic " + Buffer.from("staff:wrong").toString("base64")]) {
    assert.equal((await POST(request(undefined, { authorization: auth }))).status, 401);
  }
  assert.equal((await POST(request({ confirm, expectedThemeId, passphrase: "wrong" }))).status, 403);
  assert.equal((await POST(request({ confirm, expectedThemeId, passphrase: config.DASHBOARD_PASSWORD }))).status, 403);
  assert.equal(networkCalls, 0);
});

test("deny cross-site, missing or spoofed origin and simple submissions before Shopify", async () => {
  const attempts: Record<string, string>[] = [
    { origin: "" }, { origin: "null" }, { origin: origin + ".attacker.example" },
    { origin: "https://other.example", host: "other.example", "x-forwarded-host": "other.example" },
    { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }, { "x-reef-ops-action": "" },
  ];
  for (const headers of attempts) assert.equal((await POST(request(undefined, headers))).status, 403);
  assert.equal((await POST(request(undefined, { "content-type": "text/plain" }))).status, 415);
  assert.equal(networkCalls, 0);
});

test("no generic command, browser-supplied target, timestamp or implicit confirmation", async () => {
  for (const body of ["{", null, [], { passphrase }, { confirm: true, passphrase, expectedThemeId }, { confirm, passphrase },
    { confirm, passphrase, expectedThemeId: 12 }, { confirm, passphrase, expectedThemeId: "0" },
    { confirm, passphrase, expectedThemeId, themeId: "1" }, { confirm, passphrase, expectedThemeId, value: "1234" },
    { confirm, passphrase, expectedThemeId, shop: domain }]) {
    assert.equal((await POST(request(body))).status, 400);
  }
  assert.equal((await POST(request(undefined, {}, "?theme=main"))).status, 400);
  assert.equal(networkCalls, 0);
});

test("disable on missing opt-in, switched store, malformed draft, invalid admin secret or insecure origin", async () => {
  for (const [name, value] of [
    ["CART_REFRESH_DRAFT_THEME_ID", ""], ["CART_REFRESH_DRAFT_THEME_ID", "018877696227"],
    ["CART_REFRESH_DRAFT_THEME_ID", " 123"], ["CART_REFRESH_DRAFT_THEME_ID", "1e9"],
    ["CART_REFRESH_DRAFT_THEME_ID", "auto"], ["CART_REFRESH_DRAFT_THEME_ID", "123456789012345678901"],
    ["CART_REFRESH_DRAFT_THEME_ID", "main"], ["CART_REFRESH_ADMIN_SECRET", ""],
    ["CART_REFRESH_ADMIN_SECRET", "short"], ["SHOPIFY_SHOP_DOMAIN", "macroalgaefarms.myshopify.com"],
    ["REEF_OPS_PUBLIC_URL", "http://staff.example"], ["REEF_OPS_PUBLIC_URL", ""],
  ]) {
    Object.assign(process.env, config, { [name]: value });
    assert.equal((await POST(request())).status, 503);
  }
  assert.equal(networkCalls, 0);
});

const liveKey = "cart_live_refresh";
function liveRequest(credential = config.DASHBOARD_PASSWORD, theme = expectedThemeId) {
  return request({ confirm: "refresh-live", passphrase: credential, expectedThemeId: theme },
    { "x-reef-ops-action": "refresh-live", cookie: "preview_theme_id=123" });
}

function useLive() {
  delete process.env.CART_REFRESH_DRAFT_THEME_ID;
  process.env.CART_REFRESH_LIVE_THEME_ID = "auto";
}

test("fail closed when both modes are set or the live opt-in is invalid, reject stale tabs in either direction", async () => {
  assert.equal((await POST(liveRequest())).status, 403);
  process.env.CART_REFRESH_LIVE_THEME_ID = "auto";
  assert.equal((await POST(request())).status, 503);
  assert.equal((await POST(liveRequest())).status, 503);
  delete process.env.CART_REFRESH_DRAFT_THEME_ID;
  assert.equal((await POST(request())).status, 403);
  assert.equal((await POST(request(undefined, { "x-reef-ops-action": "refresh-live" }))).status, 400);
  for (const setting of [expectedThemeId, otherTheme, "AUTO", "auto ", "main"]) {
    process.env.CART_REFRESH_LIVE_THEME_ID = setting;
    assert.equal((await POST(liveRequest())).status, 503);
  }
  assert.equal(networkCalls, 0);
});

test("live reauthentication only uses the dashboard password without an override, and never reads or writes the draft", async () => {
  useLive();
  assert.equal((await POST(liveRequest())).status, 403);
  delete process.env.CART_REFRESH_ADMIN_SECRET;
  assert.equal((await POST(liveRequest(passphrase))).status, 403);
  assert.equal(networkCalls, 0);
  replies.push(snapshot(null, null), { data: { metafieldDefinitionCreate: {
    userErrors: [], createdDefinition: { namespace, key: liveKey, type: { name: type } },
  } } }, snapshot(), ({ variables }: Operation) => ({
    data: { metafieldsSet: { userErrors: [], metafields: [{ namespace, key: liveKey, value: variables.input.value }] } },
  }));
  const response = await POST(liveRequest());
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.ok(result.sent);
  assert.match(result.value, /^\d{13}$/);
  assert.deepEqual(requests[0].variables, { namespace, key: liveKey });
  assert.deepEqual(requests[1].variables.definition, {
    namespace, key: liveKey, type, name: "Live cart refresh", ownerType: "SHOP",
  });
  assert.deepEqual(requests[3].variables.input,
    { namespace, key: liveKey, type, ownerId, value: result.value, compareDigest: null });
  for (const value of [key, config.DASHBOARD_PASSWORD, passphrase]) assert.ok(!JSON.stringify(requests).includes(value));
  replies.push(snapshot({ type, value: result.value, compareDigest: "new-live" }));
  assert.equal((await POST(liveRequest())).status, 429);
  assert.equal(probes.length, 3);
  for (const probe of probes) {
    assert.equal(probe.method, "GET");
    assert.equal(probe.redirect, "error");
    assert.equal(probe.credentials, "omit");
    assert.equal(probe.cache, "no-store");
    assert.ok(probe.signal instanceof AbortSignal);
    const headers = new Headers(probe.headers);
    assert.match(headers.get("cache-control")!, /no-cache/);
    for (const header of ["cookie", "authorization", "x-shopify-access-token"]) assert.equal(headers.has(header), false);
  }
});

test("new draft IDs are server-selected, reject stale preview confirmations and never probe live", async () => {
  process.env.CART_REFRESH_DRAFT_THEME_ID = otherTheme;
  replies.push(snapshot(), snapshot(), ({ variables }: Operation) => ({
    data: { metafieldsSet: { userErrors: [], metafields: [variables.input] } },
  }));
  assert.equal((await POST(request())).status, 409);
  assert.equal((await POST(request({ confirm, passphrase, expectedThemeId: otherTheme }))).status, 200);
  assert.equal(requests[2].variables.input.key, "cart_refresh_" + otherTheme);
  assert.equal(probes.length, 0);
});

test("a protected theme switch or rollback rejects stale tabs and sends only the shared live marker after reconfirmation", async () => {
  useLive();
  for (const [current, stale] of [[otherTheme, expectedThemeId], [expectedThemeId, otherTheme]]) {
    sections.push(html(template(current)), html(template(current)));
    replies.push(snapshot(), snapshot(), ({ variables }: Operation) => ({
      data: { metafieldsSet: { userErrors: [], metafields: [variables.input] } },
    }));
    assert.equal((await POST(liveRequest(passphrase, stale))).status, 409);
    assert.equal((await POST(liveRequest(passphrase, current))).status, 200);
  }
  assert.deepEqual(requests.filter(r => r.query.startsWith("mutation")).map(r => r.variables.input.key), [liveKey, liveKey]);
});

test("theme switched while creating the definition blocks publishing any event", async () => {
  useLive();
  replies.push(snapshot(null, null), { data: { metafieldDefinitionCreate: {
    userErrors: [], createdDefinition: { namespace, key: liveKey, type: { name: type } },
  } } }, snapshot());
  sections.push(html(template()), html(template(otherTheme)));
  assert.equal((await POST(liveRequest(passphrase))).status, 409);
  assert.equal(requests.length, 3);
  assert.ok(requests.every(operation => !operation.query.includes("metafieldsSet")));
});

test("unsupported, ambiguous, redirected, oversized or unreachable storefront blocks even definition setup", async () => {
  useLive();
  const tag = template();
  const bad = [
    html("<div>Store unavailable</div>"), html(tag.replace("main", "unpublished")), html(tag.replace("main", "preview")),
    html(tag.replace('version="2"', 'version="1"')), html(tag.replace('data-recovery-version="2"', "")),
    html(template("0")), html(template("123.4")), html(template("123abc")), html(tag + tag),
    html(tag.replace("data-scope", 'data-scope="main" data-scope')), html(tag.replace("</template>", "")),
    html("<!--" + tag + "-->"), html("<script>" + tag + "</script>"), html(tag.replaceAll("template", "div")),
    html(tag + " ".repeat(65536)), new Response(tag, { headers: { "content-type": "application/json" } }),
    Response.redirect("https://other.example/"), new Response(tag, { status: 500 }), new Error("upstream timeout"),
  ];
  sections.push(...bad);
  for (let i = 0; i < bad.length; i++) {
    replies.push(snapshot(null, null));
    const response = await POST(liveRequest(passphrase));
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /Could not verify cart recovery/);
  }
  assert.equal(probes.length, bad.length);
  assert.ok(requests.every(operation => operation.query.startsWith("query ")));
});

test("rate limit failed confirmations before Shopify and expire the limit after a minute", async t => {
  let now = Date.now() + 61_000;
  t.mock.method(Date, "now", () => now);
  for (let i = 0; i < 5; i++)
    assert.equal((await POST(request({ confirm, expectedThemeId, passphrase: "wrong" }, { "x-forwarded-for": "10.0.0." + i }))).status, 403);
  const blocked = await POST(request());
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get("retry-after"), "60");
  assert.equal(networkCalls, 0);
  now += 60_001;
  replies.push(snapshot(), saved);
  assert.equal((await POST(request())).status, 200);
});

test("refuse mismatched shop, malformed field, missing digest and incompatible definition", async () => {
  const otherShop = snapshot();
  otherShop.data.shop.myshopifyDomain = "other.myshopify.com";
  replies.push(otherShop, snapshot(null, { type: { name: "number_integer" } }),
    snapshot({ type, value: "1234567890123" }), snapshot({ type, value: "invalid", compareDigest: "old" }),
    snapshot({ type, value: String(Date.now() + 3600000), compareDigest: "old" }),
    { data: { shop: { id: ownerId, myshopifyDomain: domain, refresh: null } } });
  const count = replies.length;
  for (let i = 0; i < count; i++) assert.equal((await POST(request())).status, 409);
  assert.equal(requests.length, count);
  for (const { query, variables } of requests) {
    assert.match(query, /^query CartRefreshCheck/);
    assert.doesNotMatch(query, /\btheme\b/);
    assert.deepEqual(variables, { namespace, key });
  }
});

test("first use defines the shop field, rechecks it and creates only the exact draft marker", async () => {
  replies.push(snapshot(null, null), defined, snapshot(), saved);
  const before = Date.now();
  const response = await POST(request());
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control")!, /no-store/);
  const result = await response.json();
  assert.equal(result.sent, true);
  assert.match(result.value, /^\d{13}$/);
  assert.ok(+result.value >= before && +result.value <= Date.now());
  assert.deepEqual(requests.map(x => x.query.split(/[ (]/)[1]),
    ["CartRefreshCheck", "CartRefreshDefine", "CartRefreshCheck", "CartRefreshSend"]);
  assert.deepEqual(requests[1].variables.definition, {
    namespace, key, type, name: "Draft cart refresh 190877696226", ownerType: "SHOP",
  });
  assert.deepEqual(requests[3].variables.input,
    { namespace, key, type, ownerId, value: result.value, compareDigest: null });
  assert.ok(!JSON.stringify(requests).includes(passphrase));
});

test("existing field uses Shopify digest, and repeated requests share a server cooldown", async () => {
  replies.push(snapshot({ type, value: String(Date.now() - 61_000), compareDigest: "old" }), saved);
  const result = await (await POST(request())).json();
  assert.equal(requests[1].variables.input.compareDigest, "old");
  replies.push(snapshot({ type, value: result.value, compareDigest: "new" }));
  const second = await POST(request());
  assert.equal(second.status, 429);
  assert.ok(Number(second.headers.get("retry-after")) > 0);
  assert.equal(requests.length, 3);
});

test("definition failures and concurrent changes during setup prevent a second write", async () => {
  replies.push(snapshot(null, null), { data: { metafieldDefinitionCreate: { userErrors: [{ code: "TAKEN" }] } } });
  assert.equal((await POST(request())).status, 409);
  assert.equal(requests.length, 2);
  replies.push(snapshot(null, null), defined, snapshot({ type, value: String(Date.now()), compareDigest: "new" }));
  assert.equal((await POST(request())).status, 429);
  assert.equal(requests.length, 5);
});

test("stale digest, unexpected response, GraphQL errors or lost confirmation never retry or echo secrets", async () => {
  const secret = "sensitive-error-data";
  for (const reply of [
    { data: { metafieldsSet: { userErrors: [{ code: "STALE_OBJECT", message: secret }] } } },
    { data: { metafieldsSet: { userErrors: [], metafields: [{ namespace, key, value: "wrong" }] } } },
    { errors: [{ message: secret }] }, new Error(secret),
  ]) {
    const count = requests.length;
    replies.push(snapshot(), reply);
    const response = await POST(request());
    assert.ok([409, 502].includes(response.status));
    const text = await response.text();
    for (const value of [secret, passphrase, "dummy-token", config.SHOPIFY_CLIENT_SECRET]) assert.ok(!text.includes(value));
    assert.equal(requests.length, count + 2);
  }
});
