import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../app/generated/prisma/client";
import { issueOnce } from "../lib/reefmas/issuance";
import { evaluateReefmasOrder } from "../lib/reefmas/eligibility";
import type { ReefmasOrder } from "../lib/reefmas/orders";
import { coralsShop, rewardLabel, rulesFor } from "../lib/reefmas/program";
import { readReefmasReport } from "../lib/reefmas/report";
import { syncReefmas } from "../lib/reefmas/sync";

const launch = new Date("2026-12-15T19:00:00.250Z");
const later = (minutes: number) => new Date(launch.getTime() + minutes * 60_000);
const money = (amount: string) => ({ shopMoney: { currencyCode: "USD", amount } });
function order(id: number, amount = "1000.00", created = later(1)): ReefmasOrder {
  return {
    id: "gid://shopify/Order/" + id, name: "#" + id, createdAt: created.toISOString(),
    updatedAt: later(1).toISOString(), cancelledAt: null, test: false, email: "test@example.com",
    currencyCode: "USD", presentmentCurrencyCode: "USD", displayFinancialStatus: "PAID", fullyPaid: true,
    customer: { id: "gid://shopify/Customer/42", firstName: "Jadén",
      defaultEmailAddress: { emailAddress: "test@example.com" } },
    currentTotalPriceSet: money(amount), netPaymentSet: money(amount), totalRefundedSet: money("0"),
    risk: { recommendation: "ACCEPT", assessments: [{ riskLevel: "LOW" }] },
    transactions: [{ kind: "CAPTURE", status: "SUCCESS", test: false,
      processedAt: later(1).toISOString(), amountSet: money(amount) }],
    lineItems: { pageInfo: { hasNextPage: false }, nodes: [{
      product: { id: "gid://shopify/Product/1" }, currentQuantity: 1, isGiftCard: false,
      priceAfterAllDiscountsBeforeTaxesSet: money(amount),
    }] },
  };
}
const pageOf = (...orders: ReefmasOrder[]) => async () => ({ orders, next: null });

test("reference uses the card value and extends only on repeated collisions", async () => {
  const row = evaluateReefmasOrder(order(1), rulesFor(launch), later(6));
  assert.equal(await rewardLabel(row, async () => true, () => 842), "JADEN100-842");
  assert.equal(await rewardLabel({ ...row, firstName: "", rewardCents: 5000 },
    async candidate => candidate !== "REEF50-007", () => 7), "REEF50-0007");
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
  const database = await PGlite.create();
  const socket = new PGLiteSocketServer({ db: database, host: "127.0.0.1", port: 0, maxConnections: 1 });
  let client: PrismaClient | undefined;
  try {
    await database.exec(await readFile("prisma/migrations/20261215120000_reefmas_rewards/migration.sql", "utf8"));
    await socket.start();
    const db = client = new PrismaClient({
      adapter: new PrismaPg({ connectionString: "postgresql://postgres:postgres@" + socket.getServerConn() + "/postgres", max: 1 }),
    });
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
    const label = partial.rows[0].label;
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
    assert.equal(report.rows.find(r => r.orderId === one.id)?.label, label);
    assert.notEqual(report.rows.find(r => r.orderId === two.id)?.label, label);
    assert.ok(report.rows.every(row => row.status === "eligible" && row.issuance === "none"));
    assert.doesNotMatch(JSON.stringify(report), /customerId|giftCardId|claimedAt/);
    assert.equal(report.rows.find(r => r.orderId === one.id)?.orderUrl, "https://admin.shopify.com/store/corals-anonymous/orders/1");

    let calls = 0;
    const confirm = async ({ customerId, amountCents }: { customerId: string; amountCents: number }) => {
      calls++;
      return { giftCardId: "gid://shopify/GiftCard/9", customerId, amountCents, currency: "USD" };
    };
    const cancelled = { ...one, cancelledAt: later(6).toISOString() };
    assert.equal(await issueOnce(db, one.id, confirm, { now: later(7), read: async () => cancelled }), "blocked");
    assert.equal(await issueOnce(db, one.id, confirm, { now: later(7), read: async () => order(1, "550") }), "blocked");
    assert.equal(calls, 0);
    const claim = () => issueOnce(db, one.id, confirm, { now: later(7), read: async () => one });
    assert.deepEqual((await Promise.all([claim(), claim()])).sort(), ["blocked", "issued"]);
    assert.equal(await claim(), "blocked");
    assert.equal(calls, 1);
    const unsure = () => issueOnce(db, two.id, async () => { calls++; throw new Error("timeout"); },
      { now: later(7), read: async () => two });
    assert.equal(await unsure(), "uncertain");
    assert.equal(await unsure(), "blocked");
    assert.equal(calls, 2);

    const refunded = { ...one, displayFinancialStatus: "REFUNDED", updatedAt: later(8).toISOString() };
    await syncReefmas(db, { now: later(8), page: pageOf(refunded, two, order(6, "550")) });
    const final = await snap(8);
    const issued = final.rows.find(r => r.orderId === one.id)!;
    assert.equal(issued.issuance, "issued");
    assert.equal(issued.issuedCents, 10000);
    assert.equal(issued.status, "review");
    assert.equal(issued.label, label);
    assert.equal(final.rows.find(r => r.orderId === two.id)?.issuance, "uncertain");
    assert.match(final.rows.find(r => r.orderName === "#6")!.label!, /^JADEN50-\d{3}$/);
    assert.doesNotMatch(JSON.stringify(final), /GiftCard\/9/);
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
  } finally {
    await client?.$disconnect();
    await socket.stop();
    await database.close();
  }
});
