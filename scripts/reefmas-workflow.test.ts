import assert from "node:assert/strict";
import { test } from "node:test";
import type { PrismaClient } from "../app/generated/prisma/client";
import { klaviyoMailableId } from "../lib/marketing/segment-snapshot";
import { inspectReefmasCards, readReefmasCard } from "../lib/reefmas/card-check";
import { allowReefmasShopping } from "../lib/reefmas/consent";
import { createReefmasCard, readReefmasAccess } from "../lib/reefmas/gift-card";
import { processReefmasRewards } from "../lib/reefmas/issuance";
import { requestReefmasNotification } from "../lib/reefmas/notification";
import { readReefmasOrder } from "../lib/reefmas/orders";
import { coralsShop, redemptionCode } from "../lib/reefmas/program";
import { readReefmasReport } from "../lib/reefmas/report";
import { syncReefmas } from "../lib/reefmas/sync";
import { launch, later, order, pageOf, withLedger } from "./reefmas-fixtures";

async function subscriber(db: PrismaClient) {
  const startedAt = launch.toISOString();
  await db.marketingResource.create({ data: {
    shop: coralsShop, kind: "SEGMENT", key: "mailable", name: "2025 Mailable Subscribers",
    data: {
      masterMarketing: { startedAt, engagementDays: 365 },
      klaviyoSegment: { id: klaviyoMailableId, batch: "aebb2ef0-b4ae-4edc-8ade-5c6bc1c12345", syncedAt: startedAt },
    },
  } });
  const profile = await db.marketingProfile.create({ data: {
    shop: coralsShop, email: "test@example.com", shopifyId: "42",
    properties: { masterMarketing: { startedAt, joinedAt: startedAt } },
    consents: { create: { channel: "EMAIL", status: "SUBSCRIBED", occurredAt: launch, source: "shopify" } },
  } });
  return { profileId_channel: { profileId: profile.id, channel: "EMAIL" } };
}

test("shopping requires matching Corals identity, both opt-ins, no suppression and active master membership", async () => {
  await withLedger(async db => {
    const paid = order(1);
    const address = paid.customer!.defaultEmailAddress!;
    const allowed = () => allowReefmasShopping(db, paid, later(7));
    address.marketingState = "SUBSCRIBED";
    assert.equal(await allowed(), false);
    const where = await subscriber(db);
    assert.equal(await allowed(), true);
    for (const state of [undefined, "NOT_SUBSCRIBED", "UNSUBSCRIBED", "PENDING"]) {
      address.marketingState = state;
      assert.equal(await allowed(), false);
    }
    address.marketingState = "SUBSCRIBED";
    for (const data of [{ suppressed: true }, { status: "UNSUBSCRIBED" }, { occurredAt: later(10) }]) {
      await db.marketingConsent.update({ where, data });
      assert.equal(await allowed(), false);
      await db.marketingConsent.update({ where, data: { status: "SUBSCRIBED", suppressed: false, occurredAt: launch } });
    }
    const profile = { id: where.profileId_channel.profileId };
    for (const data of [{ shopifyId: "777" }, { email: "other@example.com" }, { shop: "macroalgaefarms.myshopify.com" }]) {
      await db.marketingProfile.update({ where: profile, data });
      assert.equal(await allowed(), false);
      await db.marketingProfile.update({ where: profile, data: { shopifyId: "42", email: paid.email, shop: coralsShop } });
    }
    assert.equal(await allowed(), true);
    assert.equal(await allowReefmasShopping(db, paid, later(366 * 24 * 60)), false);
    await db.marketingProfile.update({ where: profile, data: { properties: {} } });
    assert.equal(await allowed(), false);
    await db.marketingResource.deleteMany();
    assert.equal(await allowed(), false);
  });
});

test("personalized codes preserve tier and random length even with missing or long names", () => {
  assert.match(redemptionCode("Jadén", 10000), /^JADEN100[A-Z0-9]{12}$/);
  assert.match(redemptionCode(" Anne-Marie ", 5000), /^ANNEM50[A-Z0-9]{12}$/);
  assert.match(redemptionCode(" 🎄 ", 5000), /^REEF50[A-Z0-9]{12}$/);
  assert.match(redemptionCode("A", 5000), /^A50[A-Z0-9]{12}$/);
  const codes = Array.from({ length: 200 }, () => redemptionCode("Jamie", 10000));
  assert.equal(new Set(codes).size, codes.length);
});

