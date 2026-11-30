import assert from "node:assert/strict";
import { test } from "node:test";
import { readMacroalgaeOrderBaskets } from "../lib/post-purchase/macroalgae-order-history";
import { DAY_MS } from "../lib/post-purchase/recommendations";

const alias = "macroalgaefarms.myshopify.com";
const canonical = "coralsanonymouswholesale.myshopify.com";
const now = Date.parse("2026-11-29T12:00:00Z");
const date = (daysAgo: number) => new Date(now - daysAgo * DAY_MS).toISOString();
const connection = <T>(nodes: T[], endCursor: string | null = null) => ({
  nodes, pageInfo: { hasNextPage: endCursor !== null, endCursor },
});
const line = (id: number, currentQuantity = 1): { currentQuantity: number; isGiftCard: boolean; requiresShipping: boolean; product: { id: string } | null } => ({
  currentQuantity, isGiftCard: false, requiresShipping: true, product: { id: `gid://shopify/Product/${id}` },
});
const order = (id: number, createdAt: string, lineItems = connection([line(100)])) => ({
  id: `gid://shopify/Order/${id}`, createdAt, displayFinancialStatus: "PAID",
  sourceName: "web", test: false, cancelledAt: null, lineItems,
});
const result = <T>(data: object, myshopifyDomain = canonical, id = "gid://shopify/Shop/66771517699") =>
  ({ data: { ...data, shop: { id, myshopifyDomain } } }) as T;

test("Macroalgae history returns only current shipped merchandise from eligible online orders across both cursor types", async () => {
  const first = order(1, date(90), connection([
    line(100, 5), line(100), line(101, 0), { ...line(102), isGiftCard: true },
    { ...line(103), requiresShipping: false }, { ...line(999), product: null },
  ], "next-lines"));
  const paid = order(2, date(1), connection([line(100), line(104)]));
  const calls: (Record<string, unknown> | undefined)[] = [];
  const baskets = await readMacroalgaeOrderBaskets(alias, now, async <T>(
    query: string, variables?: Record<string, unknown>,
  ) => {
    calls.push(variables);
    assert.doesNotMatch(query, /customer|email|shippingAddress|paymentGatewayNames/);
    if (query.includes("MacroalgaeRecommendationOrderLines")) {
      assert.deepEqual(variables, { id: first.id, after: "next-lines" });
      return result<T>({ order: { id: first.id, lineItems: connection([line(105), line(100)]) } });
    }
    const filter = String(variables?.query);
    assert.ok(filter.includes(`created_at:>='${date(90)}'`));
    assert.ok(filter.includes(`created_at:<='${date(0)}'`));
    assert.match(filter, /source_name:web test:false -status:cancelled/);
    assert.match(filter, /financial_status:paid OR financial_status:partially_refunded/);
    if (!variables?.after) {
      return result<T>({ orders: connection([
        first, order(3, date(91)), order(4, date(-1)), { ...order(5, date(1)), test: true },
        { ...order(6, date(1)), cancelledAt: date(0) },
        { ...order(7, date(1)), displayFinancialStatus: "REFUNDED" },
        { ...order(8, date(1)), sourceName: "shopify_draft_order" },
      ], "next-orders") });
    }
    assert.equal(variables.after, "next-orders");
    return result<T>({ orders: connection([first, { ...paid, displayFinancialStatus: "PARTIALLY_REFUNDED" }]) });
  });
  assert.equal(calls.length, 3);
  assert.deepEqual(baskets, [
    { createdAt: date(90), productIds: ["100", "105"] },
    { createdAt: date(1), productIds: ["100", "104"] },
  ]);
});

test("Macroalgae history refuses other stores and aborts an incomplete scan", async () => {
  const different = "corals-anonymous.myshopify.com";
  const wrongIdentity = async <T>() => result<T>({ orders: connection([]) }, different);
  await assert.rejects(readMacroalgaeOrderBaskets(different, now, wrongIdentity), /Unexpected shop/);
  await assert.rejects(readMacroalgaeOrderBaskets(canonical, now, wrongIdentity), /Unexpected Macroalgae Shopify identity/);
  const changedIdentity = async <T>() => result<T>({ orders: connection([]) }, canonical, "gid://shopify/Shop/1");
  await assert.rejects(readMacroalgaeOrderBaskets(alias, now, changedIdentity), /Unexpected Macroalgae Shopify identity/);
  const loop = async <T>() => result<T>({ orders: connection([], "repeat") });
  await assert.rejects(readMacroalgaeOrderBaskets(canonical, now, loop), /invalid order-history cursor/);
});
