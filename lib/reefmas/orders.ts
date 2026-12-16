import { shopifyGraphql } from "../shopify";
import type { ReefmasRules } from "./types";

type Money = { shopMoney: { amount: string; currencyCode: string } };

export type ReefmasOrder = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  cancelledAt: string | null;
  test: boolean;
  email: string | null;
  currencyCode: string;
  presentmentCurrencyCode: string;
  displayFinancialStatus: string | null;
  fullyPaid: boolean;
  customer: {
    id: string;
    firstName: string | null;
    defaultEmailAddress: { emailAddress: string; marketingState?: string } | null;
  } | null;
  currentTotalPriceSet: Money;
  netPaymentSet: Money;
  totalRefundedSet: Money;
  risk: { recommendation: string; assessments: { riskLevel: string }[] };
  transactions: { kind: string; status: string; test: boolean; processedAt: string | null; amountSet: Money }[];
  lineItems: {
    pageInfo: { hasNextPage: boolean };
    nodes: {
      quantity: number;
      currentQuantity: number;
      isGiftCard: boolean;
      title?: string;
      product: { id: string; handle?: string } | null;
      discountedTotalSet: Money;
      priceAfterAllDiscountsBeforeTaxesSet: Money;
    }[];
  };
};

// Pull exactly the same payment, risk and merchandise facts at scan time and
// immediately before issuing. Exclude receipts, billing addresses and payment credentials.
const facts = `fragment ReefmasFacts on Order {
  id name createdAt updatedAt cancelledAt test email
  currencyCode presentmentCurrencyCode displayFinancialStatus fullyPaid
  customer { id firstName defaultEmailAddress { emailAddress marketingState } }
  currentTotalPriceSet { shopMoney { amount currencyCode } }
  netPaymentSet { shopMoney { amount currencyCode } }
  totalRefundedSet { shopMoney { amount currencyCode } }
  risk { recommendation assessments { riskLevel } }
  transactions { kind status processedAt test amountSet { shopMoney { amount currencyCode } } }
  lineItems(first: 100) {
    pageInfo { hasNextPage }
    nodes {
      quantity currentQuantity isGiftCard title product { id handle }
      discountedTotalSet(withCodeDiscounts: false) { shopMoney { amount currencyCode } }
      priceAfterAllDiscountsBeforeTaxesSet { shopMoney { amount currencyCode } }
    }
  }
}`;

const pageQuery = `query ReefmasOrders($first: Int!, $query: String!, $after: String) {
  orders(first: $first, query: $query, after: $after, sortKey: UPDATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes { ...ReefmasFacts }
  }
}
${facts}`;

const orderQuery = `query ReefmasOrder($id: ID!) {
  order(id: $id) { ...ReefmasFacts }
}
${facts}`;

type Page = {
  nodes: ReefmasOrder[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
};

function instant(value: string) {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) throw new Error("Check the Reefmas order search dates.");
  return new Date(time).toISOString();
}

export async function readReefmasOrders(
  rules: ReefmasRules,
  { since, until, after }: { since: string | null; until: string; after: string | null },
): Promise<{ orders: ReefmasOrder[]; next: string | null }> {
  // Include changed orders regardless of price or status. An edit, refund or
  // cancellation must also invalidate a previously eligible order.
  const query = [
    `created_at:>='${instant(rules.startsAt)}'`,
    `created_at:<'${instant(rules.endsAt)}'`,
    ...(since === null ? [] : [`updated_at:>='${instant(since)}'`]),
    `updated_at:<='${instant(until)}'`,
  ].join(" ");
  const result = await shopifyGraphql<{ data?: { orders?: Page } }>(pageQuery, { first: 20, query, after });
  const page = result.data?.orders;
  if (!Array.isArray(page?.nodes) || typeof page.pageInfo?.hasNextPage !== "boolean")
    throw new Error("Shopify returned an incomplete order list.");
  const next = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  if (page.pageInfo.hasNextPage && (!next || next === after))
    throw new Error("Shopify could not continue the order list.");
  return { orders: page.nodes, next };
}

export async function readReefmasOrder(orderId: string): Promise<ReefmasOrder | null> {
  if (!/^gid:\/\/shopify\/Order\/[1-9]\d*$/.test(orderId)) throw new Error("Invalid Shopify order.");
  const result = await shopifyGraphql<{ data?: { order?: ReefmasOrder | null } }>(orderQuery, { id: orderId });
  const order = result.data?.order;
  if (order === null) return null;
  if (order?.id !== orderId) throw new Error("Shopify did not return the requested order.");
  return order;
}
