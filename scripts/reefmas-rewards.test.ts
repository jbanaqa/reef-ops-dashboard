import assert from "node:assert/strict";
import { test } from "node:test";
import { launch, later, order, pageOf, withLedger } from "./reefmas-fixtures";
import { processReefmasRewards } from "../lib/reefmas/issuance";
import { coralsShop, endsAt } from "../lib/reefmas/program";
import { readReefmasReport } from "../lib/reefmas/report";
import { syncReefmas } from "../lib/reefmas/sync";

test("switch cart pricing once, without repricing an earlier order on retries or full scans", async () => {
  process.env.SHOPIFY_SHOP_DOMAIN = coralsShop;
  await withLedger(async db => {
    const where = { shop: coralsShop };
    await db.reefmasSync.create({ data: {
      ...where, startsAt: launch, liveFrom: launch, ruleKey: JSON.stringify({ version: 1, endsAt }), lastSyncAt: later(1),
    } });
    const before = await readReefmasReport(db, later(1));
    assert.equal(before.mode, "live");
    assert.equal(before.rules.cartTiersFrom, null);
    const old = order(1, "900");
    old.lineItems.nodes[0].discountedTotalSet.shopMoney.amount = "1000";
    const oldLow = order(2, "450");
    oldLow.lineItems.nodes[0].discountedTotalSet.shopMoney.amount = "500";
    const cutoff = later(2);
    const current = order(3, "900", cutoff);
    current.lineItems.nodes[0].discountedTotalSet.shopMoney.amount = "1000";
    // Even a late payment on an earlier order still uses the original rule.
    for (const item of [old, oldLow, current]) {
      item.updatedAt = item.transactions[0].processedAt = later(4).toISOString();
    }
    await assert.rejects(syncReefmas(db, { now: cutoff, page: async () => { throw new Error("interrupted"); } }));
    const page = pageOf(old, oldLow, current);
    const scan = async (now: Date) => {
      await syncReefmas(db, { now, page });
      const report = await readReefmasReport(db, now);
      assert.equal(report.rules.cartTiersFrom, cutoff.toISOString());
      assert.equal(report.rules.startsAt, launch.toISOString());
      assert.equal(report.liveFrom, launch.toISOString());
      assert.deepEqual(report.rows.map(r => [r.orderId, r.subtotalCents, r.rewardCents, r.status]), [
        [current.id, 100000, 10000, "eligible"], [old.id, 90000, 5000, "eligible"],
      ]);
    };
    await scan(later(10));
    await db.reefmasReward.update({
      where: { shop_orderId: { ...where, orderId: old.id } },
      data: { issuance: "issued", issuedCents: 5000, notification: "shopify", issuedAt: later(10) },
    });
    old.updatedAt = later(15).toISOString();
    await scan(later(1500));
    const earlier = await db.reefmasReward.findUniqueOrThrow({ where: { shop_orderId: { ...where, orderId: old.id } } });
    assert.equal(earlier.issuance, "issued");
    assert.equal(earlier.issuedCents, 5000);
  });
});

test("the order ID survives a tier change and legacy simulation labels stay private", async () => {
  process.env.SHOPIFY_SHOP_DOMAIN = coralsShop;
  await withLedger(async db => {
    const first = order(1);
    await syncReefmas(db, { now: launch, page: pageOf() });
    await syncReefmas(db, { now: later(6), page: pageOf(first) });
    // Reproduce a row from the original simulator in the disposable database.
    await db.$executeRaw`UPDATE "ReefmasReward" SET "label" = 'JADEN100-842' WHERE "orderId" = ${first.id}`;
    const edited = { ...order(1, "550"), updatedAt: later(7).toISOString() };
    const second = order(2, "550");
    await syncReefmas(db, { now: later(8), page: pageOf(edited, second) });
    const { rows } = await readReefmasReport(db, later(8));
    assert.deepEqual(rows.map(r => r.orderId).sort(), [first.id, second.id]);
    assert.ok(rows.every(r => r.rewardCents === 5000 && r.lastCharacters === null));
    assert.doesNotMatch(JSON.stringify(rows), /"label"|JADEN100-842/);
    const stored = await db.$queryRaw<{ label: string | null }[]>`SELECT "label" FROM "ReefmasReward" ORDER BY "orderId"`;
    assert.deepEqual(stored, [{ label: "JADEN100-842" }, { label: null }]);
  });
});

