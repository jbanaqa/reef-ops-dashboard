import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { JSDOM } from "jsdom";
import { NextRequest } from "next/server";
import { proxy } from "../proxy";
import { isRestockEmailConfigured } from "../lib/restock-email";

const origin = "https://unsubscribe.coralsanonymous.com";
const path = "/api/restock-waitlist/unsubscribe";
const dashboard = "https://dashboard.example.test";

function configure(t: TestContext) {
  const previous = process.env;
  t.after(() => { process.env = previous; });
  process.env = {
    ...previous, DATABASE_URL: "postgresql://test:test@127.0.0.1:1/test",
    RESEND_API_KEY: "test-only", RESEND_FROM_EMAIL: "alerts@example.test",
    SHOPIFY_STORE_PUBLIC_URL: "https://coralsanonymous.com",
    MARKETING_UNSUBSCRIBE_ORIGIN: origin + "/", APP_BASE_URL: dashboard,
  };
}

test("manual and automatic restock emails use the same public opt-out host and retain product links", async t => {
  configure(t);
  const base = { status: "Waiting", email: "customer@example.test", productTitle: "Blue & <Green>" };
  const manual = { ...base, id: "manual", productHandle: "coral?variant=123", unsubscribeToken: "demo+/?&" };
  const automatic = { ...base, id: "automatic", productHandle: "coral", unsubscribeToken: "other-demo" };
  const update = t.mock.fn(async ({ data }: { data: { status: string } }) => data);
  const globals = globalThis as typeof globalThis & { prisma?: unknown };
  const previous = globals.prisma;
  t.after(() => { globals.prisma = previous; });
  globals.prisma = {
    productInventoryState: { findUnique: async () => ({ id: "test", totalAvailable: 0 }), update: async () => {} },
    productRestockWaitlist: { findUnique: async () => manual, findMany: async () => [automatic], update },
  };
  const messages: { text: string; html: string }[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    messages.push(JSON.parse(String(init.body)));
    return Response.json({ id: "mock-email" });
  });
  const waitlist = await import("../lib/product-restock-waitlist");
  await waitlist.manuallySendProductRestockWaitlistEntry(manual.id);
  await waitlist.processProductRestockWaitlist({ shop: "example.test", productId: "123", currentProductTotal: 1 });
  assert.equal(messages.length, 2);
  assert.deepEqual(update.mock.calls.map(c => c.arguments[0].data.status), ["Notified", "Notified"]);
  for (const [i, row] of [manual, automatic].entries()) {
    const { text, html } = messages[i];
    const product = "https://coralsanonymous.com/products/" + row.productHandle;
    const unsubscribe = origin + path + "?token=" + encodeURIComponent(row.unsubscribeToken);
    assert.ok(text.includes(product) && text.includes(unsubscribe));
    assert.ok(!(text + html).includes("dashboard.example.test"));
    const document = new JSDOM(html).window.document;
    assert.ok(document.body.textContent?.includes(row.productTitle));
    const links = Array.from(document.links);
    assert.equal(links.find(a => /view product/i.test(a.textContent || ""))?.href, product);
    assert.equal(links.find(a => /unsubscribe from this alert/i.test(a.textContent || ""))?.href, unsubscribe);
  }
  const { GET } = await import("../app/api/restock-waitlist/unsubscribe/route");
  const response = await GET(new Request(origin + path + "?token=" + encodeURIComponent(manual.unsubscribeToken)));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(update.mock.calls.at(-1)?.arguments[0].data.status, "Unsubscribed");
});

test("missing or invalid public origin never falls back to the dashboard", t => {
  configure(t);
  delete process.env.MARKETING_UNSUBSCRIBE_ORIGIN;
  assert.equal(isRestockEmailConfigured(), false);
  for (const invalid of [dashboard, origin + ".example.test", origin + "/other", origin.replace("https:", "http:")]) {
    process.env.MARKETING_UNSUBSCRIBE_ORIGIN = invalid;
    assert.equal(isRestockEmailConfigured(), false);
  }
  delete process.env.APP_BASE_URL;
  process.env.MARKETING_UNSUBSCRIBE_ORIGIN = origin;
  assert.equal(isRestockEmailConfigured(), true);
});

test("branded host permits restock opt-out without opening staff pages; old links still pass", t => {
  configure(t);
  const visit = (route: string, host = origin) =>
    proxy(new NextRequest(host + route, { headers: { host: new URL(host).host } }));
  assert.equal(visit(path + "?token=demo").status, 200);
  assert.equal(visit(path + "?token=demo", dashboard).status, 200);
  assert.equal(visit("/api/marketing/unsubscribe?token=demo").status, 200);
  for (const route of ["/", "/restock-waitlist", "/api/restock-waitlist", path + "/more"]) {
    assert.equal(visit(route).status, 404);
  }
});
