import assert from "node:assert/strict";
import test from "node:test";
import {
  REEF_OPS_POST_PURCHASE_APP_ID, summarizeOfferRevenue,
  type RevenueAgreement, type RevenueOrder, type RevenueSale,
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
