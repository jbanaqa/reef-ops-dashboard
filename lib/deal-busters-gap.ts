type DealGapInput = {
  order: string[];
  eligibleCount: number;
  pinned: Set<string>;
  discounts: Map<string, number>;
  runOrders: string[][];
};

type DealGapResult = {
  order: string[];
  reason: string;
  fromRank: number | null;
  promotedId: string | null;
};

// After scoring and pinning, only the fourth visible slot may be exchanged.
// The caller supplies eligible products first and recent runs newest first.
export function fillDealGap(input: DealGapInput): DealGapResult {
  const { eligibleCount, pinned, discounts, runOrders } = input;
  const order = input.order.slice();
  const skip = (reason: string): DealGapResult => ({ order, reason, fromRank: null, promotedId: null });
  if (!Number.isInteger(eligibleCount) || eligibleCount < 0 || eligibleCount > order.length ||
      new Set(order).size !== order.length) return skip("invalid-order");
  if (eligibleCount < 4) return skip("short-list");

  // Unknown pricing cannot establish that a deal is missing. Zero is a
  // known full-price product and is distinct from a missing discount.
  for (const id of order.slice(0, 4)) {
    const pct = discounts.get(id);
    if (pct === undefined || !Number.isInteger(pct) || pct < 0 || pct > 100) return skip("unknown-discount");
    if (pct >= 50) return skip("already-covered");
  }
  const incumbent = order[3];
  if (pinned.has(incumbent)) return skip("pinned");
  if (eligibleCount < 13) return skip("short-list");

  const seen = new Map<string, number>();
  for (const run of runOrders.slice(0, 6)) {
    for (const id of new Set(run.slice(0, 12))) seen.set(id, (seen.get(id) ?? 0) + 1);
  }

  // Strict comparison keeps the higher-ranked candidate on ties and
  // prevents replacing the incumbent with an equally exposed product.
  let fewest = seen.get(incumbent) ?? 0;
  let best = -1;
  for (let i = 12; i < Math.min(eligibleCount, 36) && fewest > 0; i++) {
    const id = order[i];
    const pct = discounts.get(id);
    if (pinned.has(id) || pct === undefined || !Number.isInteger(pct) || pct < 50 || pct > 100) continue;
    const count = seen.get(id) ?? 0;
    if (count < fewest) {
      best = i;
      fewest = count;
    }
  }
  if (best < 0) return skip("no-candidate");

  const promotedId = order[best];
  order[3] = promotedId;
  order[best] = incumbent;
  return { order, reason: "promoted", fromRank: best + 1, promotedId };
}
