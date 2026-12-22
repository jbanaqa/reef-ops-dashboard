// Local tests only. No request leaves the process.
import { afterEach, beforeEach, test } from "node:test";
import { createHash, randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { GET, POST } from "../app/scheduling/route";
import { showScheduling } from "../lib/scheduling-access";

const origin = "https://ops.example.invalid", host = new URL(origin).host, url = origin + "/scheduling";
const auth = (pass: string) => "Basic " + Buffer.from("staff:" + pass).toString("base64");
const authorization = auth("test:only"), bridge = randomBytes(32).toString("hex");
const env = {
  NODE_ENV: "test" as const,
  RAILWAY_PROJECT_ID: "c8b00acf-e963-4178-88c1-5fa4d9420006",
  RAILWAY_ENVIRONMENT_ID: "fd424c12-c9a1-4acf-b8ed-749346048f30",
  RAILWAY_SERVICE_ID: "a235cbb6-8d6c-42f6-985b-bc775e171465",
  REEF_SETTINGS_ENABLED: "1", REEF_OPS_PRODUCTION_BRIDGE: bridge, REEF_OPS_PUBLIC_URL: origin,
  DASHBOARD_USERNAME: "staff", DASHBOARD_PASSWORD: "test:only", DASHBOARD_AUTH_DISABLED: "true",
};
const get = (extra = {}) => new Request(url, { headers: { host, authorization, ...extra } });
const post = (input: unknown = { action: "load" }, extra = {}, base = "http://localhost:8080/scheduling") =>
  new Request(base, { method: "POST", headers: {
    host, authorization, origin, "content-type": "application/json", "x-reef-shop": "1",
    "x-forwarded-host": "untrusted.invalid", "cookie": "local-only", ...extra,
  }, body: typeof input === "string" ? input : JSON.stringify(input) });

const oldEnv = process.env, oldFetch = globalThis.fetch;
const calls: Request[] = [];
let result: () => Response;
const payload = { ok: true, checkout: false, revision: 1, policy: { shippingDays: 24 }, store: "corals-anonymous.myshopify.com" };
beforeEach(() => {
  process.env = { ...env };
  calls.length = 0;
  result = () => Response.json({ ...payload, privateField: bridge }, {
    headers: { "set-cookie": "server-only=true", "Access-Control-Allow-Origin": "*" },
  });
  globalThis.fetch = async (input, init) => {
    calls.push(new Request(input, init));
    return result();
  };
});
afterEach(() => { process.env = oldEnv; globalThis.fetch = oldFetch; });

test("the feature is off by default, native production only and fail-closed", async () => {
  for (const bad of [{ RAILWAY_PROJECT_ID: "staging" }, { RAILWAY_ENVIRONMENT_ID: "staging" }, { RAILWAY_SERVICE_ID: "wrong" },
    { REEF_SETTINGS_ENABLED: "0" }, { REEF_OPS_SCHEDULING_ONLY: "1" }, { REEF_OPS_ADMIN_VERIFIER: "test" },
    { REEF_OPS_PRODUCTION_BRIDGE: "" }, { REEF_OPS_SETTINGS_BRIDGE: "test" }, { REEF_OPS_PUBLIC_URL: "" },
    { REEF_OPS_PUBLIC_URL: "http://" + host }, { REEF_OPS_PUBLIC_URL: origin + "/bad" }, { DASHBOARD_PASSWORD: bridge }]) {
    process.env = { ...env, ...bad };
    assert.equal(showScheduling(get()), false);
    assert.equal((await GET(get())).status, 404);
    assert.equal((await POST(post())).status, 404);
  }
  assert.equal(calls.length, 0);
});

test("a passwordless dashboard never grants scheduling access, even for direct API requests", async () => {
  assert.equal(showScheduling(get()), true);
  for (const bad of ["", "Bearer token", auth("wrong")]) {
    assert.equal(showScheduling(get({ authorization: bad })), false);
    const denied = await GET(get({ authorization: bad }));
    assert.equal(denied.status, 401);
    assert.match(denied.headers.get("www-authenticate")!, /^Basic/);
    assert.equal((await POST(post(undefined, { authorization: bad }))).status, 401);
  }
  process.env.DASHBOARD_PASSWORD = "new-password";
  assert.equal((await GET(get())).status, 401);
  assert.equal((await GET(get({ authorization: auth("new-password") }))).status, 200);
  delete process.env.DASHBOARD_USERNAME;
  assert.equal((await GET(get())).status, 401);
  assert.equal(calls.length, 0);
});

test("only the authenticated dashboard serves its locally pinned page", async () => {
  const response = await GET(get());
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Save store settings/);
  assert.match(html, /fetch\('\/scheduling'/);
  assert(!html.includes(bridge));
  assert.doesNotMatch(html, /qa-shop|staging|<script src|settings\/approve|Bearer |ree[f]-scheduling-production/i);
  const script = html.split("<script>")[1].split("</script>")[0];
  const hash = createHash("sha256").update(script).digest("base64");
  const csp = response.headers.get("content-security-policy")!;
  assert(csp.includes("script-src 'sha256-" + hash + "'"));
  assert(csp.includes("frame-ancestors 'none'"));
  assert.match(response.headers.get("cache-control")!, /no-store/);
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal(calls.length, 0);
});

test("only same-origin dashboard commands enter the server bridge", async () => {
  assert.equal((await GET(get({ host: "elsewhere.invalid" }))).status, 404);
  assert.equal((await POST(post(undefined, { host: "elsewhere.invalid" }))).status, 404);
  for (const bad of [{ origin: "" }, { origin: "null" }, { origin: "https://untrusted.invalid" },
    { "sec-fetch-site": "same-site" }, { "x-reef-shop": "0" }, { "content-type": "text/plain" }]) {
    assert.equal((await POST(post(undefined, bad))).status, 403);
  }
  for (const bad of ["{", {}, { action: "enable" }, { action: "save", revision: -1, policy: {}, checkout: false },
    { action: "restorePreview" }, { action: "save", revision: 1, policy: {} }]) {
    assert.equal((await POST(post(bad))).status, 400);
  }
  assert.equal((await POST(post("é".repeat(26000)))).status, 413);
  assert.equal((await POST(post(undefined, {}, url + "?debug=1"))).status, 400);
  assert.equal(calls.length, 0);
  const saved = { action: "save", policy: { shippingDays: 31 }, revision: 1, checkout: false };
  for (const data of [{ action: "load" }, { action: "restorePreview", revision: 0 }, saved]) {
    const res = await POST(post({ ...data, extraneous: "untrusted" }));
    assert.equal(res.status, 200);
    assert(!(await res.text()).includes(bridge));
    assert.equal(res.headers.get("set-cookie"), null);
    assert.equal(res.headers.get("access-control-allow-origin"), null);
    const call = calls.at(-1)!;
    assert.equal(call.method, "POST");
    assert.equal(call.url, "https://reef-scheduling-production.up.railway.app/ops-settings");
    for (const field of ["cookie", "origin", "host", "x-forwarded-host"]) assert.equal(call.headers.get(field), null);
    assert.equal(call.headers.get("authorization"), "Bearer " + bridge);
    assert.equal(call.redirect, "error");
    assert.equal(call.credentials, "omit");
    assert.equal(call.cache, "no-store");
    assert.deepEqual(await call.json(), data);
  }
});

test("wrong store, unexpected status, stale save and transport errors are contained without retry", async () => {
  result = () => Response.json({ ...payload, store: "qa.invalid" });
  assert.equal((await POST(post())).status, 502);
  result = () => Response.redirect("https://other.example.invalid/");
  assert.equal((await POST(post())).status, 502);
  result = () => { throw Error(bridge); };
  const offline = await POST(post());
  assert.equal(offline.status, 502);
  assert(!(await offline.text()).includes(bridge));
  result = () => Response.json({ error: "Reload the editor." }, { status: 409 });
  assert.equal((await POST(post())).status, 409);
  assert.equal(calls.length, 4);
});