test("isolated Shopify transport from order through card and notification, with explicit forward-only activation", {
  timeout: 40_000,
}, async t => {
  let now = launch;
  const history: string[] = [];
  const earlier = order(1);
  const paid = order(2, "500", later(9));
  paid.updatedAt = paid.transactions[0].processedAt = later(9).toISOString();
  paid.customer!.firstName = null;
  let scopes = ["write_customers"];
  let selected = paid;
  let card: Record<string, unknown> | null = null;
  let created = 122;
  let generated = "";
  let notifyResult = true;
  let existing: Record<string, unknown>[] = [];
  let error = "";
  const issuedTemplates: string[] = [];
  const sentTemplates: string[] = [];
  let afterIssue = async () => {};
  let updateResult = "ok";
  // The real adapters run unchanged. Intercept all requests before setting flags.
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/oauth/access_token")) return Response.json({ access_token: "fixture", expires_in: 3600 });
    const { query, variables } = JSON.parse(String(init.body));
    const reply = (data: object) => Response.json({ data: { shop: { myshopifyDomain: coralsShop, currencyCode: "USD" }, ...data } });
    if (query.includes("currentAppInstallation")) {
      history.push("access");
      return reply({ shop: { myshopifyDomain: coralsShop, currencyCode: "USD" },
        currentAppInstallation: { accessScopes: scopes.map(handle => ({ handle })) } });
    }
    if (query.includes("giftCardCreate(")) {
      history.push("create");
      const { customerId, initialAmount, code, note, templateSuffix } = variables.input;
      issuedTemplates.push(templateSuffix);
      generated = code;
      if (variables.input.recipientAttributes || variables.input.sendNotificationAt) error = "unexpected automatic messaging";
      card = {
        id: "gid://shopify/GiftCard/" + (++created), note, customer: { id: customerId }, initialValue: initialAmount,
        balance: initialAmount, enabled: true, expiresOn: null, createdAt: now.toISOString(),
        lastCharacters: code.slice(-4), order: null, recipientAttributes: null, templateSuffix,
      };
      await afterIssue();
      return reply({ giftCardCreate: { giftCard: card, userErrors: [] } });
    }
    if (query.includes("giftCardUpdate(")) {
      history.push("remove-shopping");
      if (!card || variables.id !== card.id || JSON.stringify(variables.input) !== '{"templateSuffix":"reefmas-2026"}')
        error = "unexpected gift card edit";
      if (updateResult === "reject") return reply({ giftCardUpdate: { giftCard: null, userErrors: [{ field: [] }] } });
      card = { ...card, templateSuffix: variables.input.templateSuffix };
      if (updateResult === "lost") throw new Error("lost reply");
      return reply({ giftCardUpdate: { giftCard: card, userErrors: [] } });
    }
    if (query.includes("giftCardSendNotificationToCustomer(")) {
      history.push("notify");
      if (!card || variables.id !== card.id || JSON.stringify(variables).includes(generated)) error = "wrong notification";
      sentTemplates.push(String(card?.templateSuffix));
      if (!notifyResult) throw new Error("connection closed");
      return reply({ giftCardSendNotificationToCustomer: { giftCard: card, userErrors: [] } });
    }
    if (query.includes("giftCards(")) {
      history.push("inspect");
      return reply({ giftCards: { nodes: existing, pageInfo: { hasNextPage: false, endCursor: null } } });
    }
    if (query.includes("giftCard(")) {
      history.push("verify");
      return reply({ giftCard: card });
    }
    if (query.includes("order(")) {
      history.push("order");
      if (!query.includes("marketingState")) error = "missing Shopify opt-in check";
      return reply({ order: selected });
    }
    error = "unexpected operation";
    throw new Error(error);
  });
  process.env.SHOPIFY_SHOP_DOMAIN = coralsShop;
  process.env.SHOPIFY_CLIENT_ID = "fixture-app";
  process.env.SHOPIFY_CLIENT_SECRET = "fixture-secret";
  delete process.env.REEFMAS_ISSUANCE_ENABLED;
  delete process.env.REEFMAS_NOTIFICATIONS_ENABLED;
  const api = {
    clock: () => now, read: readReefmasOrder, access: readReefmasAccess,
    inspect: inspectReefmasCards, verify: readReefmasCard, create: createReefmasCard, notify: requestReefmasNotification,
  };
  await withLedger(async db => {
    const run = () => processReefmasRewards(db, api);
    const scan = async (mins: number, ...orders: typeof paid[]) => {
      now = later(mins);
      await syncReefmas(db, { now, page: pageOf(...orders) });
    };
    const report = () => readReefmasReport(db, now);
    await scan(0);
    await scan(7, earlier);
    assert.equal((await run()).enabled, false);
    process.env.REEFMAS_ISSUANCE_ENABLED = "true";
    assert.equal((await run()).enabled, false);
    assert.match((await report()).warning!, /both off/);
    assert.equal(history.length, 0);
    process.env.REEFMAS_NOTIFICATIONS_ENABLED = "true";
    assert.equal((await run()).enabled, false);
    assert.match((await report()).warning!, /gift card access/);
    scopes = ["write_customers", "write_gift_cards"];
    now = later(8);
    assert.equal((await run()).enabled, true);
    assert.equal((await report()).liveFrom, now.toISOString());
    assert.equal((await report()).rows[0].status, "review");
    await scan(12, earlier, paid);
    assert.equal((await run()).issued, 0);
    assert.deepEqual(history.filter(s => s !== "access"), []);
    await scan(14, paid);
    const result = await run();
    assert.equal(error, "");
    assert.deepEqual(result, { enabled: true, issued: 1, notifications: 1 });
    assert.deepEqual(history.filter(s => s !== "access"), ["inspect", "order", "create", "verify", "order", "notify"]);
    assert.match(generated, /^REEF50[A-Z0-9]{12}$/);
    const firstCard = card as Record<string, unknown> | null;
    assert.ok(firstCard);
    assert.equal(firstCard.note, "Reefmas 2026 | " + paid.id);
    assert.equal(firstCard.templateSuffix, "reefmas-2026");
    assert.ok((await report()).rows.every(row => !("label" in row)));
    assert.equal((await report()).rows[0].lastCharacters, generated.slice(-4));
    assert.equal((await report()).rows[0].notification, "accepted");
    assert.equal((await report()).rows[0].issuedCents, 5000);
    assert.ok(!JSON.stringify(await report()).includes(generated));
    assert.ok(!JSON.stringify(await db.reefmasReward.findMany()).includes(generated));
    await scan(18, earlier, paid);
    await run();
    assert.equal(history.filter(s => s === "create" || s === "notify").length, 2);

    // A manually granted reward for another order must be reviewed.
    selected = { ...paid, id: "gid://shopify/Order/3", name: "#3003" };
    existing = [{ ...firstCard, id: "gid://shopify/GiftCard/999", note: "Manual reward for #3003" }];
    await scan(19, selected);
    await run();
    assert.equal((await report()).rows.find(r => r.orderName === "#3003")?.status, "review");
    assert.equal(history.filter(s => s === "create").length, 1);
    // Another qualifying order for the same customer can receive its own
    // reward, even when Shopify returns the previously issued card.
    existing = [firstCard];
    notifyResult = false;
    card = null;
    selected = { ...paid, id: "gid://shopify/Order/4", name: "#4" };
    await scan(21, selected);
    await run();
    await run();
    assert.equal(history.filter(s => s === "create").length, 2);
    assert.equal(history.filter(s => s === "notify").length, 2);
    const failed = (await report()).rows.find(r => r.orderName === "#4")!;
    assert.equal(failed.issuance, "issued");
    assert.equal(failed.notification, "uncertain");
    assert.equal(failed.notifiedAt, null);
    assert.equal(error, "");

    // A changed recipient after creation blocks the notification and doesn't
    // duplicate the card, even when another scan returns the original order.
    selected = { ...paid, id: "gid://shopify/Order/6", name: "#6" };
    await scan(22, selected);
    let reads = 0;
    const changedOwner = { ...api, read: async () =>
      (++reads === 1 ? selected : { ...selected, email: "other@example.com" }) };
    const rejected = await processReefmasRewards(db, changedOwner);
    assert.equal(rejected.issued, 1);
    assert.equal(rejected.notifications, 0);
    await scan(23, selected);
    await run();
    const changed = (await report()).rows.find(row => row.orderName === "#6")!;
    assert.equal(changed.status, "review");
    assert.equal(changed.issuance, "issued");
    assert.equal(changed.notification, "pending");
    assert.equal(history.filter(s => s === "create").length, 3);
    assert.equal(history.filter(s => s === "notify").length, 2);

    // Re-enabling must never sweep up orders from a paused interval.
    process.env.REEFMAS_ISSUANCE_ENABLED = "false";
    await run();
    assert.equal((await report()).mode, "simulation");
    await scan(24, { ...paid, id: "gid://shopify/Order/5", name: "#5" });
    process.env.REEFMAS_ISSUANCE_ENABLED = "true";
    await run();
    assert.equal((await report()).liveFrom, later(24).toISOString());
    assert.equal(history.filter(s => s === "create").length, 3);
    now = later(45);
    assert.equal((await run()).enabled, false);

    // Test a new paid order at the higher tier and the optional New Arrivals link.
    const where = await subscriber(db);
    notifyResult = true;
    const nextOrder = async (id: number, mins: number) => {
      selected = order(id, "1000", later(mins));
      selected.updatedAt = selected.transactions[0].processedAt = later(mins).toISOString();
      selected.customer!.defaultEmailAddress!.marketingState = "SUBSCRIBED";
      await scan(mins + 5, selected);
      history.length = 0;
      return run();
    };
    assert.deepEqual(await nextOrder(7, 47), { enabled: true, issued: 1, notifications: 1 });
    assert.match(generated, /^JADEN100[A-Z0-9]{12}$/);
    assert.equal(sentTemplates.at(-1), "reefmas-2026-shop");
    assert.ok(!history.includes("remove-shopping"));

    // A local suppression after creation removes only the CTA and rechecks the owner and order.
    afterIssue = async () => { await db.marketingConsent.update({ where, data: { suppressed: true } }); };
    assert.equal((await nextOrder(8, 54)).notifications, 1);
    assert.equal(issuedTemplates.at(-1), "reefmas-2026-shop");
    assert.equal(sentTemplates.at(-1), "reefmas-2026");
    assert.deepEqual(history.filter(s => s !== "access"), [
      "inspect", "order", "create", "verify", "order", "remove-shopping", "verify", "order", "notify",
    ]);
    // New opt-in after a transaction-only card was issued cannot upgrade it.
    afterIssue = async () => { await db.marketingConsent.update({ where, data: { suppressed: false } }); };
    assert.equal((await nextOrder(9, 61)).notifications, 1);
    assert.equal(issuedTemplates.at(-1), "reefmas-2026");
    assert.equal(sentTemplates.at(-1), "reefmas-2026");
    assert.ok(!history.includes("remove-shopping"));

    // A Shopify unsubscribe and lost update response can resume safely without reissuing.
    afterIssue = async () => { selected.customer!.defaultEmailAddress!.marketingState = "UNSUBSCRIBED"; };
    updateResult = "lost";
    assert.deepEqual(await nextOrder(10, 68), { enabled: true, issued: 1, notifications: 0 });
    assert.equal((await report()).rows[0].notification, "pending");
    assert.ok(!history.includes("notify"));
    assert.deepEqual(await run(), { enabled: true, issued: 0, notifications: 1 });
    assert.equal(history.filter(s => s === "create").length, 1);
    assert.equal(history.filter(s => s === "remove-shopping").length, 1);
    assert.equal(sentTemplates.at(-1), "reefmas-2026");

    updateResult = "reject";
    assert.deepEqual(await nextOrder(11, 75), { enabled: true, issued: 1, notifications: 0 });
    assert.equal((await report()).rows[0].status, "review");
    await run();
    assert.equal(history.filter(s => s === "remove-shopping").length, 1);
    assert.ok(!history.includes("notify"));
    assert.equal(error, "");
  });
});
