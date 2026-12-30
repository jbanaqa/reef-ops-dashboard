import { prisma } from "@/lib/prisma";
import { isDealBusters, type RotationProduct } from "./collection-rotation-availability";
import { fillDealGap } from "./deal-busters-gap";
import { readRotationSalesSnapshot } from "./collection-rotation-analytics";
import { EXPOSURE_BASIS, eligibleRunOrders, loadExposureHistory } from "./collection-exposure-history";
import {
  scoreProducts,
  STRATEGY_PRESETS,
  type ProductMetric,
  type RotationStrategy,
  type RotationWeights,
} from "@/lib/collection-rotation-scoring";

type RotationConfiguration = {
  id: string;
  shopifyCollectionId: string;
  strategy: string;
  performanceWeight: number;
  exposureWeight: number;
  freshnessWeight: number;
  explorationWeight: number;
  analyticsLookbackDays: number;
  controlledTopCount: number;
  controlledBottomCount: number;
  controlledProducts: Array<{
    shopifyProductId: string;
    position: number;
    zone: string;
  }>;
};

function configuredWeights(rotation: RotationConfiguration): RotationWeights {
  const strategy = rotation.strategy as RotationStrategy;

  if (strategy !== "CUSTOM" && strategy in STRATEGY_PRESETS) {
    return STRATEGY_PRESETS[
      strategy as Exclude<RotationStrategy, "CUSTOM">
    ];
  }

  return {
    performance: rotation.performanceWeight,
    exposure: rotation.exposureWeight,
    freshness: rotation.freshnessWeight,
    exploration: rotation.explorationWeight,
  };
}

// Positions are shopper-visible ranks. A paused pin never reserves an empty slot
// or displaces another product. Re-evaluate both zones on every read.
export function applyControlledPositions(
  products: RotationProduct[],
  rankedIds: string[],
  rotation: Pick<RotationConfiguration, "controlledTopCount" | "controlledBottomCount" | "controlledProducts">
) {
  type Pin = RotationConfiguration["controlledProducts"][number];
  const byId = new Map(products.map(p => [p.id, p]));
  const unavailable = products.filter(p => p.availability !== "AVAILABLE");
  if (byId.size !== products.length || new Set(rankedIds).size !== rankedIds.length ||
      rankedIds.length + unavailable.length !== products.length ||
      rankedIds.some(id => byId.get(id)?.availability !== "AVAILABLE")) {
    throw new Error("Rotation ranks do not match eligible products.");
  }
  const used = new Set<string>();
  const placed = new Map<number, string>();
  const appliedPins: Pin[] = [];
  const skippedPins: Array<Pin & { reason: string }> = [];
  for (const zone of ["TOP", "BOTTOM"]) {
    const limit = zone === "TOP" ? rotation.controlledTopCount : rotation.controlledBottomCount;
    for (const pin of rotation.controlledProducts.filter(p => p.zone === zone)) {
      const availability = byId.get(pin.shopifyProductId)?.availability ?? "MISSING";
      const index = zone === "TOP" ? pin.position - 1 : rankedIds.length - pin.position;
      if (availability !== "AVAILABLE") {
        skippedPins.push({ ...pin, reason: availability });
      } else if (pin.position < 1 || pin.position > limit || pin.position > rankedIds.length ||
                 used.has(pin.shopifyProductId) || placed.has(index)) {
        skippedPins.push({ ...pin, reason: "OUT_OF_RANGE" });
      } else {
        used.add(pin.shopifyProductId);
        placed.set(index, pin.shopifyProductId);
        appliedPins.push(pin);
      }
    }
  }
  let cursor = 0;
  const free = rankedIds.filter(id => !used.has(id));
  const order = rankedIds.map((_, i) => placed.get(i) ?? free[cursor++]);
  return {
    targetProductIds: [...order, ...unavailable.map(p => p.id)],
    appliedPins, skippedPins,
    archivedCount: unavailable.filter(p => p.availability !== "SOLD_OUT").length,
    outOfStockCount: unavailable.filter(p => p.availability === "SOLD_OUT").length,
  };
}

