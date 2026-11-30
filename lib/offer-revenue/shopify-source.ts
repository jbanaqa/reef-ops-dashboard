import { macroalgaeGraphql } from "../macroalgae-shopify";
import { normalizePostPurchaseShopDomain } from "../post-purchase/offers";
import { shopifyGraphql } from "../shopify";
import type { RevenueOrder } from "./attribution";

const CORALS = "corals-anonymous.myshopify.com";
const MACROALGAE = "macroalgaefarms.myshopify.com";
const SHOP_IDENTITIES = {
  [CORALS]: { id: "gid://shopify/Shop/44306890912", myshopifyDomain: CORALS },
  [MACROALGAE]: {
    id: "gid://shopify/Shop/66771517699",
    myshopifyDomain: "coralsanonymouswholesale.myshopify.com",
  },
} as const;
const FINANCIAL_STATUSES = new Set(["PAID", "PARTIALLY_REFUNDED", "REFUNDED"]);
const PAGE_INFO = "pageInfo { hasNextPage endCursor }";
const SALES = `
  nodes {
    id actionType lineType quantity
    totalAmount { shopMoney { amount currencyCode } }
    totalTaxAmount { shopMoney { amount currencyCode } }
    ... on ProductSale {
      lineItem { id currentQuantity variant { id } customAttributes { key value } }
    }
  }
  ${PAGE_INFO}
`;
const AGREEMENTS = `
  edges {
    cursor
    node {
      id __typename happenedAt
      app { id title }
      sales(first: 12) { ${SALES} }
    }
  }
  ${PAGE_INFO}
`;
const ORDERS_QUERY = `
  query ReefOfferRevenueOrders($after: String, $filter: String!) {
    shop { id myshopifyDomain }
    orders(first: 50, after: $after, sortKey: CREATED_AT, query: $filter) {
      nodes {
        id createdAt currencyCode test cancelledAt displayFinancialStatus fullyPaid
        agreements(first: 5) { ${AGREEMENTS} }
      }
      ${PAGE_INFO}
    }
  }
`;
const AGREEMENTS_QUERY = `
  query ReefOfferRevenueAgreements($orderId: ID!, $after: String!) {
    order(id: $orderId) { id agreements(first: 10, after: $after) { ${AGREEMENTS} } }
  }
`;
const SALES_QUERY = `
  query ReefOfferRevenueSales($orderId: ID!, $agreementAfter: String, $salesAfter: String!) {
    order(id: $orderId) {
      id
      agreements(first: 1, after: $agreementAfter) {
        edges { node { id sales(first: 50, after: $salesAfter) { ${SALES} } } }
      }
    }
  }
`;

type AdminClient = typeof shopifyGraphql;
type RevenueAgreement = RevenueOrder["agreements"][number];
type RevenueSale = RevenueAgreement["sales"][number];
type PageInfo = { hasNextPage: boolean; endCursor: string | null };
type Page<T> = { nodes: T[]; pageInfo: PageInfo };
type Money = { amount: string; currencyCode: string };
type ShopifySale = {
  id: string;
  actionType: string;
  lineType: string;
  quantity: number | null;
  totalAmount: { shopMoney: Money };
  totalTaxAmount: { shopMoney: Money };
  lineItem?: {
    id: string;
    currentQuantity: number;
    variant: { id: string } | null;
    customAttributes: { key: string; value: string | null }[];
  };
};
type ShopifyAgreement = {
  id: string;
  __typename: string;
  happenedAt: string;
  app: { id: string; title: string } | null;
  sales: Page<ShopifySale>;
};
type AgreementEdge = { cursor: string; node: ShopifyAgreement };
type AgreementPage = { edges: AgreementEdge[]; pageInfo: PageInfo };
type ShopifyOrder = Omit<RevenueOrder, "agreements"> & { agreements: AgreementPage };

function required<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) {
    throw new Error("Shopify order or sale details are incomplete.");
  }
  return value;
}

function nextCursor(page: PageInfo, seen: Set<string>) {
  if (page.hasNextPage === false) return null;
  if (page.hasNextPage !== true || !page.endCursor || seen.has(page.endCursor)) {
    throw new Error("Shopify order pagination did not advance.");
  }
  // Shopify limits a connection to 25,000 objects. A repeated or runaway
  // cursor is an incomplete read, never a reason to publish a partial report.
  if (seen.size >= 25_000) throw new Error("Shopify order pagination exceeded its limit.");
  seen.add(page.endCursor);
  return page.endCursor;
}

