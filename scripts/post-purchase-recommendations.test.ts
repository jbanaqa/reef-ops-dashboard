import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../app/generated/prisma/client";
import { readRecentOrderBaskets, refreshPostPurchaseRecommendations, refreshPostPurchaseRecommendationsForShops } from "../lib/post-purchase/recommendation-store";
import { buildRecommendationSnapshot, DAY_MS } from "../lib/post-purchase/recommendations";

const shop = "corals-anonymous.myshopify.com";
const now = Date.parse("2026-11-29T12:00:00Z");
const date = (daysAgo: number) => new Date(now - daysAgo * DAY_MS);
const boxFee = 8216362287330;
const shippingProtection = 9275587821794;
const alternateProtection = 8132094165218;
const line = (product_id: number, quantity = 1, current_quantity?: number) =>
  ({ product_id, quantity, ...(current_quantity === undefined ? {} : { current_quantity }) });

test("compiles 90-day pairs from the latest eligible Shopify orders, counting each pair once per order", { timeout: 15_000 }, async () => {
  const database = await PGlite.create();
  const socket = new PGLiteSocketServer({ db: database, host: "127.0.0.1", port: 0, maxConnections: 1 });
  let prisma: PrismaClient | undefined;
  try {
    await database.exec(await readFile("prisma/migrations/20260907000000_add_our_klaviyo/migration.sql", "utf8"));
    await socket.start();
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: `postgresql://postgres:postgres@${socket.getServerConn()}/postgres`, max: 1 }),
    });

    const order = (id: number, daysAgo: number, line_items: ReturnType<typeof line>[]) => ({
      id, created_at: date(daysAgo).toISOString(), line_items, test: false,
      cancelled_at: null as string | null, financial_status: "paid",
    });
    const a = order(101, 10, [line(100), line(200), line(300)]);
    const b = order(102, 90, [line(100), line(200), line(300), line(boxFee), line(shippingProtection), line(alternateProtection)]);
    const c = order(103, 5, [line(100), line(500, 10), line(500, 5)]);
    const old = order(104, 91, [line(100), line(200)]);
    const fake = { ...order(105, 8, [line(100), line(200)]), test: true };
    const cancelled = order(106, 9, [line(100), line(200)]);
    const refunded = order(107, 11, [line(100), line(200)]);
    await prisma.marketingEvent.createMany({
      data: [
        { key: "created-a", shop, type: "orders/create", occurredAt: date(10), payload: a },
        { key: "updated-a", shop, type: "orders/updated", occurredAt: date(2), payload: {
          ...a, line_items: [
            line(100, 1, 1), line(200, 7, 3), line(200, 1, 1), line(300, 2, 0), line(400),
            line(boxFee), line(shippingProtection), line(alternateProtection),
          ],
        } },
        { key: "created-b", shop, type: "orders/create", occurredAt: date(90), payload: b },
        { key: "updated-b", shop, type: "orders/updated", occurredAt: date(6), payload: {
          ...b, financial_status: "partially_refunded",
        } },
        { key: "created-c", shop, type: "orders/create", occurredAt: date(5), payload: c },
        { key: "old-order-recent-update", shop, type: "orders/updated", occurredAt: date(1), payload: old },
        { key: "test-order", shop, type: "orders/create", occurredAt: date(8), payload: fake },
        { key: "before-cancel", shop, type: "orders/create", occurredAt: date(9), payload: cancelled },
        { key: "after-cancel", shop, type: "orders/updated", occurredAt: date(1), payload: {
          ...cancelled, cancelled_at: date(1).toISOString(),
        } },
        { key: "before-refund", shop, type: "orders/create", occurredAt: date(11), payload: refunded },
        { key: "after-refund", shop, type: "orders/updated", occurredAt: date(1), payload: {
          ...refunded, financial_status: "refunded",
        } },
        { key: "foreign-order", shop: "other.myshopify.com", type: "orders/updated", occurredAt: date(0), payload: a },
      ],
    });

    const baskets = await readRecentOrderBaskets(prisma, shop, now);
    assert.equal(baskets.length, 4, "one basket per eligible latest event, including an old order edited recently");
    const byDate = new Map(baskets.map(basket => [basket.createdAt, basket.productIds]));
    assert.deepEqual(byDate.get(a.created_at), [
      "100", "200", "200", "400", String(boxFee), String(shippingProtection), String(alternateProtection),
    ]);
    assert.deepEqual(byDate.get(b.created_at), b.line_items.map(item => String(item.product_id)));
    assert.deepEqual(byDate.get(old.created_at), ["100", "200"]);

    const snapshot = {
      asOf: now,
      orderCount: 3,
      oldestOrder: +date(90),
      pairs: [[100, [[200, 2]]], [200, [[100, 2]]]],
    };
    assert.deepEqual(buildRecommendationSnapshot(shop, now, baskets), snapshot);

    const key = { shop, kind: "POST_PURCHASE_RECOMMENDATIONS", key: "90-day-history-pairs" };
    const db = prisma;
    const saved = () => db.marketingResource.findUniqueOrThrow({ where: { shop_kind_key: key } });
    await db.marketingResource.create({ data: { ...key, key: "90-day-pairs", name: "Old pool snapshot", data: {}, updatedAt: date(0) } });
    assert.equal((await refreshPostPurchaseRecommendations(db, shop, now)).status, "refreshed");
    assert.deepEqual((await saved()).data, snapshot);
    assert.deepEqual(await refreshPostPurchaseRecommendations(db, shop, now + 1000), { status: "not due" });
    assert.equal((await refreshPostPurchaseRecommendations(db, shop, now + DAY_MS)).status, "refreshed");
    assert.deepEqual((await saved()).data, { asOf: now + DAY_MS, orderCount: 2, oldestOrder: +date(10), pairs: [] });
    assert.deepEqual(await refreshPostPurchaseRecommendations(db, shop, now), { status: "not due" });
  } finally {
    await prisma?.$disconnect();
    await socket.stop();
    await database.close();
  }
});

