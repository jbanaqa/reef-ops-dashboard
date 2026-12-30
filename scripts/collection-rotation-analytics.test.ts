import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const shop = "rotation-fixture.myshopify.com";
const source = "SHOPIFY_REPORTS";
const fields = ["product_id", "product_title", "net_items_sold", "orders", "net_sales"];
const report = (rows: unknown[]) => ({ columns: fields.map((name) => ({ name })), rows });
const product = { product_id: "11", product_title: "Acro", net_items_sold: "6", orders: "4", net_sales: "120.99" };

test("rotation analytics use only complete Shopify sales reports", async (t) => {
  const db = await PGlite.create();
  const socket = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0, maxConnections: 1 });
  const original = { ...process.env };
  const originalFetch = globalThis.fetch;
  t.after(async () => {
    globalThis.fetch = originalFetch;
    process.env = original;
    await socket.stop();
    await db.close();
  });
  const migration = async (name: string) => readFile(`prisma/migrations/${name}/migration.sql`, "utf8");
  const base = await migration("20260727160000_add_weighted_collection_rotation");
  await db.exec(base.slice(base.indexOf('CREATE TABLE "CollectionProductAnalytics"')));
  await db.exec(await migration("20260728000000_add_analytics_period_offset"));
  await socket.start();
  Object.assign(process.env, {
    DATABASE_URL: `postgresql://postgres:postgres@${socket.getServerConn()}/postgres`,
    SHOPIFY_SHOP_DOMAIN: shop,
    SHOPIFY_CLIENT_ID: "mock", SHOPIFY_CLIENT_SECRET: "mock",
    COLLECTION_ROTATION_INTERVAL_MINUTES: "240",
  });
  const queries: string[] = [];
  let getTable: () => unknown = () => report([product]);
  globalThis.fetch = async (url, init) => {
    assert.equal(new URL(String(url)).host, shop);
    if (String(url).endsWith("access_token")) return Response.json({ access_token: "test", expires_in: 3600 });
    queries.push(JSON.parse(String(init?.body)).variables.query);
    const tableData = await getTable();
    return Response.json({ data: { shopifyqlQuery: { parseErrors: [], tableData } } });
  };

  const { prisma } = await import("../lib/prisma");
  const { rotationSalesWindow, fetchShopifyReportMetrics, syncCollectionAnalytics, readRotationSalesSnapshot } =
    await import("../lib/collection-rotation-analytics");
  const current = { shop, source, lookbackDays: 14, periodOffset: 0 };
  const read = () => readRotationSalesSnapshot(shop, 14);
  const refresh = () => syncCollectionAnalytics(source, 14);
  const products = () => prisma.collectionProductAnalytics.findMany({ where: current });

  try {
    await t.test("inclusive Pacific calendar dates match stored windows through midnight, DST and New Year", async () => {
      for (const [stamp, since, until, start] of [
        ["2027-01-01T07:59:59Z", "2026-12-18", "2026-12-31", "08"],
        ["2027-01-01T08:00:00Z", "2026-12-19", "2027-01-01", "08"],
        ["2026-03-21T15:00:00Z", "2026-03-08", "2026-03-21", "08"],
        ["2026-11-14T15:00:00Z", "2026-11-01", "2026-11-14", "07"],
      ]) {
        const now = new Date(stamp);
        const recent = rotationSalesWindow(14, 0, now);
        const prior = rotationSalesWindow(14, 1, now);
        assert.equal(recent.windowStartedAt.toISOString(), since + "T" + start + ":00:00.000Z");
        assert.equal(recent.windowEndedAt.getTime(), now.getTime());
        assert.equal(prior.windowEndedAt.getTime() + 1, recent.windowStartedAt.getTime());
        assert.equal(Date.parse(since) - Date.parse(prior.since), 14 * 86_400_000);
        assert.equal(Date.parse(since) - Date.parse(prior.until), 86_400_000);
        await fetchShopifyReportMetrics(14, 0, now);
        assert.ok(queries.at(-1)?.includes(`SINCE ${since} UNTIL ${until} `));
      }
    });

    await t.test("old receipts cannot certify a snapshot, complete refresh replaces only one period", async () => {
      await prisma.collectionAnalyticsSync.create({ data: { shop, source, lookbackDays: 14, status: "Completed", completedAt: new Date() } });
      await assert.rejects(read(), /No complete/);
      getTable = () => report([product, ["gid://shopify/Product/11", "Old Acro", -1, 0, -20], ["12", "Clown", 2, 1, 20]]);
      await syncCollectionAnalytics(source, 14, 1);
      await syncCollectionAnalytics(source, 30);
      await refresh();
      const snapshot = await read();
      assert.equal(snapshot.rows.length, 2);
      const eleven = snapshot.rows.find((row) => row.productId === "11");
      assert.equal(eleven?.unitsSold, 5);
      assert.equal(eleven?.revenue, 100.99);
      assert.equal(eleven?.syncedAt.getTime(), snapshot.syncedAt.getTime());
      getTable = () => report([product, { ...product, product_id: null }]);
      await refresh();
      assert.deepEqual((await read()).rows.map((row) => row.productId), ["11"]);
      assert.equal((await readRotationSalesSnapshot(shop, 14, 1)).rows.length, 2);
      assert.equal((await readRotationSalesSnapshot(shop, 30)).rows.length, 2);
    });

    const sales = Array.from({ length: 10000 }, (_, i) => ({ ...product, product_id: String(10001 + i) }));
    function pageOffset() {
      const query = queries.at(-1) ?? "";
      assert.match(query, /ORDER BY product_id ASC, product_title ASC LIMIT 1000( OFFSET \d+)?$/);
      return Number(query.match(/OFFSET (\d+)$/)?.[1] || 0);
    }

    await t.test("stable pages count overlaps once, including exactly full reports", async () => {
      for (const [size, expected] of [
        [999, [0]], [1000, [0, 999]], [1001, [0, 999]], [2001, [0, 999, 1998]],
      ] as const) {
        const offsets: number[] = [];
        getTable = () => {
          const offset = pageOffset();
          offsets.push(offset);
          return report(sales.slice(offset, Math.min(offset + 1000, size)));
        };
        const rows = await fetchShopifyReportMetrics(14);
        assert.deepEqual(offsets, expected);
        assert.deepEqual(rows.map((row) => row.productId), sales.slice(0, size).map((row) => row.product_id));
      }
      // The same product under another title is legitimate across page boundaries.
      getTable = () => report(pageOffset() ? [sales[999], { ...sales[999], product_title: "Old" }] : sales.slice(0, 1000));
      const result = await syncCollectionAnalytics(source, 60);
      assert.equal(result.rowCount, 1000);
      const { rows } = await readRotationSalesSnapshot(shop, 60);
      assert.equal(rows.find((row) => row.productId === sales[999].product_id)?.unitsSold, 12);
    });

    await t.test("changed, missing, repeated, malformed and capped pages never replace a good snapshot", async () => {
      const saved = await products();
      const first = report(sales.slice(0, 1000));
      for (const next of [
        first, report([]), report([sales[1000]]), report([{ ...sales[999], net_sales: "999" }]),
        report([sales[999], sales[678]]), report([sales[999], { ...sales[1000], orders: "unknown" }]),
        report(sales.slice(999, 2000)), null,
      ]) {
        getTable = () => pageOffset() ? next : first;
        await assert.rejects(refresh(), /incomplete/i);
        assert.deepEqual(await products(), saved);
        await assert.rejects(read(), /No complete/);
      }
      const start = queries.length;
      getTable = () => report(sales.slice(pageOffset(), pageOffset() + 1000));
      await assert.rejects(refresh(), /safety limit/);
      assert.equal(queries.length - start, 10);
      assert.deepEqual(await products(), saved);
      getTable = () => report([product]);
      await refresh();
    });

    await t.test("prior-period failure never poisons current data", async () => {
      getTable = () => null;
      await assert.rejects(syncCollectionAnalytics(source, 14, 1), /incomplete/i);
      await assert.rejects(readRotationSalesSnapshot(shop, 14, 1), /No complete/);
      assert.equal((await read()).rows.length, 1);
    });

    await t.test("missing, malformed, capped and failed reports preserve good data without silently scoring it", async () => {
      const saved = await products();
      for (const table of [
        null, {}, { columns: [], rows: [] }, report([[11, "Acro", 2]]),
        report([{ ...product, net_sales: null }]), report([{ ...product, orders: "N/A" }]),
        report([{ ...product, product_id: null }]),
        report([product, { ...product, product_id: "bad" }]), report(Array(1000).fill(product)),
      ]) {
        getTable = () => table;
        await assert.rejects(refresh(), /incomplete|limit/i);
        assert.deepEqual(await products(), saved);
        await assert.rejects(read(), /No complete/);
      }
      getTable = () => { throw new Error("timeout"); };
      await assert.rejects(refresh(), /timeout/);
      assert.deepEqual(await products(), saved);
    });

    await t.test("a write failure after deletion rolls back, a real zero report clears only that window", async () => {
      const saved = await products();
      getTable = () => report([{ ...product, product_title: "simulate-db-error" }]);
      await db.exec(`ALTER TABLE "CollectionProductAnalytics" ADD CONSTRAINT reject_mock CHECK ("productTitle" <> 'simulate-db-error')`);
      await assert.rejects(refresh());
      assert.deepEqual(await products(), saved);
      await assert.rejects(read(), /No complete/);
      getTable = () => report([]);
      await refresh();
      assert.deepEqual((await read()).rows, []);
      assert.equal((await readRotationSalesSnapshot(shop, 30)).rows.length, 2);
    });

    await t.test("slow response cannot overwrite a newer refresh", async () => {
      let entered!: () => void;
      let resume!: () => void;
      const awaitingFetch = new Promise<void>((resolve) => { entered = resolve; });
      const blocked = new Promise<void>((resolve) => { resume = resolve; });
      getTable = async () => { entered(); await blocked; return report([]); };
      const slow = refresh();
      await Promise.race([awaitingFetch, slow.then(() => assert.fail("Expected a request"))]);
      try {
        getTable = () => report([product]);
        await refresh();
      } finally { resume(); }
      await assert.rejects(slow, /superseded/);
      assert.equal((await read()).rows.length, 1);
    });

    await t.test("a missing row or expired success blocks rotation", async () => {
      await prisma.collectionProductAnalytics.deleteMany({ where: current });
      await assert.rejects(read(), /Incomplete/);
      await refresh();
      await prisma.collectionAnalyticsSync.updateMany({
        where: { shop, source, lookbackDays: 14, id: { startsWith: "sales-v2-0-" } },
        data: { startedAt: new Date(Date.now() - 5 * 60 * 60_000) },
      });
      const latest = await prisma.collectionAnalyticsSync.findFirstOrThrow({
        where: { shop, source, lookbackDays: 14, id: { startsWith: "sales-v2-0-" }, status: "Completed" },
        orderBy: { completedAt: "desc" },
      });
      await prisma.collectionAnalyticsSync.update({
        where: { id: latest.id }, data: { startedAt: new Date(Date.now() - 271 * 60_000) },
      });
      await assert.rejects(read(), /Stale/);
    });
  } finally {
    await prisma.$disconnect();
  }
});
