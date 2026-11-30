import assert from "node:assert/strict";
import test from "node:test";
import {
  REEF_OPS_POST_PURCHASE_APP_ID, summarizeOfferRevenue, summarizeOfferRevenueByDay, combineOfferRevenueDays,
  type OfferRevenueDay, type RevenueAgreement, type RevenueOrder, type RevenueSale,
} from "../lib/offer-revenue/attribution";

function sale(id: string, changes: Partial<RevenueSale> = {}): RevenueSale {
  return {
    id, action: "ORDER", lineType: "PRODUCT", quantity: 1,
    amount: "22.00", tax: "2.00", currencyCode: "USD",
    lineItem: { id: `line-${id}`, currentQuantity: 1, variantId: "variant-1", attributes: [] },
    ...changes,
  };
}
function marked(id: string, changes: Partial<RevenueSale> = {}) {
  const value = sale(id, changes);
  return { ...value, lineItem: { ...value.lineItem!, attributes: [{ key: "_reef_ops_offer", value: "checkout-upsell" }] } };
}
function agreement(sales: RevenueSale[], changes: Partial<RevenueAgreement> = {}): RevenueAgreement {
  return { id: "agreement-1", happenedAt: "2026-11-30T01:00:00Z", kind: "OrderAgreement", sales, ...changes };
}
function post(sales: RevenueSale[], changes: Partial<RevenueAgreement> = {}) {
  return agreement(sales, { id: "edit-1", kind: "OrderEditAgreement", appId: REEF_OPS_POST_PURCHASE_APP_ID, ...changes });
}
function order(agreements: RevenueAgreement[], changes: Partial<RevenueOrder> = {}): RevenueOrder {
  return {
    id: "order-1", createdAt: "2026-11-30T00:59:00Z", currencyCode: "USD",
    test: false, cancelledAt: null, fullyPaid: true, displayFinancialStatus: "PAID", agreements, ...changes,
  };
}
const row = (surface: "checkout" | "post-purchase", orders: number, items: number, amount?: number) => ({
  surface, orders, items, revenue: amount === undefined ? [] : [{ currency: "USD", amount }],
});

test("attribution counts distinct paid orders and original marked quantities, excluding taxes and shipping", () => {
  const first = order([agreement([
    marked("a", { quantity: 2, amount: "27.02", tax: "2.02", lineItem: { id: "line-a", currentQuantity: 2, attributes: [] } }),
    marked("b", { amount: "5.40", tax: "0.40" }),
    sale("unmarked", { amount: "999.00", tax: "0.00" }),
    sale("shipping", { lineType: "SHIPPING", amount: "49.00", tax: "0.00" }),
    sale("gift", { lineType: "GIFT_CARD", amount: "100.00", tax: "0.00" }),
  ])]);
  assert.deepEqual(summarizeOfferRevenue([first, first]), [row("checkout", 1, 3, 30), row("post-purchase", 0, 0)]);
});

test("post-purchase revenue requires the exact app ID and an edit agreement, independently of app title", () => {
  const sample = order([
    post([sale("real")], { appTitle: "Renamed application" }),
    post([sale("rebuy")], { id: "edit-rebuy", appId: "gid://shopify/App/1608309", appTitle: "Reef Ops Checkout Protection" }),
    post([sale("null-app")], { id: "edit-null", appId: null, appTitle: "Reef Ops Checkout Protection" }),
    post([sale("web")], { id: "edit-web", appId: "gid://shopify/App/1830279" }),
    agreement([sale("channel")], { appId: REEF_OPS_POST_PURCHASE_APP_ID }),
  ]);
  assert.deepEqual(summarizeOfferRevenue([sample]), [row("checkout", 0, 0), row("post-purchase", 1, 1, 20)]);
});

test("checkout markers must match exactly on original purchase agreements", () => {
  const sample = order([agreement([
    sale("wrong-value", { lineItem: { id: "one", currentQuantity: 1, attributes: [{ key: "_reef_ops_offer", value: "post-purchase" }] } }),
    sale("wrong-key", { lineItem: { id: "two", currentQuantity: 1, attributes: [{ key: "reef_ops_offer", value: "checkout-upsell" }] } }),
  ]), post([marked("edited-marker")], { appId: "gid://shopify/App/1830279" })]);
  assert.deepEqual(summarizeOfferRevenue([sample]), [row("checkout", 0, 0), row("post-purchase", 0, 0)]);
});