test("refreshes Corals and Macro separately, normalizes proven aliases, and retains Macro counts on source failure", { timeout: 15_000 }, async () => {
  const database = await PGlite.create();
  const socket = new PGLiteSocketServer({ db: database, host: "127.0.0.1", port: 0, maxConnections: 1 });
  let prisma: PrismaClient | undefined;
  const macro = "macroalgaefarms.myshopify.com";
  const canonical = "coralsanonymouswholesale.myshopify.com";
  try {
    await database.exec(await readFile("prisma/migrations/20260907000000_add_our_klaviyo/migration.sql", "utf8"));
    await socket.start();
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: `postgresql://postgres:postgres@${socket.getServerConn()}/postgres`, max: 1 }),
    });
    const db = prisma;
    await db.marketingEvent.createMany({ data: [1, 2].map(id => ({
      key: `ca-order-${id}`, shop, type: "orders/create", occurredAt: date(id),
      payload: { id, created_at: date(id).toISOString(), line_items: [line(100), line(200)],
        test: false, cancelled_at: null, financial_status: "paid" },
    })) });
    let sourceCalls = 0;
    const results = await refreshPostPurchaseRecommendationsForShops(db, [shop, canonical, macro], now, {
      macroBaskets: async (domain, asOf) => {
        sourceCalls++;
        assert.equal(domain, macro);
        assert.equal(asOf, now);
        return [1, 2].map(days => ({ createdAt: date(days).toISOString(),
          productIds: ["700", "800", "9349484708099", "9349484740867", "9719403118851"] }));
      },
    });
    assert.equal(results.length, 2, "the canonical Macro alias must not create another tenant or refresh");
    assert.ok(results.every(result => result.status === "fulfilled" && result.value.result.status === "refreshed"));
    assert.equal(sourceCalls, 1);
    const saved = (domain: string) => db.marketingResource.findUniqueOrThrow({
      where: { shop_kind_key: { shop: domain, kind: "POST_PURCHASE_RECOMMENDATIONS", key: "90-day-history-pairs" } },
    });
    assert.deepEqual((await saved(shop)).data, {
      asOf: now, orderCount: 2, oldestOrder: +date(2), pairs: [[100, [[200, 2]]], [200, [[100, 2]]]],
    });
    const originalMacro = await saved(macro);
    assert.deepEqual(originalMacro.data, {
      asOf: now, orderCount: 2, oldestOrder: +date(2), pairs: [[700, [[800, 2]]], [800, [[700, 2]]]],
    });
    assert.equal(await db.marketingResource.count({ where: { shop: canonical } }), 0);
    const next = await refreshPostPurchaseRecommendationsForShops(db, [shop, macro], now + DAY_MS, {
      macroBaskets: async () => { throw new Error("Macro history unavailable"); },
    });
    assert.equal(next[0].status, "fulfilled", "Macro failure cannot prevent the Corals refresh");
    assert.equal(next[1].status, "rejected");
    assert.equal(+(await saved(shop)).updatedAt, now + DAY_MS);
    assert.deepEqual((await saved(macro)).data, originalMacro.data);
    assert.equal(+(await saved(macro)).updatedAt, +originalMacro.updatedAt);
  } finally {
    await prisma?.$disconnect();
    await socket.stop();
    await database.close();
  }
});
