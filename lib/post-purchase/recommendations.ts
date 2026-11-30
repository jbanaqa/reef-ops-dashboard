import { isPostPurchaseMerchandise, isShopifyId } from "./offers";

export const DAY_MS = 86_400_000;
export const LOOKBACK_MS = 90 * DAY_MS;
export const MIN_PAIR_ORDERS = 2;
const MAX_MATCHES_PER_PRODUCT = 80;
const MAX_CATALOG_CANDIDATES = 16;

export type PairCounts = ReadonlyMap<number, ReadonlyMap<number, number>>;
export type OrderBasket = { createdAt: string | null; productIds: string[] };

export function buildRecommendationSnapshot(
  shop: string,
  asOf: number,
  orders: readonly OrderBasket[],
) {
  const pairs = new Map<number, Map<number, number>>();
  let orderCount = 0;
  let oldestOrder: number | null = null;
  for (const order of orders) {
    const createdAt = order.createdAt ? Date.parse(order.createdAt) : NaN;
    if (!Number.isFinite(createdAt) || createdAt < asOf - LOOKBACK_MS || createdAt > asOf) continue;
    const products = [...new Set(order.productIds.map(Number))].filter(id =>
      isShopifyId(id) && isPostPurchaseMerchandise(shop, id),
    );
    if (!products.length) continue;
    orderCount++;
    oldestOrder = oldestOrder === null ? createdAt : Math.min(oldestOrder, createdAt);
    if (products.length < 2) continue;
    for (const purchased of products) {
      const counts = pairs.get(purchased) ?? new Map<number, number>();
      for (const candidate of products) {
        if (candidate === purchased) continue;
        counts.set(candidate, (counts.get(candidate) ?? 0) + 1);
      }
      pairs.set(purchased, counts);
    }
  }

  const rows: [number, [number, number][]][] = [];
  for (const [productId, counts] of pairs) {
    const supported = [...counts]
      .filter(([, count]) => count >= MIN_PAIR_ORDERS)
      .sort(([left, a], [right, b]) => b - a || left - right)
      .slice(0, MAX_MATCHES_PER_PRODUCT);
    if (supported.length) rows.push([productId, supported]);
  }
  return { asOf, orderCount, oldestOrder, pairs: rows };
}

export function rankOfferCandidates(
  shop: string,
  purchased: ReadonlySet<number>,
  pairs: PairCounts | undefined,
) {
  const scores = new Map<number, number>();
  for (const product of purchased) {
    if (!isPostPurchaseMerchandise(shop, product)) continue;
    for (const [id, count] of pairs?.get(product) ?? []) {
      if (isShopifyId(id) && count >= MIN_PAIR_ORDERS && !purchased.has(id) && isPostPurchaseMerchandise(shop, id)) {
        scores.set(id, (scores.get(id) ?? 0) + count);
      }
    }
  }
  return [...scores]
    .sort(([left, a], [right, b]) => b - a || left - right)
    .slice(0, MAX_CATALOG_CANDIDATES)
    .map(([id]) => id);
}