test("paid status alone cannot count an outstanding, authorized, test or cancelled order", () => {
  const changes: Partial<RevenueOrder>[] = [
    { test: true }, { cancelledAt: "2026-11-30T02:00:00Z" }, { fullyPaid: false },
    ...["PENDING", "AUTHORIZED", "PARTIALLY_PAID", "REFUNDED", "VOIDED", null].map(displayFinancialStatus => ({ displayFinancialStatus })),
  ];
  assert.deepEqual(summarizeOfferRevenue(changes.map((change, index) => order([post([sale("a")])], { id: `order-${index}`, ...change }))),
    [row("checkout", 0, 0), row("post-purchase", 0, 0)]);
});

test("exact line refunds remove signed tax once and retain only the remaining units", () => {
  const purchased = sale("added", { quantity: 3, amount: "32.40", tax: "2.40", lineItem: { id: "added-line", currentQuantity: 2, attributes: [] } });
  const refund = sale("refund", { action: "RETURN", quantity: -1, amount: "-10.80", tax: "-0.80", lineItem: purchased.lineItem });
  const sample = order([
    post([purchased]),
    agreement([refund], { id: "refund-1", kind: "RefundAgreement", appId: "gid://shopify/App/1830279" }),
    agreement([sale("other-refund", { action: "RETURN", quantity: -1, amount: "-90", tax: "0" })], { id: "other-refund", kind: "RefundAgreement" }),
  ], { displayFinancialStatus: "PARTIALLY_REFUNDED" });
  assert.deepEqual(summarizeOfferRevenue([sample]), [row("checkout", 0, 0), row("post-purchase", 1, 2, 20)]);
});

test("fully removed lines and refunds of other products cannot create retained offer sales", () => {
  const sample = order([
    post([sale("removed", { lineItem: { id: "removed-line", currentQuantity: 0, attributes: [] } })]),
    agreement([marked("original", { lineItem: { id: "original-line", currentQuantity: 0, attributes: [] } })]),
    agreement([sale("unlinked", { action: "RETURN", lineType: "ADJUSTMENT", quantity: null, amount: "-20", tax: "0" })], { kind: "RefundAgreement" }),
  ], { displayFinancialStatus: "PARTIALLY_REFUNDED" });
  assert.deepEqual(summarizeOfferRevenue([sample]), [row("checkout", 0, 0), row("post-purchase", 0, 0)]);
});

test("post-purchase and checkout may each count one distinct order with separate attributable lines", () => {
  const sample = order([agreement([marked("checkout")]), post([sale("post"), sale("another-post")])]);
  assert.deepEqual(summarizeOfferRevenue([sample]), [row("checkout", 1, 1, 20), row("post-purchase", 1, 2, 40)]);
});

test("mixed-origin purchases on a shared line never double count pre and post checkout", () => {
  const shared = { id: "shared", currentQuantity: 2, attributes: [{ key: "_reef_ops_offer", value: "checkout-upsell" }] };
  const sample = order([
    agreement([sale("original", { lineItem: shared })]),
    post([sale("additional", { lineItem: shared })]),
  ]);
  assert.deepEqual(summarizeOfferRevenue([sample]), [row("checkout", 0, 0), row("post-purchase", 0, 0)]);
});

test("later unrelated positive edits cannot inflate an attributed line", () => {
  const line = { id: "shared-post", currentQuantity: 2, attributes: [] };
  const sample = order([
    post([sale("post", { lineItem: line })]),
    post([sale("manual", { lineItem: line })], { id: "manual-edit", appId: "gid://shopify/App/1830279" }),
  ]);
  assert.deepEqual(summarizeOfferRevenue([sample]), [row("checkout", 0, 0), row("post-purchase", 0, 0)]);
});

test("price and discount UPDATE sales adjust an attributable line without inventing quantities", () => {
  const purchased = marked("marked");
  const sample = order([
    agreement([purchased]),
    agreement([sale("price-update", { action: "UPDATE", quantity: null, amount: "-5.50", tax: "-0.50", lineItem: purchased.lineItem })], { id: "edit", kind: "OrderEditAgreement" }),
  ]);
  assert.deepEqual(summarizeOfferRevenue([sample]), [row("checkout", 1, 1, 15), row("post-purchase", 0, 0)]);
});

test("deduplicated sales and exact decimal arithmetic preserve currencies and zero-price retained products", () => {
  const usd = marked("usd", { amount: "0.10", tax: "0" });
  const otherUsd = marked("usd-2", { amount: "0.20", tax: "0" });
  const jpy = marked("jpy", { amount: "123", tax: "0", currencyCode: "JPY" });
  const zero = marked("free", { amount: "0", tax: "0" });
  const rows = summarizeOfferRevenue([order([agreement([usd, otherUsd, jpy, zero, usd]), agreement([usd], { id: "duplicate-page" })])]);
  assert.deepEqual(rows, [{ surface: "checkout", orders: 1, items: 4, revenue: [{ currency: "JPY", amount: 123 }, { currency: "USD", amount: 0.3 }] }, row("post-purchase", 0, 0)]);
});

