import { macroalgaeGraphql } from "../macroalgae-shopify";
import { normalizeShopDomain } from "../species-library";
import { isMacroalgaePostPurchaseShop, isPostPurchaseMerchandise, isShopifyId } from "./offers";
import { LOOKBACK_MS, type OrderBasket } from "./recommendations";

type Connection<T> = {
  nodes: T[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
};
type LineItem = {
  currentQuantity: number;
  isGiftCard: boolean;
  requiresShipping: boolean;
  product: { id: string } | null;
};
type Order = {
  id: string;
  createdAt: string;
  sourceName: string | null;
  cancelledAt: string | null;
  test: boolean;
  displayFinancialStatus: string;
  lineItems: Connection<LineItem>;
};
type ShopIdentity = { shop: { id: string; myshopifyDomain: string } };

const macroalgaeShopId = "gid://shopify/Shop/66771517699";

const lineFields = `
  nodes { currentQuantity isGiftCard requiresShipping product { id } }
  pageInfo { hasNextPage endCursor }
`;

const ordersQuery = `
  query MacroalgaeRecommendationOrders($query: String!, $after: String) {
    shop { id myshopifyDomain }
    orders(first: 25, after: $after, query: $query, sortKey: CREATED_AT) {
      nodes {
        id createdAt sourceName test cancelledAt displayFinancialStatus
        lineItems(first: 16) { ${lineFields} }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

const orderLinesQuery = `
  query MacroalgaeRecommendationOrderLines($id: ID!, $after: String!) {
    shop { id myshopifyDomain }
    order(id: $id) {
      id
      lineItems(first: 100, after: $after) { ${lineFields} }
    }
  }
`;

async function readFromMacroalgae<T>(query: string, variables?: Record<string, unknown>) {
  const configuredShop = normalizeShopDomain(process.env.SPECIES_LIBRARY_SHOP_DOMAIN ?? "");
  if (!isMacroalgaePostPurchaseShop(configuredShop)) throw new Error("Unexpected Macroalgae Shopify configuration.");
  return macroalgaeGraphql<T>(query, variables);
}

function checkedConnection<T>(connection: Connection<T> | undefined) {
  if (!Array.isArray(connection?.nodes) || typeof connection.pageInfo?.hasNextPage !== "boolean") {
    throw new Error("Macroalgae Shopify returned incomplete order history.");
  }
  return connection;
}

function nextCursor(pageInfo: Connection<unknown>["pageInfo"], used: Set<string>) {
  if (!pageInfo.hasNextPage) return undefined;
  const next = pageInfo.endCursor;
  if (!next || used.has(next)) throw new Error("Macroalgae Shopify returned an invalid order-history cursor.");
  used.add(next);
  return next;
}

function assertMacroalgaeIdentity(data: ShopIdentity | undefined) {
  const shop = data?.shop;
  if (shop?.id !== macroalgaeShopId || !isMacroalgaePostPurchaseShop(shop.myshopifyDomain)) {
    throw new Error("Unexpected Macroalgae Shopify identity.");
  }
}

function collectProducts(lines: readonly LineItem[], shop: string, ids: Set<string>) {
  for (const line of lines) {
    if (!Number.isSafeInteger(line.currentQuantity) || line.currentQuantity <= 0 ||
        line.isGiftCard !== false || line.requiresShipping !== true) continue;
    const id = line.product?.id?.match(/^gid:\/\/shopify\/Product\/([1-9]\d*)$/)?.[1];
    const numericId = Number(id);
    if (id && isShopifyId(numericId) && isPostPurchaseMerchandise(shop, numericId)) ids.add(id);
  }
}

async function readProductIds(order: Order, shop: string, graphql: typeof macroalgaeGraphql) {
  const ids = new Set<string>();
  const used = new Set<string>();
  let lines = checkedConnection(order.lineItems);
  while (true) {
    collectProducts(lines.nodes, shop, ids);
    const after = nextCursor(lines.pageInfo, used);
    if (!after) return [...ids];
    const { data } = await graphql<{ data?: ShopIdentity & { order: Pick<Order, "id" | "lineItems"> | null } }>(
      orderLinesQuery, { id: order.id, after },
    );
    assertMacroalgaeIdentity(data);
    if (data?.order?.id !== order.id) throw new Error("Macroalgae Shopify returned a different order.");
    lines = checkedConnection(data.order.lineItems);
  }
}

export async function readMacroalgaeOrderBaskets(
  shop: string,
  now: number,
  graphql = readFromMacroalgae,
): Promise<OrderBasket[]> {
  if (!isMacroalgaePostPurchaseShop(shop)) throw new Error("Unexpected shop for Macroalgae order history.");
  const cutoff = now - LOOKBACK_MS;
  const filter = [
    `created_at:>='${new Date(cutoff).toISOString()}'`,
    `created_at:<='${new Date(now).toISOString()}'`,
    "source_name:web test:false -status:cancelled",
    "(financial_status:paid OR financial_status:partially_refunded)",
  ].join(" ");
  const baskets: OrderBasket[] = [];
  const used = new Set<string>();
  const seenOrders = new Set<string>();
  let after: string | undefined;
  do {
    const { data } = await graphql<{ data?: ShopIdentity & { orders: Connection<Order> } }>(
      ordersQuery, { query: filter, after },
    );
    assertMacroalgaeIdentity(data);
    const orders = checkedConnection(data?.orders);
    for (const order of orders.nodes) {
      const createdAt = Date.parse(order.createdAt);
      if (!Number.isFinite(createdAt) || createdAt < cutoff || createdAt > now ||
          order.sourceName !== "web" || order.test !== false || order.cancelledAt !== null ||
          (order.displayFinancialStatus !== "PAID" && order.displayFinancialStatus !== "PARTIALLY_REFUNDED") ||
          seenOrders.has(order.id)) continue;
      seenOrders.add(order.id);
      const productIds = await readProductIds(order, shop, graphql);
      if (productIds.length) baskets.push({ createdAt: order.createdAt, productIds });
    }
    after = nextCursor(orders.pageInfo, used);
  } while (after);
  return baskets;
}
