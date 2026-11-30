import assert from "node:assert/strict";
import test from "node:test";
import { fetchOfferRevenueOrders } from "../lib/offer-revenue/shopify-source";

const corals = "corals-anonymous.myshopify.com";
const macro = "macroalgaefarms.myshopify.com";
const from = new Date("2026-11-01T00:00:00Z");
const through = new Date("2026-11-30T00:00:00Z");
const coralsIdentity = { id: "gid://shopify/Shop/44306890912", myshopifyDomain: corals };
const macroIdentity = {
  id: "gid://shopify/Shop/66771517699",
  myshopifyDomain: "coralsanonymouswholesale.myshopify.com",
};
const order = {
  id: "gid://shopify/Order/1",
  createdAt: "2026-11-28T18:00:00Z",
  currencyCode: "USD",
  test: false,
  cancelledAt: null,
  displayFinancialStatus: "PAID",
  fullyPaid: true,
};
const sale = {
  id: "gid://shopify/ProductSale/1",
  actionType: "ORDER",
  lineType: "PRODUCT",
  quantity: 1,
  totalAmount: { shopMoney: { amount: "12.34", currencyCode: "USD" } },
  totalTaxAmount: { shopMoney: { amount: "1.23", currencyCode: "USD" } },
  lineItem: {
    id: "gid://shopify/LineItem/1",
    currentQuantity: 1,
    variant: { id: "gid://shopify/ProductVariant/1" },
    customAttributes: [
      { key: "_reef_ops_offer", value: "checkout-upsell" },
      { key: "Gift Message", value: "Only a fixture" },
    ],
  },
};
const refund = {
  ...sale,
  id: "gid://shopify/ProductSale/2",
  actionType: "RETURN",
  quantity: -1,
  totalAmount: { shopMoney: { amount: "-12.34", currencyCode: "USD" } },
  totalTaxAmount: { shopMoney: { amount: "-1.23", currencyCode: "USD" } },
};
const done = { hasNextPage: false, endCursor: null };
const more = (endCursor: string) => ({ hasNextPage: true, endCursor });

test("reads all orders with correlated nested pagination and retains only the offer marker", async t => {
  // Set fixture APIs and intercept every request before invoking the real source wrappers.
  const env = {
    SHOPIFY_SHOP_DOMAIN: corals,
    SHOPIFY_CLIENT_ID: "reef-revenue-source-fixture",
    SHOPIFY_CLIENT_SECRET: "fixture",
    SPECIES_LIBRARY_SHOP_DOMAIN: macro,
    MACROALGAE_SHOPIFY_CLIENT_ID: "reef-macro-revenue-source-fixture",
    MACROALGAE_SHOPIFY_CLIENT_SECRET: "fixture",
  };
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const calls: string[] = [];
  let wrongMacroIdentity = false;
  const initialAgreement = {
    id: "gid://shopify/SalesAgreement/1",
    __typename: "OrderAgreement",
    happenedAt: order.createdAt,
    app: { id: "gid://shopify/App/1", title: "Online Store" },
    sales: { nodes: [sale], pageInfo: done },
  };
  const refundAgreement = {
    id: "gid://shopify/SalesAgreement/2",
    __typename: "RefundAgreement",
    happenedAt: "2026-11-29T20:00:00Z",
    app: null,
    sales: { nodes: [], pageInfo: more("refund-edge") },
  };
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    const url = new URL(input);
    assert.ok(url.host === corals || url.host === macro);
    if (url.pathname === "/admin/oauth/access_token") {
      return Response.json({ access_token: "fixture-token", expires_in: 3600 });
    }
    assert.equal(url.pathname, "/admin/api/2026-07/graphql.json");
    const { query, variables } = JSON.parse(String(init.body));
    if (url.host === macro) {
      calls.push("macro");
      const shop = wrongMacroIdentity ? coralsIdentity : macroIdentity;
      return Response.json({ data: { shop, orders: { nodes: [], pageInfo: done } } });
    }
    if (query.includes("ReefOfferRevenueOrders")) {
      const { after, filter } = variables;
      assert.match(filter, /financial_status:paid,partially_refunded,refunded/);
      if (after === "last-order") {
        calls.push("orders continuation");
        return Response.json({ data: { shop: coralsIdentity, orders: { nodes: [], pageInfo: done } } });
      }
      assert.equal(after, null);
      calls.push("orders");
      return Response.json({
        data: {
          shop: coralsIdentity,
          orders: {
            nodes: [{
              ...order,
              agreements: { edges: [{ cursor: "first-agreement", node: initialAgreement }], pageInfo: more("first-agreement") },
            }],
            pageInfo: more("last-order"),
          },
        },
      });
    }
    if (query.includes("ReefOfferRevenueAgreements")) {
      assert.deepEqual(variables, { orderId: order.id, after: "first-agreement" });
      calls.push("agreements continuation");
      return Response.json({
        data: { order: {
          id: order.id,
          agreements: { edges: [{ cursor: "second-agreement", node: refundAgreement }], pageInfo: done },
        } },
      });
    }
    assert.match(query, /ReefOfferRevenueSales/);
    assert.deepEqual(variables, { orderId: order.id, agreementAfter: "first-agreement", salesAfter: "refund-edge" });
    calls.push("sales continuation");
    return Response.json({
      data: {
        order: {
          id: order.id,
          agreements: {
            edges: [{ node: { id: refundAgreement.id, sales: { nodes: [refund], pageInfo: done } } }],
          },
        },
      },
    });
  });

  const [result] = await fetchOfferRevenueOrders(corals, from, through);
  assert.equal(result.id, order.id);
  assert.equal(result.agreements.length, 2);
  assert.deepEqual(result.agreements[0].sales[0].lineItem?.attributes,
    [{ key: "_reef_ops_offer", value: "checkout-upsell" }]);
  assert.equal(result.agreements[1].sales[0].action, "RETURN");
  assert.equal(result.agreements[1].sales[0].amount, "-12.34");
  assert.deepEqual(await fetchOfferRevenueOrders(macroIdentity.myshopifyDomain, from, through), []);
  wrongMacroIdentity = true;
  await assert.rejects(fetchOfferRevenueOrders(macro, from, through), /different shop/);
  assert.deepEqual(calls, ["orders", "agreements continuation", "sales continuation", "orders continuation", "macro", "macro"]);
});
