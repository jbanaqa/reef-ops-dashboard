import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { runWithMarketingBrand } from "../lib/marketing/context";
import type { Context } from "./cart-launch.integration";

const shop = "macroalgaefarms.myshopify.com";
const identity = { id: "gid://shopify/Shop/66771517699", myshopifyDomain: "coralsanonymouswholesale.myshopify.com" };
const shopifyId = "9876543210463";
const money = (amount: string) => ({ shopMoney: { amount, currencyCode: "USD" } });
const order = (number: number, createdAt: Date) => ({
  id: "gid://shopify/Order/" + number, name: "#" + number,
  createdAt: createdAt.toISOString(), updatedAt: createdAt.toISOString(),
  test: false, cancelledAt: null as string | null, displayFinancialStatus: "PAID",
  customer: { id: "gid://shopify/Customer/" + shopifyId },
  totalPriceSet: money("250.00"), netPaymentSet: money("215.64"),
});

async function setup({ prisma }: Context) {
  const now = new Date();
  const ago = (seconds: number) => new Date(+now - seconds * 1000);
  const sentAt = ago(24), clicked = ago(20), purchased = ago(11);
  const settings = await prisma.marketingResource.create({ data: {
    shop, kind: "SETTINGS", key: "global", name: "Macro order fixture", data: { operations: { ingestEnabled: true } },
  } });
  const profile = await prisma.marketingProfile.create({ data: {
    shop, shopifyId, email: randomUUID() + "@example.com", lists: ["fixture"],
    consents: { create: { channel: "EMAIL", status: "UNSUBSCRIBED", suppressed: true, source: "fixture", occurredAt: ago(2) } },
  }, include: { consents: true } });
  const campaign = await prisma.marketingCampaign.create({ data: {
    shop, name: "Holiday Sale 1", status: "COMPLETED", subject: "Macro fixture",
    content: {}, audience: {}, scheduledAt: sentAt, expandedAt: sentAt,
  } });
  const message = await prisma.marketingMessage.create({ data: {
    shop, key: "macro-test:" + campaign.id, campaignId: campaign.id, profileId: profile.id, status: "SENT",
    sentAt, dueAt: sentAt, channel: "EMAIL", subject: campaign.subject, content: {},
  } });
  for (const [type, occurredAt] of [["DELIVERED", sentAt], ["OPENED", ago(21)], ["CLICKED", clicked]] as const)
    await prisma.marketingEvent.create({ data: { shop, type, key: type + ":" + message.id, occurredAt, profileId: profile.id, messageId: message.id } });
  const { reconcileMacroOrders } = await import("../lib/marketing/macro-orders");
  const { campaignReport } = await import("../lib/marketing/campaign-report");
  const page = { nodes: [order(1463, purchased)], pageInfo: { hasNextPage: false, endCursor: null as string | null } };
  const response = { shop: { ...identity }, orders: page };
  const requests: { query: string; after: string | null }[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.hostname, shop, "no other store or email provider");
    if (url.pathname === "/admin/oauth/access_token") return Response.json({ access_token: "macro-fixture", expires_in: 3600 });
    assert.equal(url.pathname, "/admin/api/2026-07/graphql.json");
    const body = JSON.parse(String(init?.body));
    assert.match(body.query, /query MacroCampaignOrders/);
    assert.doesNotMatch(body.query, /mutation|email|phone|addresses/i);
    requests.push(body.variables);
    return Response.json({ data: response });
  };
  return { now, ago, clicked, purchased, settings, message, profile, page, response, requests, reconcileMacroOrders,
    report: () => campaignReport(campaign.id),
    saved: () => prisma.marketingEvent.findMany({ where: { shop, type: "ORDER" }, orderBy: { key: "asc" } }),
    current: () => prisma.marketingProfile.findUniqueOrThrow({ where: { id: profile.id }, include: { consents: true } }),
  };
}

