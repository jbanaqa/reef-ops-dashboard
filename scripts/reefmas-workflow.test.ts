import assert from "node:assert/strict";
import { test } from "node:test";
import type { PrismaClient } from "../app/generated/prisma/client";
import { klaviyoMailableId } from "../lib/marketing/segment-snapshot";
import { inspectReefmasCards, readReefmasCard } from "../lib/reefmas/card-check";
import { allowReefmasShopping } from "../lib/reefmas/consent";
import { createReefmasCard, readReefmasAccess } from "../lib/reefmas/gift-card";
import { processReefmasRewards } from "../lib/reefmas/issuance";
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

test("Shopify sends one native email per Reefmas card, including across worker retries", {
  timeout: 40_000,
}, async t => {
  let now = launch;
  const history: string[] = [];
  const earlier = order(1);
  // Exercise both checkout-code boundaries through the real scan, re-read
  // and creation adapters with every Shopify request intercepted.
  const paid = order(2, "450", later(9));
  paid.lineItems.nodes[0].discountedTotalSet.shopMoney.amount = "500";
  paid.updatedAt = paid.transactions[0].processedAt = later(9).toISOString();
  paid.customer!.firstName = null;
  let scopes = ["write_customers"];
  let selected = paid;
  let card: Record<string, unknown> | null = null;
  let created = 122;
  let generated = "";
  let loseCreateReply = false;
  let mismatchedReadback = false;
  let existing: Record<string, unknown>[] = [];
  const unexpected: string[] = [];
  const automaticEmails: { customerId: string; amount: string; templateSuffix: string; note: string }[] = [];
  // The real adapters run unchanged. Intercept all requests before setting flags.
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/oauth/access_token")) return Response.json({ access_token: "fixture", expires_in: 3600 });
    const { query, variables } = JSON.parse(String(init.body));
    const reply = (data: object) => Response.json({ data: { shop: { myshopifyDomain: coralsShop, currencyCode: "USD" }, ...data } });
    // The worker catches provider errors. Also record the attempt so a swallowed
    // exception cannot hide a second email or a post-delivery template edit.
    if (/giftCardSendNotification|giftCardUpdate/.test(query)) {
      unexpected.push("extra gift card mutation");
      throw new Error("unexpected mutation");
    }
    if (query.includes("currentAppInstallation")) {
      history.push("access");
      return reply({ shop: { myshopifyDomain: coralsShop, currencyCode: "USD" },
        currentAppInstallation: { accessScopes: scopes.map(handle => ({ handle })) } });
    }
    if (query.includes("giftCardCreate(")) {
      history.push("create");
      const { customerId, initialAmount, code, note, templateSuffix } = variables.input;
      generated = code;
      if (variables.input.recipientAttributes || variables.input.sendNotificationAt) unexpected.push("additional recipient");
      card = {
        id: "gid://shopify/GiftCard/" + (++created), note, customer: { id: customerId }, initialValue: initialAmount,
        balance: initialAmount, enabled: true, expiresOn: null, createdAt: now.toISOString(),
        lastCharacters: code.slice(-4), order: null, recipientAttributes: null, templateSuffix,
      };
      // Assigning the card to the customer triggers Shopify's notification
      // even when there is no separate recipient or scheduled send time.
      automaticEmails.push({ customerId, amount: initialAmount.amount, templateSuffix, note });
      if (loseCreateReply) throw new Error("lost create response");
      return reply({ giftCardCreate: { giftCard: card, userErrors: [] } });
    }
    if (query.includes("giftCards(")) {
      history.push("inspect");
      return reply({ giftCards: { nodes: existing, pageInfo: { hasNextPage: false, endCursor: null } } });
    }
    if (query.includes("giftCard(")) {
      history.push("verify");
      if (!card || variables.id !== card.id) unexpected.push("wrong card verification");
      return reply({ giftCard: mismatchedReadback ? { ...card, customer: null } : card });
    }
    if (query.includes("order(")) {
      history.push("order");
      if (!query.includes("marketingState")) unexpected.push("missing Shopify opt-in check");
      return reply({ order: selected });
    }
    unexpected.push("unexpected operation");
    throw new Error("unexpected operation");
  });
  process.env.SHOPIFY_SHOP_DOMAIN = coralsShop;
  process.env.SHOPIFY_CLIENT_ID = "fixture-app";
  process.env.SHOPIFY_CLIENT_SECRET = "fixture-secret";
  delete process.env.REEFMAS_ISSUANCE_ENABLED;
  delete process.env.REEFMAS_NOTIFICATIONS_ENABLED;
  const api = {
    clock: () => now, read: readReefmasOrder, access: readReefmasAccess,
    inspect: inspectReefmasCards, verify: readReefmasCard, create: createReefmasCard,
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
    const issuedOnce = { enabled: true, issued: 1, notifications: 0 };
    const noAction = { enabled: true, issued: 0, notifications: 0 };
    const issuanceSteps = ["inspect", "order", "order", "create", "verify"];
    const steps = () => history.filter(s => s !== "access");
    const emailsFor = (id: string) => automaticEmails.filter(message => message.note === "Reefmas 2026 | " + id);
    await scan(14, paid);
    assert.deepEqual(await run(), issuedOnce);
    assert.deepEqual(steps(), issuanceSteps);
    assert.match(generated, /^REEF50[A-Z0-9]{12}$/);
    const firstCard = card as Record<string, unknown> | null;
    assert.ok(firstCard);
    assert.equal(firstCard.note, "Reefmas 2026 | " + paid.id);
    assert.deepEqual(automaticEmails, [{
      customerId: paid.customer!.id, amount: "50.00", templateSuffix: "reefmas-2026", note: firstCard.note,
    }]);
    const report50 = await report();
    assert.ok(report50.rows.every(row => !("label" in row)));
    assert.equal(report50.rows[0].lastCharacters, generated.slice(-4));
    assert.equal(report50.rows[0].notification, "shopify");
    assert.equal(report50.rows[0].notifiedAt, null);
    assert.equal(report50.rows[0].issuedCents, 5000);
    assert.equal(report50.rows[0].subtotalCents, 50000);
    assert.ok(!JSON.stringify(report50).includes(generated));
    assert.ok(!JSON.stringify(await db.reefmasReward.findMany()).includes(generated));
    await scan(18, earlier, paid);
    assert.deepEqual(await run(), noAction);
    assert.equal(automaticEmails.length, 1);

    // A manually granted reward for another order must be reviewed.
    selected = { ...paid, id: "gid://shopify/Order/3", name: "#3003" };
    existing = [{ ...firstCard, id: "gid://shopify/GiftCard/999", note: "Manual reward for #3003" }];
    await scan(19, selected);
    assert.deepEqual(await run(), noAction);
    assert.equal((await report()).rows.find(r => r.orderName === "#3003")?.status, "review");
    assert.equal(automaticEmails.length, 1);

    // A different order can qualify. If Shopify creates the card and sends its
    // email but the response is lost, a rescan cannot create or send again.
    existing = [firstCard];
    loseCreateReply = true;
    selected = { ...paid, id: "gid://shopify/Order/4", name: "#4" };
    await scan(20, selected);
    assert.deepEqual(await run(), noAction);
    loseCreateReply = false;
    await scan(21, selected);
    assert.deepEqual(await run(), noAction);
    assert.equal(emailsFor(selected.id).length, 1);
    const failed = (await report()).rows.find(r => r.orderName === "#4")!;
    assert.equal(failed.issuance, "uncertain");
    assert.equal(failed.notification, "uncertain");
    assert.equal(failed.notifiedAt, null);

    // A different customer on the final read must block the creation itself,
    // even when another scan later returns the original order.
    selected = { ...paid, id: "gid://shopify/Order/6", name: "#6" };
    await scan(22, selected);
    let reads = 0;
    const changedOwner = { ...api, read: async () =>
      (++reads === 1 ? selected : { ...selected, customer: { ...selected.customer!, id: "gid://shopify/Customer/99" } }) };
    assert.deepEqual(await processReefmasRewards(db, changedOwner), noAction);
    assert.equal(reads, 2);
    await scan(23, selected);
    assert.deepEqual(await run(), noAction);
    const changed = (await report()).rows.find(row => row.orderName === "#6")!;
    assert.equal(changed.status, "review");
    assert.equal(changed.issuance, "none");
    assert.equal(changed.notification, "none");
    assert.equal(automaticEmails.length, 2);

    // Re-enabling must never sweep up orders from a paused interval.
    process.env.REEFMAS_ISSUANCE_ENABLED = "false";
    await run();
    assert.equal((await report()).mode, "simulation");
    await scan(24, { ...paid, id: "gid://shopify/Order/5", name: "#5" });
    process.env.REEFMAS_ISSUANCE_ENABLED = "true";
    assert.deepEqual(await run(), noAction);
    assert.equal((await report()).liveFrom, later(24).toISOString());
    assert.equal(automaticEmails.length, 2);
    now = later(45);
    assert.equal((await run()).enabled, false);

    const where = await subscriber(db);
    const nextOrder = async (id: number, mins: number, beforeFinalRead?: () => Promise<void>) => {
      selected = order(id, "900", later(mins));
      selected.lineItems.nodes[0].discountedTotalSet.shopMoney.amount = "1000";
      selected.updatedAt = selected.transactions[0].processedAt = later(mins).toISOString();
      selected.customer!.defaultEmailAddress!.marketingState = "SUBSCRIBED";
      await scan(mins + 5, selected);
      history.length = 0;
      let reads = 0;
      const result = await processReefmasRewards(db, { ...api, read: async orderId => {
        if (++reads === 2) await beforeFinalRead?.();
        return readReefmasOrder(orderId);
      } });
      assert.deepEqual(result, issuedOnce);
      assert.deepEqual(steps(), issuanceSteps);
      assert.deepEqual(await run(), noAction);
      const emails = emailsFor(selected.id);
      assert.equal(emails.length, 1);
      assert.equal(emails[0].amount, "100.00");
      assert.equal(emails[0].customerId, selected.customer!.id);
      return emails[0].templateSuffix;
    };
    assert.equal(await nextOrder(7, 47), "reefmas-2026-shop");
    assert.match(generated, /^JADEN100[A-Z0-9]{12}$/);
    const report100 = (await report()).rows[0];
    assert.equal(report100.issuedCents, 10000);
    assert.equal(report100.subtotalCents, 100000);
    assert.equal(report100.notification, "shopify");
    assert.equal(report100.notifiedAt, null);

    // Permission must be present both times. Downgrade before issuing, never
    // upgrade on a late opt-in and never attempt a second email to correct it.
    assert.equal(await nextOrder(8, 54, async () => {
      await db.marketingConsent.update({ where, data: { suppressed: true } });
    }), "reefmas-2026");
    assert.equal(await nextOrder(9, 61, async () => {
      await db.marketingConsent.update({ where, data: { suppressed: false } });
    }), "reefmas-2026");
    assert.equal(await nextOrder(10, 68, async () => {
      selected.customer!.defaultEmailAddress!.marketingState = "UNSUBSCRIBED";
    }), "reefmas-2026");

    // A mismatched readback needs review. The customer may already have the
    // card, so neither verification nor another worker pass triggers a resend.
    mismatchedReadback = true;
    await nextOrder(11, 75);
    mismatchedReadback = false;
    await scan(81, selected);
    assert.deepEqual(await run(), noAction);
    const held = (await report()).rows[0];
    assert.equal(held.status, "review");
    assert.equal(held.issuance, "issued");
    assert.equal(held.notification, "shopify");
    assert.equal(emailsFor(selected.id).length, 1);

    // Older releases could leave a separately requested email in progress.
    // Neither a pending nor a recently claimed send is safe to resume.
    for (const notification of ["pending", "sending"]) {
      await db.reefmasReward.update({
        where: { shop_orderId: { shop: coralsShop, orderId: report100.orderId } },
        data: { notification, notifyClaimedAt: notification === "sending" ? now : null },
      });
      history.length = 0;
      assert.deepEqual(await run(), noAction);
      assert.deepEqual(steps(), []);
      const legacy = (await report()).rows.find(row => row.orderId === report100.orderId)!;
      assert.equal(legacy.status, "review");
      assert.equal(legacy.notification, "uncertain");
      assert.equal(legacy.issuance, "issued");
    }
    assert.equal(automaticEmails.length, 7);
    assert.deepEqual(unexpected, []);
  });
});