function projectSale(sale: ShopifySale): RevenueSale {
  const amount = sale.totalAmount.shopMoney;
  const tax = sale.totalTaxAmount.shopMoney;
  if (amount.currencyCode !== tax.currencyCode) throw new Error("Shopify sale currencies do not match.");
  const line = sale.lineItem;
  return {
    id: sale.id,
    action: sale.actionType,
    lineType: sale.lineType,
    quantity: sale.quantity,
    amount: amount.amount,
    tax: tax.amount,
    currencyCode: amount.currencyCode,
    ...(line && {
      lineItem: {
        id: line.id,
        variantId: line.variant?.id ?? null,
        currentQuantity: line.currentQuantity,
        // Line attributes can contain merchant or buyer notes. Only the
        // explicit Reef Ops attribution marker belongs in the report.
        attributes: line.customAttributes.flatMap(({ key, value }) =>
          key === "_reef_ops_offer" && value === "checkout-upsell" ? [{ key, value }] : []),
      },
    }),
  };
}

async function readAgreement(client: AdminClient, orderId: string, agreement: ShopifyAgreement,
  agreementAfter: string | null): Promise<RevenueAgreement> {
  const sales: RevenueSale[] = [];
  const seen = new Set<string>();
  let page = agreement.sales;
  for (;;) {
    sales.push(...page.nodes.map(projectSale));
    const salesAfter = nextCursor(page.pageInfo, seen);
    if (!salesAfter) break;
    // Admin has no separate SalesAgreement lookup. Resume at the previous
    // agreement edge and verify that both IDs still resolve to the same data.
    const result = await client<{ data?: { order?: {
      id: string; agreements: { edges: { node: Pick<ShopifyAgreement, "id" | "sales"> }[] };
    } } }>(SALES_QUERY, { orderId, agreementAfter, salesAfter });
    const order = required(result.data?.order);
    const next = required(order.agreements.edges[0]?.node);
    if (order.id !== orderId || next.id !== agreement.id) throw new Error("Shopify agreement changed during pagination.");
    page = next.sales;
  }
  return {
    id: agreement.id,
    happenedAt: agreement.happenedAt,
    kind: agreement.__typename,
    appId: agreement.app?.id ?? null,
    appTitle: agreement.app?.title ?? null,
    sales,
  };
}

async function readOrder(client: AdminClient, source: ShopifyOrder): Promise<RevenueOrder> {
  const { agreements: initial, ...order } = source;
  const agreements: RevenueAgreement[] = [];
  const seen = new Set<string>();
  let page = initial;
  let previousEdge: string | null = null;
  for (;;) {
    for (const { cursor, node } of page.edges) {
      agreements.push(await readAgreement(client, order.id, node, previousEdge));
      previousEdge = cursor;
    }
    const after = nextCursor(page.pageInfo, seen);
    if (!after) break;
    const result = await client<{ data?: { order?: { id: string; agreements: AgreementPage } } }>(
      AGREEMENTS_QUERY, { orderId: order.id, after });
    const next = required(result.data?.order);
    if (next.id !== order.id) throw new Error("Shopify order changed during pagination.");
    page = next.agreements;
  }
  return { ...order, agreements };
}

export async function fetchOfferRevenueOrders(shop: string, from: Date, through: Date): Promise<RevenueOrder[]> {
  const tenant = normalizePostPurchaseShopDomain(shop);
  if (tenant !== CORALS && tenant !== MACROALGAE) throw new Error("This shop has no offer revenue source.");
  if (!Number.isFinite(+from) || !Number.isFinite(+through) || from >= through) {
    throw new Error("Choose a valid offer revenue date range.");
  }

  const client: AdminClient = tenant === CORALS ? shopifyGraphql : macroalgaeGraphql;
  const expected = SHOP_IDENTITIES[tenant];
  const filter = [
    `created_at:>='${from.toISOString()}'`,
    `created_at:<='${through.toISOString()}'`,
    "test:false",
    "-status:cancelled",
    "financial_status:paid,partially_refunded,refunded",
  ].join(" ");
  const orders: RevenueOrder[] = [];
  const seen = new Set<string>();
  let after: string | null = null;
  do {
    const result = await client<{ data?: {
      shop?: { id: string; myshopifyDomain: string }; orders?: Page<ShopifyOrder>;
    } }>(ORDERS_QUERY, { after, filter });
    const data = required(result.data);
    if (data.shop?.id !== expected.id || data.shop.myshopifyDomain !== expected.myshopifyDomain) {
      throw new Error("Shopify returned a different shop for the offer revenue report.");
    }
    const page = required(data.orders);
    for (const order of page.nodes) {
      const created = Date.parse(order.createdAt);
      if (!Number.isFinite(created)) throw new Error("Shopify returned an invalid order date.");
      if (created < +from || created > +through || order.test || order.cancelledAt ||
          !FINANCIAL_STATUSES.has(order.displayFinancialStatus ?? "")) continue;
      orders.push(await readOrder(client, order));
    }
    after = nextCursor(page.pageInfo, seen);
  } while (after);
  return orders;
}