test("malformed monetary evidence fails the report rather than publishing invented revenue", () => {
  for (const amount of ["NaN", "Infinity", "1e3", "invalid"]) {
    assert.throws(() => summarizeOfferRevenue([order([post([sale("a", { amount })])])]), /invalid offer revenue amounts/);
  }
  assert.throws(() => summarizeOfferRevenue([order([post([sale("a", { currencyCode: "usd" })])])]), /currencies/);
  assert.throws(() => summarizeOfferRevenue([order([post([sale("a", { lineItem: { id: "line", currentQuantity: -1, attributes: [] } })])])]), /retained offer quantities/);
});

test("empty cohorts always produce both stable surface rows", () => {
  assert.deepEqual(summarizeOfferRevenue([]), [row("checkout", 0, 0), row("post-purchase", 0, 0)]);
});

test("daily summaries use Pacific creation dates for both surfaces and never the later edit date", () => {
  const first = order([
    agreement([marked("checkout")]),
    post([sale("post")], { happenedAt: "2026-12-01T12:00:00Z" }),
  ], { id: "private-order-id", createdAt: "2026-11-30T07:59:59Z" });
  const next = order([post([sale("next")])], { id: "next-order", createdAt: "2026-11-30T08:00:00Z" });
  const daily = summarizeOfferRevenueByDay([next, first, first]);
  assert.deepEqual(daily, [
    { date: "2026-11-29", rows: [row("checkout", 1, 1, 20), row("post-purchase", 1, 1, 20)] },
    { date: "2026-11-30", rows: [row("checkout", 0, 0), row("post-purchase", 1, 1, 20)] },
  ]);
  assert.deepEqual(combineOfferRevenueDays(daily), summarizeOfferRevenue([first, next]));
  assert.deepEqual(Object.keys(daily[0]), ["date", "rows"]);
  assert.equal(JSON.stringify(daily).includes("private-order-id"), false);
  assert.equal(JSON.stringify(daily).includes("agreements"), false);
});

test("Pacific day boundaries adjust for the spring daylight saving transition", () => {
  const times = [
    "2026-03-08T07:59:59Z", "2026-03-08T08:00:00Z",
    "2026-03-09T06:59:59Z", "2026-03-09T07:00:00Z",
  ];
  const orders = times.map((createdAt, index) => order([agreement([marked(`spring-${index}`)])], { id: `spring-${index}`, createdAt }));
  assert.deepEqual(summarizeOfferRevenueByDay(orders), [
    { date: "2026-03-07", rows: [row("checkout", 1, 1, 20), row("post-purchase", 0, 0)] },
    { date: "2026-03-08", rows: [row("checkout", 2, 2, 40), row("post-purchase", 0, 0)] },
    { date: "2026-03-09", rows: [row("checkout", 1, 1, 20), row("post-purchase", 0, 0)] },
  ]);
});

test("the repeated fall daylight saving hour remains in one Pacific day", () => {
  const times = [
    "2026-11-01T06:59:59Z", "2026-11-01T07:00:00Z", "2026-11-01T08:30:00Z",
    "2026-11-01T09:30:00Z", "2026-11-02T07:59:59Z", "2026-11-02T08:00:00Z",
  ];
  const orders = times.map((createdAt, index) => order([post([sale(`fall-${index}`)])], { id: `fall-${index}`, createdAt }));
  assert.deepEqual(summarizeOfferRevenueByDay(orders), [
    { date: "2026-10-31", rows: [row("checkout", 0, 0), row("post-purchase", 1, 1, 20)] },
    { date: "2026-11-01", rows: [row("checkout", 0, 0), row("post-purchase", 4, 4, 80)] },
    { date: "2026-11-02", rows: [row("checkout", 0, 0), row("post-purchase", 1, 1, 20)] },
  ]);
});

test("equivalent timestamps with explicit timezone offsets share a Pacific date", () => {
  const first = order([post([sale("offset")])], { id: "offset", createdAt: "2026-11-30T00:30:00+09:00" });
  const second = order([post([sale("utc")])], { id: "utc", createdAt: "2026-11-29T15:30:00Z" });
  assert.deepEqual(summarizeOfferRevenueByDay([first, second]), [
    { date: "2026-11-29", rows: [row("checkout", 0, 0), row("post-purchase", 2, 2, 40)] },
  ]);
});

