import assert from "node:assert/strict";
import test from "node:test";
import { evaluateReefmasOrder } from "../lib/reefmas/eligibility";
import { readReefmasOrder, readReefmasOrders, type ReefmasOrder } from "../lib/reefmas/orders";
import type { ReefmasRules } from "../lib/reefmas/types";

const rules: ReefmasRules = {
  startsAt: "2026-12-10T08:00:00.000Z", endsAt: "2026-12-26T08:00:00.000Z",
  timing: "paid", cartTiersFrom: null,
};
const paidAt = "2026-12-15T11:00:00.000Z";
const now = new Date("2026-12-15T11:05:00.000Z");
const money = (amount: string, currencyCode = "USD") => ({ shopMoney: { amount, currencyCode } });
function line(amount: string, id = "100", cart = amount) {
  return {
    quantity: 1, currentQuantity: 1, isGiftCard: false, product: { id: "gid://shopify/Product/" + id },
    discountedTotalSet: money(cart),
    priceAfterAllDiscountsBeforeTaxesSet: money(amount),
  };
}
const sale = { kind: "SALE", status: "SUCCESS", test: false, processedAt: paidAt, amountSet: money("500") };
function fixture(amount = "500.00"): ReefmasOrder {
  return {
    id: "gid://shopify/Order/1", name: "#1", createdAt: rules.startsAt, updatedAt: paidAt,
    cancelledAt: null, test: false, email: " Buyer@Example.test ",
    currencyCode: "USD", presentmentCurrencyCode: "USD", displayFinancialStatus: "PAID", fullyPaid: true,
    customer: {
      id: "gid://shopify/Customer/42", firstName: " Taylor ",
      defaultEmailAddress: { emailAddress: "buyer@example.test" },
    },
    currentTotalPriceSet: money(amount), netPaymentSet: money(amount), totalRefundedSet: money("0"),
    risk: { recommendation: "ACCEPT", assessments: [{ riskLevel: "LOW" }] },
    transactions: [{ ...sale, amountSet: money(amount) }], lineItems: { pageInfo: { hasNextPage: false }, nodes: [line(amount)] },
  };
}
const check = (overrides: Partial<ReefmasOrder> = {}, asOf = now) =>
  evaluateReefmasOrder({ ...fixture(), ...overrides }, rules, asOf);
const cartCheck = (order: ReefmasOrder) =>
  evaluateReefmasOrder(order, { ...rules, cartTiersFrom: rules.startsAt }, now);

test("cart tiers survive checkout codes at both thresholds without stacking or backdating", () => {
  for (const [cart, net, reward] of [
    ["499.99", "449.99", 0], ["500", "450", 5000],
    ["999.99", "899.99", 5000], ["1000", "900", 10000],
  ] as const) {
    const order = fixture(net);
    order.lineItems.nodes = [line(net, "100", cart)];
    const row = cartCheck(order);
    assert.equal(row.subtotalCents, Math.round(Number(cart) * 100));
    assert.equal(row.rewardCents, reward);
    assert.equal(row.relevant, !!reward);
    assert.equal(row.status, reward ? "eligible" : "excluded");
    assert.equal(check(order).rewardCents, Number(net) < 500 ? 0 : 5000);
  }
});

test("use cart line totals once, excluding box, protection, gift cards and removed products", () => {
  const order = fixture("913.79");
  order.lineItems.nodes = [
    { ...line("800", "101", "890"), quantity: 2, currentQuantity: 2 },
    line("77.78", "102", "85.30"), line("4.49", "8216362287330", "4.99"),
    line("31.52", "9275587821794", "35.03"),
    { ...line("0", "103", "500"), currentQuantity: 0 },
  ];
  assert.equal(cartCheck(order).subtotalCents, 97530);
  assert.equal(cartCheck(order).rewardCents, 5000);
  assert.equal(cartCheck(order).status, "eligible");
  order.lineItems.nodes.push({ ...line("0", "104", "50"), isGiftCard: true });
  assert.equal(cartCheck(order).subtotalCents, 97530);
  order.lineItems.nodes[0].currentQuantity = 0;
  assert.equal(cartCheck(order).rewardCents, 0);
});