export async function buildCollectionRotationPlan(input: {
  shop: string;
  products: RotationProduct[];
  rotation: RotationConfiguration;
  seed?: string;
}) {
  const { products, rotation, shop } = input;
  const weights = configuredWeights(rotation);
  const now = new Date();
  const seed = input.seed ?? `${rotation.id}:${Math.floor(now.getTime() / 14_400_000)}`;
  const inStock = products.filter(p => p.availability === "AVAILABLE");
  const [sales, history] = await Promise.all([
    weights.performance > 0 ? readRotationSalesSnapshot(shop, rotation.analyticsLookbackDays) : null,
    loadExposureHistory(prisma, shop, rotation.id, new Date(now.getTime() - 3 * 86_400_000)),
  ]);
  const runOrders = eligibleRunOrders(history, inStock.map(p => p.id));
  const rows = new Map(sales?.rows.map(row => [row.productId, row]));
  const metrics = new Map<string, ProductMetric>();
  const sources = sales ? ["SHOPIFY_REPORTS"] : [];
  const completedAt = sales?.syncedAt.toISOString() ?? null;
  for (const p of inStock) {
    const productId = String(p.legacyResourceId);
    const row = rows.get(productId);
    // An absent product in a *complete* Shopify report has zero sales.
    // Legacy fields remain in stored score history for the detail view.
    metrics.set(productId, {
      productId, sources, newestSyncAt: completedAt,
      purchases: row?.purchases ?? 0, unitsSold: row?.unitsSold ?? 0, revenue: row?.revenue ?? 0,
      availableInventory: p.onlineQuantity, hasInventoryData: true,
      priorUnitsSold: 0, hasPriorWindowData: false, hasCoverageData: false,
      currentWindowCoverage: 0, priorWindowCoverage: 0, unexplainedShrinkage: 0,
      listViews: 0, listClicks: 0, addsToCart: 0, productViews: 0,
    });
  }

  const scores = scoreProducts({
    products: inStock.map(p => ({
      id: p.id, legacyResourceId: String(p.legacyResourceId), title: p.title, createdAt: new Date(p.createdAt),
    })),
    metrics, runOrders, weights, seed, now,
    realPositions: new Map(products.map((p, i) => [p.id, i + 1])),
  });
  const positions = applyControlledPositions(products, scores.map(s => s.productId), rotation);
  let dealBustersDiscovery;
  if (isDealBusters(shop, rotation.shopifyCollectionId)) {
    const discounts = new Map<string, number>();
    for (const p of inStock) {
      if (typeof p.minimumDiscount === "number") discounts.set(p.id, p.minimumDiscount);
    }
    const { order, ...decision } = fillDealGap({
      order: positions.targetProductIds, eligibleCount: inStock.length,
      pinned: new Set(positions.appliedPins.map(p => p.shopifyProductId)),
      discounts, runOrders,
    });
    dealBustersDiscovery = {
      version: 1,
      ...decision,
      before: positions.targetProductIds.slice(0, Math.min(4,inStock.length)).map(id => ({
        productId: id, discount: discounts.get(id) ?? null,
      })),
      promotedDiscount: decision.promotedId ? discounts.get(decision.promotedId) ?? null : null,
    };
    positions.targetProductIds = order;
  }
  const ranks = new Map(positions.targetProductIds.map((id, i) => [id, i + 1]));
  for (const score of scores) score.proposedPosition = ranks.get(score.productId)!;
  scores.sort((a, b) => a.proposedPosition - b.proposedPosition);
  return {
    ...positions, seed, scores, weights, sources, strategy: rotation.strategy as RotationStrategy,
    ...(dealBustersDiscovery ? { dealBustersDiscovery } : {}),
    confidence: sales ? "MEDIUM" : "LOW",
    exposureBasis: EXPOSURE_BASIS,
    runHistoryCount: runOrders.length,
    latestSyncs: sales ? [{ source: "SHOPIFY_REPORTS", completedAt, rowCount: sales.rows.length }] : [],
  };
}
