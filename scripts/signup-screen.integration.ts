import test from "node:test";
import assert from "node:assert/strict";
import type { Context } from "./cart-launch.integration";

export function registerSignupScreenTests(getContext: () => Context) {
  test("Signup checks require a browser-bound form and fresh provider proof, never a time zone alone", async t => {
    const now = Date.UTC(2026, 11, 20, 16, 15);
    t.mock.timers.enable({ apis: ["Date"], now });
    const { prisma, store } = getContext();
    const { POST } = await import("../app/api/marketing/storefront/route");
    const { signupConfig, signupRejection } = await import("../lib/marketing/signup-screen");
    const origin = "https://store.example", endpoint = "https://app.example/api/marketing/storefront";
    const settings = {
      TURNSTILE_HOSTNAMES: "store.example", TURNSTILE_SITE_KEY: "public-site",
      TURNSTILE_SECRET: "server-only", MARKETING_SIGNUP_TICKET_SECRET: "private-test-fixture".repeat(2),
    };
    const before = Object.fromEntries(Object.keys(settings).map(k => [k, process.env[k]]));
    const priorFetch = globalThis.fetch;
    const where = { shop_kind_key: { shop: store.shop(), kind: "FLOW", key: "welcome" } };
    const saved = await prisma.marketingResource.findUniqueOrThrow({ where });
    const used = new Set<string>();
    const url = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
    Object.assign(process.env, settings);
    globalThis.fetch = async (input, init) => {
      assert.equal(String(input), url);
      const form = init?.body as URLSearchParams;
      assert.equal(form.get("secret"), settings.TURNSTILE_SECRET);
      assert.equal(form.has("email"), false);
      const token = form.get("response")!;
      if (token === "network") throw new Error("offline");
      if (token === "broken") return Response.json({}, { status: 500 });
      const success = !used.has(token) && token !== "rejected";
      used.add(token);
      return Response.json({ success, hostname: token === "different" ? "localhost" : "store.example",
        action: token === "wrong" ? "other" : "signup" });
    };
    const request = (b: object, client = "Mobile Safari") => new Request(endpoint, {
      method: "POST", headers: { origin, "user-agent": client, "x-forwarded-for": "192.0.2.108" },
      body: JSON.stringify(b),
    });
    try {
      await prisma.marketingResource.update({ where, data: { enabled: true, data: { ...(saved.data as object), reviewed: true } } });
      const anonymousId = crypto.randomUUID();
      const config = await (await POST(request({ action: "config", anonymousId }))).json();
      t.mock.timers.setTime(now + 9000);
      assert.ok(config.enabled && config.signupTicket);
      assert.equal(config.turnstileSiteKey, settings.TURNSTILE_SITE_KEY);
      assert.ok(!JSON.stringify(config).includes(settings.TURNSTILE_SECRET));
      assert.equal(signupConfig("https://localhost", { anonymousId }), null);
      const submission = { action: "signup", email: "defense@example.com", emailConsent: true,
        signupTicket: config.signupTicket, anonymousId, elapsedMs: 1450, timezone: "Europe/Moscow" };
      const submit = (extra: object, ua?: string) => POST(request({ ...submission, ...extra }, ua));
      assert.equal((await submit({ anonymousId: crypto.randomUUID() })).status, 409);
      assert.equal((await submit({ signupTicket: config.signupTicket + "a" })).status, 409);
      assert.equal((await submit({})).status, 403);
      for (const turnstileToken of ["rejected", "different", "wrong", "a".repeat(2049)])
        assert.equal((await submit({ turnstileToken })).status, 403);
      for (const turnstileToken of ["network", "broken"])
        assert.equal((await submit({ turnstileToken })).status, 503);
      const fingerprint = '"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36"';
      assert.equal((await submit({ turnstileToken: "quoted" }, fingerprint)).status, 403);
      assert.equal(await prisma.marketingProfile.count({ where: { shop: store.shop(), email: submission.email } }), 0);
      const guard = (token: string, address = submission.email, elapsedMs = 1500) =>
        signupRejection(request({}), origin, { ...submission, turnstileToken: token, elapsedMs }, address);
      assert.equal(await guard("fresh"), null);
      assert.equal((await guard("fresh"))?.status, 403);
      assert.equal(await guard("second"), null);
      assert.equal((await guard("rapid", "other@example.com", 90))?.status, 429);
      assert.equal(await guard("third"), null);
      assert.equal(await guard("fourth"), null);
      assert.equal((await guard("fifth"))?.status, 429);
      t.mock.timers.setTime(now + 86400001);
      assert.equal((await guard("expired"))?.status, 409);
      delete process.env.TURNSTILE_SECRET;
      assert.equal(signupConfig(origin, {anonymousId}), null);
      assert.equal((await guard("missing config"))?.status, 503);
      assert.equal((await POST(request({action: "event", type:"PRODUCT_VIEWED", anonymousId, id:crypto.randomUUID()}))).status,200);
    } finally {
      globalThis.fetch = priorFetch;
      for (const [name, value] of Object.entries(before)) {
        if (value === undefined) delete process.env[name]; else process.env[name] = value;
      }
      await prisma.marketingResource.update({ where, data: { enabled: saved.enabled, data: saved.data as object } });
    }
  });
}