test("cart pricing never bypasses full payment or estimates changed or incomplete lines", () => {
  const order = fixture("450");
  const discounted = line("450", "100", "500");
  order.lineItems.nodes = [discounted];
  for (const override of [
    { quantity: 2 }, { discountedTotalSet: money("500", "EUR") }, { discountedTotalSet: money("499.999") },
    { discountedTotalSet: money("400") }, { product: null },
  ]) {
    const result = cartCheck({ ...order, lineItems: { ...order.lineItems, nodes: [{ ...discounted, ...override }] } });
    assert.equal(result.status, "review");
    assert.equal(result.relevant, true);
    assert.equal(result.rewardCents, 0);
  }
  for (const override of [
    { currentTotalPriceSet: money("500") }, { netPaymentSet: money("500") },
    { transactions: [sale] }, { totalRefundedSet: money("1") }, { fullyPaid: false },
    { risk: { recommendation: "INVESTIGATE", assessments: [] } },
  ]) assert.equal(cartCheck({ ...order, ...override }).status, "review");
  assert.equal(cartCheck({ ...order, cancelledAt: paidAt }).status, "excluded");
  assert.equal(cartCheck({ ...order, displayFinancialStatus: "REFUNDED" }).status, "excluded");
  const feesOnly = fixture("4.99");
  feesOnly.lineItems.nodes = [line("0", "100", "500"), line("4.99", "8216362287330")];
  assert.equal(cartCheck(feesOnly).status, "review");
});

test("one highest tier per order, exact cents and no accumulation", () => {
  for (const [amount, expected] of [
    ["0", 0], ["499.99", 0], ["500", 5000], ["999.990", 5000], ["1000.0", 10000], ["2500", 10000],
  ] as const) {
    const row = check(fixture(amount));
    assert.equal(row.rewardCents, expected);
    assert.equal(row.status, expected ? "eligible" : "excluded");
    assert.equal(row.relevant, expected > 0);
  }
  assert.equal(check().email, "buyer@example.test");
  assert.equal(check().firstName, "Taylor");
});

test("only current line totals after all allocated discounts, before shipping and tax", () => {
  const order = fixture("1130.00");
  order.lineItems.nodes = [
    { ...line("499.98"), currentQuantity: 3 }, line("0.01"),
    { ...line("500"), isGiftCard: true, product: null },
    ...["8132094165218", "8216362287330", "9275587821794"].map(id => line("20", id)),
    { ...line("550"), currentQuantity: 0, product: null },
  ];
  const fees = check(order);
  assert.equal(fees.relevant, true);
  assert.equal(fees.status, "excluded");
  assert.equal(fees.subtotalCents, 49999);
  order.lineItems.nodes.push(line("0.01"));
  assert.equal(check(order).rewardCents, 5000);
  order.lineItems.nodes[0].currentQuantity = 0;
  assert.equal(check(order).rewardCents, 0);
});

test("sale window uses order creation including first instant, excluding the end", () => {
  assert.equal(check().status, "eligible");
  assert.equal(check({ createdAt: "2026-12-10T07:59:59.999Z" }).status, "excluded");
  assert.equal(check({ createdAt: rules.endsAt }).status, "excluded");
  assert.equal(check({ updatedAt: "invalid" }).status, "review");
  assert.equal(check({ updatedAt: rules.endsAt }, new Date(rules.endsAt)).status, "eligible");
});