test("authenticated Corals-only report rejects unscoped and cross-store requests before any query", async () => {
  process.env.DATABASE_URL = "postgresql://verify:verify@127.0.0.1:1/verify";
  process.env.DASHBOARD_AUTH_DISABLED = "false";
  process.env.DASHBOARD_USERNAME = "demo";
  process.env.DASHBOARD_PASSWORD = "fixture";
  process.env.SHOPIFY_SHOP_DOMAIN = coralsShop;
  const route = await import("../app/api/marketing/reefmas-rewards/route");
  assert.equal("POST" in route, false);
  const get = (query: string, auth = true) => route.GET(new Request("https://local.test/" + query, {
    headers: auth ? { authorization: "Basic " + Buffer.from("demo:fixture").toString("base64") } : {},
  }));
  assert.equal((await get("?brand=corals-anonymous", false)).status, 401);
  for (const query of ["", "?brand=macroalgae-farms", "?brand=corals-anonymous&brand=corals-anonymous"]) {
    assert.equal((await get(query)).status, 404);
  }
  process.env.SHOPIFY_SHOP_DOMAIN = "macroalgaefarms.myshopify.com";
  const result = await get("?brand=corals-anonymous");
  assert.equal(result.status, 404);
  assert.match(result.headers.get("cache-control")!, /no-store/);
});