async function isolated(context: Context, work: (h: Awaited<ReturnType<typeof setup>>) => Promise<void>) {
  const { prisma } = context;
  const env = {
    SPECIES_LIBRARY_SHOP_DOMAIN: shop, MACROALGAE_SHOPIFY_CLIENT_ID: "fixture",
    MACROALGAE_SHOPIFY_CLIENT_SECRET: "fixture", MACROALGAE_MARKETING_INGEST_ENABLED: "true",
  };
  const previous = Object.keys(env).map(key => [key, process.env[key]] as const);
  const previousFetch = globalThis.fetch;
  const where = { shop };
  // Unlike other test tenants, the allowlisted shop name is fixed. Reserve it
  // only while these isolated database tests run and release it for route tests.
  assert.match(process.env.DATABASE_URL || "", /^postgresql:\/\/postgres:postgres@127\.0\.0\.1:\d+\/postgres$/);
  assert.equal(await prisma.marketingProfile.count({ where }), 0);
  assert.equal(await prisma.marketingResource.count({ where }), 0);
  assert.equal(await prisma.marketingCampaign.count({ where }), 0);
  assert.equal(await prisma.marketingEvent.count({ where }), 0);
  Object.assign(process.env, env);
  try {
    await runWithMarketingBrand("macroalgae-farms", async () => work(await setup(context)));
  } finally {
    globalThis.fetch = previousFetch;
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    await prisma.marketingEvent.deleteMany({ where });
    await prisma.marketingMessage.deleteMany({ where });
    await prisma.marketingCampaign.deleteMany({ where });
    await prisma.marketingConsent.deleteMany({ where: { profile: { is: where } } });
    await prisma.marketingProfile.deleteMany({ where });
    await prisma.marketingResource.deleteMany({ where });
  }
}