test("five minutes from last successful capture or sale, independent of edits and authorizations", () => {
  const transactions = [
    { ...sale, kind: "CAPTURE", amountSet: money("450") },
    { ...sale, amountSet: money("50"), processedAt: "2026-12-15T10:00:00.000Z" },
    { ...sale, kind: "AUTHORIZATION", processedAt: "2026-12-15T11:03:00.000Z" },
    { ...sale, status: "FAILURE", processedAt: "2026-12-15T11:04:00.000Z" },
  ];
  const before = check({ transactions }, new Date(now.getTime() - 1));
  assert.equal(before.status, "waiting");
  assert.equal(before.paidAt, paidAt);
  assert.equal(before.readyAt, now.toISOString());
  const onTime = check({ transactions, updatedAt: now.toISOString() });
  assert.equal(onTime.status, "eligible");
  for (const txs of [[], [{ ...sale, kind: "AUTHORIZATION" }], [{ ...sale, processedAt: null }]])
    assert.equal(check({ transactions: txs }).status, "review");
});

test("payment can slightly precede order creation, stale or future timestamps require review", () => {
  const createdAt = paidAt;
  const recorded = (processedAt: string) => check({ createdAt, transactions: [{ ...sale, processedAt }] });
  assert.equal(recorded("2026-12-15T10:50:00.000Z").status, "eligible");
  assert.equal(recorded("2026-12-15T10:49:59.999Z").status, "review");
  assert.equal(recorded("2026-12-15T11:06:00.000Z").status, "review");
  assert.equal(check({ createdAt, transactions: [
    { ...sale, amountSet: money("1"), processedAt: rules.startsAt },
    { ...sale, amountSet: money("499") },
  ] }).status, "review");
});

test("pending payments do not start the timer, inconsistent payments are reviewed", () => {
  for (const displayFinancialStatus of ["AUTHORIZED", "PENDING", "PARTIALLY_PAID"]) {
    const row = check({ displayFinancialStatus, fullyPaid: false, netPaymentSet: money("100") });
    assert.equal(row.status, "waiting");
    assert.equal(row.readyAt, null);
  }
  for (const override of [
    { fullyPaid: false }, { displayFinancialStatus: null }, { netPaymentSet: money("0") },
    { netPaymentSet: money("499.99") }, { currentTotalPriceSet: money("450") },
  ]) assert.equal(check(override).status, "review");
});

test("sale and capture payments must be positive, complete and match both paid and due", () => {
  for (const amount of ["499.99", "500.01", "0", "-1", ""]) {
    const row = check({ transactions: [{ ...sale, amountSet: money(amount) }] });
    assert.equal(row.status, "review");
    assert.equal(row.readyAt, null);
  }
  assert.equal(check({ transactions: [sale, { ...sale, amountSet: money("0") }] }).status, "review");
  assert.equal(check({ transactions: [{ ...sale, amountSet: money("500", "CAD") }] }).status, "review");
  const overpaid = money("501");
  assert.equal(check({ transactions: [{ ...sale, amountSet: overpaid }], netPaymentSet: overpaid }).status, "review");
});

test("do not award test, cancelled, void, expired or fully refunded orders", () => {
  for (const override of [
    { test: true }, { cancelledAt: paidAt }, { transactions: [{ ...sale, test: true }] },
    { currentTotalPriceSet: money("0") },
    ...["VOIDED", "EXPIRED", "REFUNDED"].map(displayFinancialStatus => ({ displayFinancialStatus })),
  ]) {
    const row = check(override);
    assert.equal(row.status, "excluded");
    assert.equal(row.rewardCents, 0);
  }
});

test("hold partial or pending refunds even after the current amount drops below threshold", () => {
  const changed = check({ ...fixture("490"), totalRefundedSet: money("10") });
  assert.equal(changed.relevant, true);
  assert.equal(changed.status, "review");
  assert.equal(check({ displayFinancialStatus: "PARTIALLY_REFUNDED" }).status, "review");
  assert.equal(check({ transactions: [sale, { ...sale, kind: "REFUND", status: "PENDING" }] }).status, "review");
});

