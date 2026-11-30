import { randomUUID } from "node:crypto";
import type { prisma } from "../prisma";
import { asObject, isMacroalgaePostPurchaseShop, isShopifyId, normalizePostPurchaseShopDomain } from "./offers";
import { buildRecommendationSnapshot, DAY_MS, LOOKBACK_MS, MIN_PAIR_ORDERS, type OrderBasket } from "./recommendations";
import { readMacroalgaeOrderBaskets } from "./macroalgae-order-history";

const KIND = "POST_PURCHASE_RECOMMENDATIONS";
const KEY = "90-day-history-pairs";
const CACHE_MS = 5 * 60_000;
const MAX_AGE_MS = 2 * DAY_MS;

function resourceKey(shop: string) {
  return { shop, kind: KIND, key: KEY };
}

type OrderHistoryDb = Pick<typeof prisma, "$queryRaw">;

// Project only the original order date and current merchandise IDs. Full webhook
// payloads and customer details never leave the database for this job.
export function readRecentOrderBaskets(db: OrderHistoryDb, shop: string, now: number) {
  return db.$queryRaw<OrderBasket[]>`
    WITH latest AS (
      SELECT DISTINCT ON (payload->>'id') payload
      FROM "MarketingEvent"
      WHERE shop = ${shop} AND type IN ('orders/create', 'orders/updated')
        AND "occurredAt" BETWEEN ${new Date(now - LOOKBACK_MS)} AND ${new Date(now)}
        AND payload->>'id' ~ '^[0-9]+$'
      ORDER BY payload->>'id', "occurredAt" DESC, "createdAt" DESC, id DESC
    )
    SELECT payload->>'created_at' AS "createdAt", ARRAY(
      SELECT item->>'product_id'
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(payload->'line_items') = 'array'
        THEN payload->'line_items' ELSE '[]'::jsonb END) AS item
      WHERE item->>'product_id' ~ '^[0-9]+$'
        AND COALESCE(item->>'current_quantity', item->>'quantity') ~ '^[1-9][0-9]*$'
    ) AS "productIds"
    FROM latest
    WHERE payload->>'test' = 'false' AND NULLIF(payload->>'cancelled_at', '') IS NULL
      AND payload->>'financial_status' IN ('paid', 'partially_refunded')
  `;
}

type SnapshotWriter = Pick<typeof prisma, "marketingResource" | "$queryRaw" | "$executeRaw">;
type RefreshOptions = { macroBaskets?: (shop: string, now: number) => Promise<OrderBasket[]> };

export async function refreshPostPurchaseRecommendations(db: SnapshotWriter, requestedShop: string, now: number,
  { macroBaskets = readMacroalgaeOrderBaskets }: RefreshOptions = {}) {
  const shop = normalizePostPurchaseShopDomain(requestedShop);
  const key = resourceKey(shop);
  const saved = await db.marketingResource.findUnique({
    where: { shop_kind_key: key }, select: { updatedAt: true },
  });
  if (saved && now - +saved.updatedAt < DAY_MS)
    return { status: "not due" } as const;

  const orders = isMacroalgaePostPurchaseShop(shop)
    ? await macroBaskets(shop, now) : await readRecentOrderBaskets(db, shop, now);
  const snapshot = buildRecommendationSnapshot(shop, now, orders);
  const data = JSON.stringify(snapshot);

  // An older refresh that completes late must never overwrite newer counts.
  const written = await db.$executeRaw`
    INSERT INTO "MarketingResource" (id, shop, kind, key, name, data, enabled, "updatedAt")
    VALUES (${randomUUID()}, ${shop}, ${KIND}, ${KEY}, 'Post-purchase pair counts', ${data}::jsonb, true, ${new Date(now)})
    ON CONFLICT (shop, kind, key) DO UPDATE
    SET data = EXCLUDED.data, "updatedAt" = EXCLUDED."updatedAt"
    WHERE "MarketingResource"."updatedAt" < EXCLUDED."updatedAt"
  `;
  if (!written) return { status: "not due" } as const;

  return {
    status: "refreshed",
    orderCount: snapshot.orderCount,
    oldestOrder: snapshot.oldestOrder === null ? null : new Date(snapshot.oldestOrder).toISOString(),
    matchedProducts: snapshot.pairs.length,
  } as const;
}

export function refreshPostPurchaseRecommendationsForShops(
  db: SnapshotWriter, shops: readonly string[], now: number, options: RefreshOptions = {},
) {
  const tenants = [...new Set(shops.map(normalizePostPurchaseShopDomain))];
  return Promise.allSettled(tenants.map(async shop => ({
    shop, result: await refreshPostPurchaseRecommendations(db, shop, now, options),
  })));
}

function readSnapshot(data: unknown) {
  const snapshot = asObject(data);
  if (!snapshot || typeof snapshot.asOf !== "number" ||
      !Number.isFinite(snapshot.asOf) ||
      !Array.isArray(snapshot.pairs)) return;

  const pairs = new Map<number, Map<number, number>>();
  for (const row of snapshot.pairs) {
    if (!Array.isArray(row) || !isShopifyId(row[0]) || !Array.isArray(row[1])) continue;
    const counts = new Map<number, number>();
    for (const pair of row[1]) {
      if (Array.isArray(pair) && isShopifyId(pair[0]) && Number.isSafeInteger(pair[1]) && pair[1] >= MIN_PAIR_ORDERS)
        counts.set(pair[0], pair[1]);
    }
    if (counts.size) pairs.set(row[0], counts);
  }
  return { asOf: snapshot.asOf, pairs };
}

type CachedRead = { expiresAt: number; snapshot: Promise<ReturnType<typeof readSnapshot>> };
const cachedReads = new Map<string, CachedRead>();

export async function loadPostPurchaseRecommendations(requestedShop: string, now: number) {
  const shop = normalizePostPurchaseShopDomain(requestedShop);
  let entry = cachedReads.get(shop);
  if (!entry || entry.expiresAt <= Date.now()) {
    // Reuse the same in-flight read even when checkout has stopped waiting for it.
    const pending: CachedRead = { expiresAt: Infinity, snapshot: Promise.resolve(undefined) };
    pending.snapshot = import("../prisma").then(async ({ prisma }) => {
      const row = await prisma.marketingResource.findUnique({
        where: { shop_kind_key: resourceKey(shop) }, select: { data: true },
      });
      pending.expiresAt = Date.now() + CACHE_MS;
      return readSnapshot(row?.data);
    }).catch(() => {
      pending.expiresAt = Date.now() + 30_000;
      return undefined;
    });
    cachedReads.set(shop, pending);
    entry = pending;
  }
  const snapshot = await entry.snapshot;
  if (snapshot && snapshot.asOf <= now && now - snapshot.asOf <= MAX_AGE_MS)
    return snapshot.pairs;
}