test("forward-only worker, simulated claims and reversals in an isolated Postgres instance", { timeout: 40_000 }, async () => {
  await withLedger(async db => {
    process.env.SHOPIFY_SHOP_DOMAIN = "macroalgaefarms.myshopify.com";
    assert.equal(await syncReefmas(db, { now: launch, page: pageOf(order(1)) }), undefined);
    assert.equal(await db.reefmasSync.count(), 0);
    process.env.SHOPIFY_SHOP_DOMAIN = coralsShop;
    assert.equal((await readReefmasReport(db, launch)).pendingSync, true);
    await syncReefmas(db, { now: launch, page: pageOf() });
    const before = order(3, "1250", new Date(launch.getTime() - 1));
    const after = order(4, "1250", new Date("2026-12-26T08:00:00Z"));
    const one = order(1), two = order(2);
    const snap = (mins: number) => readReefmasReport(db, later(mins));
    await syncReefmas(db, { now: later(2), maxPages: 1, page: async (rules, scan) => {
      assert.equal(rules.startsAt, launch.toISOString());
      assert.equal(scan.after, null);
      return { orders: [one, before, after, order(5, "490.00")], next: "second" };
    } });
    const partial = await snap(2);
    assert.ok(partial.pendingSync);
    assert.equal(partial.rows.length, 1);
    assert.equal(partial.rows[0].status, "waiting");
    assert.equal(partial.rows[0].readyAt, later(6).toISOString());
    assert.equal(partial.rows[0].orderId, one.id);
    await assert.rejects(syncReefmas(db, { now: later(3), page: async () => {
      throw new Error("secret-must-never-appear");
    } }), /incomplete/);
    assert.doesNotMatch(JSON.stringify(await snap(3)), /secret-must-never-appear/);
    await syncReefmas(db, { now: later(4), page: async (_rules, scan) => {
      assert.equal(scan.after, "second");
      assert.equal(scan.until, later(2).toISOString());
      return { orders: [one, two], next: null };
    } });
    assert.equal((await snap(4)).pendingSync, false);
    await syncReefmas(db, { now: later(6), page: pageOf(), order: async id => id === one.id ? one : two });
    const report = await snap(6);
    assert.equal(report.mode, "simulation");
    assert.equal(report.rules.startsAt, launch.toISOString());
    assert.equal(report.rows.length, 2);
    assert.deepEqual(report.rows.map(r => r.orderId).sort(), [one.id, two.id]);
    assert.ok(report.rows.every(row => row.status === "eligible" && row.issuance === "none"));
    assert.doesNotMatch(JSON.stringify(report), /customerId|giftCardId|claimedAt|"label"/);
    assert.equal(report.rows.find(r => r.orderId === one.id)?.orderUrl, "https://admin.shopify.com/store/corals-anonymous/orders/1");

    // Use an explicitly activated fake provider with no network operations.
    process.env.REEFMAS_ISSUANCE_ENABLED = "true";
    process.env.REEFMAS_NOTIFICATIONS_ENABLED = "true";
    await db.reefmasSync.update({ where: { shop: coralsShop }, data: { liveFrom: launch } });
    const automaticEmails: string[] = [];
    let source = { ...one, cancelledAt: later(6).toISOString() } as typeof one;
    let includeTwo = false;
    const api = {
      clock: () => later(7),
      read: async (id: string) => id === one.id ? source : includeTwo ? two : null,
      access: async () => ({ shop: coralsShop, currency: "USD", canIssue: true, canRead: true }),
      inspect: async () => "clear" as const,
      create: async ({ customerId, amountCents, orderId, code }: {
        customerId: string; amountCents: number; orderId: string; code: string;
      }) => {
        // Shopify can send before we receive the create response, even on a timeout.
        automaticEmails.push(orderId);
        if (orderId === two.id) throw new Error("timeout");
        return { giftCardId: "gid://shopify/GiftCard/9", customerId, amountCents,
          currency: "USD", lastCharacters: code.slice(-4) };
      },
      verify: async () => "reefmas-2026" as const,
    };
    const run = () => processReefmasRewards(db, api);
    await run();
    source = order(1, "550");
    await run();
    assert.deepEqual(automaticEmails, []);
    source = one;
    const concurrent = await Promise.all([run(), run()]);
    assert.equal(concurrent.reduce((sum, result) => sum + result.issued, 0), 1);
    assert.ok(concurrent.every(result => result.notifications === 0));
    assert.deepEqual(await run(), { enabled: true, issued: 0, notifications: 0 });
    assert.deepEqual(automaticEmails, [one.id]);
    includeTwo = true;
    await run();
    await run();
    assert.deepEqual(automaticEmails, [one.id, two.id]);

    const refunded = { ...one, displayFinancialStatus: "REFUNDED", updatedAt: later(8).toISOString() };
    await syncReefmas(db, { now: later(8), page: pageOf(refunded, two, order(6, "550")) });
    const final = await snap(8);
    const issued = final.rows.find(r => r.orderId === one.id)!;
    assert.equal(issued.issuance, "issued");
    assert.equal(issued.notification, "shopify");
    assert.equal(issued.notifiedAt, null);
    assert.equal(issued.issuedCents, 10000);
    assert.equal(issued.status, "review");
    assert.match(issued.lastCharacters!, /^[A-Z0-9]{4}$/);
    assert.equal(final.rows.find(r => r.orderId === two.id)?.issuance, "uncertain");
    assert.equal(final.rows.find(r => r.orderName === "#6")?.rewardCents, 5000);
    assert.doesNotMatch(JSON.stringify(final), /GiftCard\/9|"label"/);
    await syncReefmas(db, { now: later(12), page: pageOf(one, before, order(6, "490")) });
    const replay = await snap(12);
    assert.equal(replay.rows.find(r => r.orderId === one.id)?.status, "review");
    assert.equal(replay.rows.find(r => r.orderName === "#6")?.status, "excluded");
    assert.equal(replay.rows.length, 3);

    const waiting = order(7);
    waiting.transactions[0].processedAt = later(13).toISOString();
    await syncReefmas(db, { now: later(14), page: pageOf(waiting) });
    await syncReefmas(db, { now: later(20), page: pageOf(order(8)), order: async () => { throw new Error("timeout"); } });
    const recovered = await snap(20);
    assert.equal(recovered.lastSyncAt, later(20).toISOString());
    assert.equal(recovered.rows.find(r => r.orderName === "#8")?.status, "eligible");
    assert.equal(recovered.rows.find(r => r.orderName === "#7")?.status, "waiting");
    await syncReefmas(db, { now: later(25), page: pageOf(), order: async () => null });
    assert.equal((await snap(25)).rows.find(r => r.orderName === "#7")?.status, "review");
    await syncReefmas(db, { now: later(1500), page: pageOf() });
    assert.equal((await snap(1500)).rows.find(r => r.orderName === "#8")?.status, "review");
    await syncReefmas(db, { now: later(1505), page: pageOf(), order: async () => order(8) });
    assert.equal((await snap(1505)).rows.find(r => r.orderName === "#8")?.status, "eligible");
  });
});