export function registerMacroOrderTests(context: () => Context) {
  test("Macro orders: only #1463 can be recovered before the cutover, including delayed webhooks", async () => isolated(context(), async h => {
    const purchase = new Date("2026-12-15T19:20:37Z");
    const old = new Date("2026-12-14T21:15:07Z");
    const sameMinute = new Date("2026-12-15T19:20:52Z");
    h.page.nodes = [order(7511461822723, purchase), order(1462, old), order(9999, sameMinute)];
    await h.reconcileMacroOrders();
    assert.match(String(h.requests[0].query), /created_at:>='2026-12-15T19:20:37.000Z'/);
    const { ingest } = context();
    for (const topic of ["orders/create", "orders/updated"]) {
      for (const row of h.page.nodes.slice(1)) {
        await ingest.ingestShopify(topic, randomUUID(), {
          id: row.id.split("/").at(-1), customer: { id: shopifyId },
          created_at: row.createdAt, updated_at: h.now.toISOString(),
        });
      }
    }
    assert.deepEqual((await h.saved()).map(row => row.key), ["order:7511461822723"]);
    assert.deepEqual((await h.current()).lastOrderAt, purchase);
  }));

  test("Macro orders: #1463 is credited once to its click at net payment without sending or resubscribing", async () => isolated(context(), async h => {
    const { prisma } = context();
    const [sale] = h.page.nodes;
    h.page.nodes.push(sale,
      { ...order(1464, h.ago(8)), test: true },
      { ...order(1465, h.ago(7)), customer: { id: "gid://shopify/Customer/99991" } },
      { ...order(1462, h.ago(14)), displayFinancialStatus: "REFUNDED", netPaymentSet: money("0") },
      { ...order(1461, h.ago(15)), cancelledAt: h.ago(14).toISOString() },
    );
    await h.reconcileMacroOrders({ dryRun: true });
    assert.equal(h.requests.length, 1);
    assert.deepEqual(await h.saved(), []);
    assert.deepEqual(await h.current(), h.profile);
    assert.deepEqual(await prisma.marketingResource.findMany({ where: { shop } }), [h.settings]);

    await h.reconcileMacroOrders();
    const rows = await h.saved();
    assert.deepEqual(rows.map(r => r.key), ["order:1461", "order:1462", "order:1463"]);
    assert.equal(rows[2].profileId, h.profile.id);
    assert.equal(rows[2].messageId, null);
    assert.deepEqual(rows[2].occurredAt, h.purchased);
    assert.doesNotMatch(JSON.stringify(rows[2].payload), /customer|@example|shopifyId/i);
    const report = await h.report();
    assert.equal(report.totals.ordered, 1);
    assert.deepEqual(report.totals.revenue, { USD: 215.64 });
    assert.equal(report.orders[0].label, "#1463");
    assert.equal(report.orders[0].interaction, "CLICKED");
    assert.deepEqual(report.orders[0].interactedAt, h.clicked);
    sale.netPaymentSet = money("999.00");
    await h.reconcileMacroOrders();
    assert.deepEqual(await h.saved(), rows, "overlapping retries cannot overwrite existing payments");
    assert.equal(await prisma.marketingProfile.count({ where: { shop } }), 1);
    const profile = await h.current();
    assert.deepEqual(profile.lastOrderAt, h.purchased);
    assert.deepEqual(profile.consents, h.profile.consents);
    assert.deepEqual(profile.lists, h.profile.lists);
    assert.deepEqual(await prisma.marketingMessage.findMany({ where: { shop } }), [h.message]);
  }));

  test("Macro orders: a disabled connection or an unexpected store cannot import sales", async () => isolated(context(), async h => {
    await assert.rejects(runWithMarketingBrand("corals-anonymous", () => h.reconcileMacroOrders()), /Expected Macroalgae/);
    process.env.MACROALGAE_MARKETING_INGEST_ENABLED = "false";
    await h.reconcileMacroOrders();
    assert.equal(h.requests.length, 0);
    process.env.MACROALGAE_MARKETING_INGEST_ENABLED = "true";
    h.response.shop.id = "gid://shopify/Shop/999";
    await assert.rejects(h.reconcileMacroOrders(), /Shopify identity/);
    h.response.shop = { ...identity, myshopifyDomain: "other.myshopify.com" };
    await assert.rejects(h.reconcileMacroOrders(), /Shopify identity/);
    assert.deepEqual(await h.saved(), []);
    assert.deepEqual(await h.current(), h.profile);
  }));

  test("Macro orders: a late Shopify delivery and a second scan cannot duplicate a recovered sale", async () => isolated(context(), async h => {
    await h.reconcileMacroOrders();
    const { ingest } = context();
    const payload = {
      id: 1463, name: "#1463", customer: { id: shopifyId }, financial_status: "paid",
      created_at: h.purchased.toISOString(), updated_at: h.purchased.toISOString(),
      total_price: "250.00", currency: "USD",
    };
    await ingest.ingestShopify("orders/create", "shopify:orders/create:late", payload);
    await ingest.ingestShopify("orders/updated", "shopify:orders/updated:later", payload);
    await h.reconcileMacroOrders();
    assert.equal((await h.saved()).length, 1);
    const result = await h.report();
    assert.equal(result.totals.ordered, 1);
    assert.deepEqual(result.totals.revenue, { USD: 215.64 });
    assert.equal(result.orders[0].interaction, "CLICKED");
  }));

  test("Macro orders: page retries keep their range, backfill never moves the latest purchase backwards", async () => isolated(context(), async h => {
    h.page.pageInfo = { hasNextPage: true, endCursor: "next-page" };
    await h.reconcileMacroOrders({ now: h.ago(5) });
    assert.equal(h.requests[0].after, null);
    await assert.rejects(h.reconcileMacroOrders({ now: h.ago(4) }), /order page/);
    h.page.nodes = [order(1460, h.ago(18))];
    h.page.pageInfo = { hasNextPage: false, endCursor: null };
    await h.reconcileMacroOrders({ now: h.ago(3) });
    assert.deepEqual(h.requests[2], { query: h.requests[0].query, after: "next-page" });
    assert.deepEqual((await h.current()).lastOrderAt, h.purchased);
    h.page.nodes = [order(1464, h.ago(2))];
    await h.reconcileMacroOrders({ now: h.now });
    assert.equal(h.requests[3].after, null);
    assert.notEqual(h.requests[3].query, h.requests[0].query);
    assert.deepEqual((await h.saved()).map(event => event.key), ["order:1460", "order:1463", "order:1464"]);
  }));
}