test("hold missing identities, conflicting addresses and elevated risk, ignore small orders", () => {
  for (const override of [
    { customer: null }, { email: null }, { email: "invalid" }, { email: "different@example.test" },
    { customer: { id: "gid://shopify/Customer/42", firstName: null, defaultEmailAddress: null } },
    { risk: { recommendation: "INVESTIGATE", assessments: [] } },
    { risk: { recommendation: "NONE", assessments: [{ riskLevel: "HIGH" }] } },
  ]) {
    assert.equal(check(override).status, "review");
    assert.equal(check({ ...fixture("50"), ...override }).relevant, false);
  }
  assert.equal(check({ email: null }).email, "");
});

test("no estimates from incomplete lines, invalid money or unsupported currency", () => {
  const items = fixture().lineItems;
  for (const override of [
    { currencyCode: "EUR" }, { presentmentCurrencyCode: "CAD" }, { netPaymentSet: money("500", "CAD") },
    { lineItems: { ...items, pageInfo: { hasNextPage: true } } },
    ...[
      { ...line("500"), product: null }, { ...line("500"), currentQuantity: -1 }, line("500.003"),
      line("500e2"), line("21474836.48"), { ...line("500"), priceAfterAllDiscountsBeforeTaxesSet: money("500", "AUD") },
    ].map(item => ({ lineItems: { ...items, nodes: [item] } })),
  ]) assert.equal(check(override).status, "review");
});

test("read-only Shopify queries cover all updates, enforce cursors and re-read the exact order", async t => {
  const env = { SHOPIFY_SHOP_DOMAIN: "reefmas.example.test", SHOPIFY_CLIENT_ID: "fixture", SHOPIFY_CLIENT_SECRET: "fixture" };
  for (const [key, value] of Object.entries(env)) {
    const before = process.env[key];
    process.env[key] = value;
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
  }
  const order = fixture();
  const requests: { query: string; variables: Record<string, string | null> }[] = [];
  let data: unknown = { orders: { nodes: [order], pageInfo: { hasNextPage: true, endCursor: "next" } } };
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(new URL(url).hostname, env.SHOPIFY_SHOP_DOMAIN);
    if (url.includes("/oauth/")) return Response.json({ access_token: "fixture", expires_in: 3600 });
    requests.push(JSON.parse(String(init.body)));
    return Response.json({ data });
  });
  const start = { since: null, until: now.toISOString(), after: null };
  assert.deepEqual(await readReefmasOrders(rules, start), { orders: [order], next: "next" });
  const interval = "created_at:>='" + rules.startsAt + "' created_at:<'" + rules.endsAt + "' ";
  assert.equal(requests[0].variables.query, interval + "updated_at:<='" + start.until + "'");
  const update = { ...start, since: paidAt, after: "next" };
  await assert.rejects(readReefmasOrders(rules, update), /continue/);
  assert.equal(requests[1].variables.query, interval + "updated_at:>='" + paidAt + "' updated_at:<='" + start.until + "'");
  assert.equal(requests[1].variables.after, "next");
  data = { orders: { nodes: [], pageInfo: { hasNextPage: false, endCursor: "last" } } };
  assert.deepEqual(await readReefmasOrders(rules, update), { orders: [], next: null });
  data = {};
  await assert.rejects(readReefmasOrders(rules, start), /incomplete/);
  await assert.rejects(readReefmasOrder("1"), /Invalid/);
  data = { order };
  assert.deepEqual(await readReefmasOrder(order.id), order);
  await assert.rejects(readReefmasOrder("gid://shopify/Order/2"), /requested order/);
  data = { order: null };
  assert.equal(await readReefmasOrder(order.id), null);
  for (const { query } of requests) {
    assert.match(query, /^query ReefmasOrder/);
    assert.match(query, /quantity currentQuantity/);
    assert.match(query, /discountedTotalSet\(withCodeDiscounts: false\)/);
    assert.match(query, /priceAfterAllDiscountsBeforeTaxesSet/);
    assert.match(query, /transactions \{[^}]+amountSet/);
    assert.doesNotMatch(query, /mutation/);
  }
});