test("daily deduplication is global and counts an order at most once per surface and creation day", () => {
  const first = order([agreement([marked("one"), marked("two")]), post([sale("three")])]);
  const duplicate = { ...first, createdAt: "2026-12-02T12:00:00Z" };
  const second = order([post([sale("next")])], { id: "next", createdAt: first.createdAt });
  assert.deepEqual(summarizeOfferRevenueByDay([first, duplicate, second]), [
    { date: "2026-11-29", rows: [row("checkout", 1, 2, 40), row("post-purchase", 2, 2, 40)] },
  ]);
});

test("daily rows preserve existing payment, refund and retained-quantity rules", () => {
  const line = { id: "partly-refunded", currentQuantity: 1, attributes: [] };
  const sample = order([
    post([sale("bought", { quantity: 2, amount: "21.60", tax: "1.60", lineItem: line })]),
    agreement([sale("refund", { action: "RETURN", quantity: -1, amount: "-10.80", tax: "-0.80", lineItem: line })], { kind: "RefundAgreement" }),
  ], { displayFinancialStatus: "PARTIALLY_REFUNDED" });
  const testOrder = order([agreement([marked("test")])], { id: "test", test: true });
  const unpaid = order([agreement([marked("unpaid")])], { id: "unpaid", fullyPaid: false });
  assert.deepEqual(summarizeOfferRevenueByDay([sample, testOrder, unpaid]), [
    { date: "2026-11-29", rows: [row("checkout", 0, 0), row("post-purchase", 1, 1, 10)] },
  ]);
});

test("combining daily snapshots adds decimal currency values exactly and preserves stable row order", () => {
  const first = order([agreement([marked("usd-one", { amount: "0.1", tax: "0" }), marked("jpy", { amount: "123", tax: "0", currencyCode: "JPY" })])], { id: "day-one", createdAt: "2026-11-29T12:00:00Z" });
  const second = order([agreement([marked("usd-two", { amount: "0.2", tax: "0" })]), post([sale("post")])], { id: "day-two", createdAt: "2026-11-30T12:00:00Z" });
  const days = summarizeOfferRevenueByDay([second, first]);
  assert.deepEqual(combineOfferRevenueDays([...days].reverse()), [
    { surface: "checkout", orders: 2, items: 3, revenue: [{ currency: "JPY", amount: 123 }, { currency: "USD", amount: 0.3 }] },
    row("post-purchase", 1, 1, 20),
  ]);
  assert.deepEqual(combineOfferRevenueDays([days[1]]), summarizeOfferRevenue([second]));
});

test("empty daily cohorts and empty ranges preserve the appropriate zero structures", () => {
  assert.deepEqual(summarizeOfferRevenueByDay([]), []);
  assert.deepEqual(combineOfferRevenueDays([]), [row("checkout", 0, 0), row("post-purchase", 0, 0)]);
  const unpaid = order([], { fullyPaid: false });
  assert.deepEqual(summarizeOfferRevenueByDay([unpaid]), [
    { date: "2026-11-29", rows: [row("checkout", 0, 0), row("post-purchase", 0, 0)] },
  ]);
});

test("invalid timestamps and duplicate or invalid day snapshots cannot silently change a range", () => {
  for (const createdAt of ["invalid", "2026-11-30", "2026-11-30T00:00:00", "2026-13-01T00:00:00Z", "2026-02-30T00:00:00Z"]) {
    assert.throws(() => summarizeOfferRevenueByDay([order([], { createdAt })]), /invalid offer order timestamp/);
  }
  const day: OfferRevenueDay = { date: "2026-11-30", rows: [row("checkout", 1, 1, 20), row("post-purchase", 0, 0)] };
  assert.throws(() => combineOfferRevenueDays([day, day]), /valid and unique/);
  for (const date of ["2026-02-30", "2026-2-01", "2026-11-31", "not-a-date"]) {
    assert.throws(() => combineOfferRevenueDays([{ ...day, date }]), /valid and unique/);
  }
  assert.throws(() => combineOfferRevenueDays([{ ...day, rows: [day.rows[0]] }]), /both surfaces/);
  assert.throws(() => combineOfferRevenueDays([{ ...day, rows: [day.rows[0], day.rows[0]] }]), /counts/);
  assert.throws(() => combineOfferRevenueDays([{ ...day, rows: [{ ...day.rows[0], orders: 0.5 }, day.rows[1]] }]), /counts/);
  assert.throws(() => combineOfferRevenueDays([{ ...day, rows: [{ ...day.rows[0], revenue: [{ currency: "USD", amount: Infinity }] }, day.rows[1]] }]), /amounts/);
});
