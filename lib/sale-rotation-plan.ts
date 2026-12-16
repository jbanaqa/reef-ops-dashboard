export const ROTATING_DISCOUNTS = [5, 10, 15, 20] as const;
export const SALE_ROTATION_DISCOUNTS = [...ROTATING_DISCOUNTS, 40] as const;
export type SaleRotationDiscount = (typeof SALE_ROTATION_DISCOUNTS)[number];

export function isSaleRotationExcluded(product: { isGiftCard: boolean; tags: string[] }) {
  return product.isGiftCard || product.tags.some((tag) => tag.trim().toLowerCase() === "sale-rotator-exclude");
}

export type SaleRotationPlanProduct = {
  id: string;
  shopifyProductId: string;
  active: boolean;
  discountPercent?: number | null;
  twentyPercentCandidate: boolean;
  fixedInSale: boolean;
};

export type SaleRotationPlanSettings = {
  discountCount5: number;
  discountCount10: number;
  discountCount15: number;
  discountCount20: number;
};

export function shuffleValues<T>(values: T[], random: () => number = Math.random) {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

// Randomize both pools, then place one feature in each evenly sized stretch
// of the sale. Leave at least half a stretch between consecutive features.
export function mixSaleOffers<T>(features: T[], regular: T[], random: () => number = Math.random) {
  const result = shuffleValues(regular, random);
  const offers = shuffleValues(features, random);
  if (!offers.length) return result;
  const count = result.length + offers.length;
  const minDistance = Math.max(1, Math.floor(count / offers.length / 2));
  let previous = -minDistance;
  for (const [index, offer] of offers.entries()) {
    const start = Math.floor(index * count / offers.length);
    const end = Math.floor((index + 1) * count / offers.length);
    const first = Math.max(start, previous + minDistance);
    const position = first + Math.floor(random() * (end - first));
    result.splice(position, 0, offer);
    previous = position;
  }
  return result;
}

// Shopify applies each move to the result of the preceding moves. Skip
// products not yet indexed and keep non-selected records out of the shuffle.
export function saleOrderMoves(current: string[], desired: string[]) {
  const working = [...current];
  const moves: { id: string; newPosition: string }[] = [];
  let position = 0;
  for (const id of new Set(desired)) {
    const from = working.indexOf(id);
    if (from === -1) continue;
    if (from !== position) {
      working.splice(from, 1);
      working.splice(position, 0, id);
      moves.push({ id, newPosition: String(position) });
    }
    position++;
  }
  return moves;
}

export function selectHistoryAwareProducts<T extends { id: string }>(
  products: T[],
  count: number,
  lastSale: Map<string, number>,
  random: () => number = Math.random,
) {
  return products
    .map((product) => ({ product, lastSale: lastSale.get(product.id) ?? -1, tieBreaker: random() }))
    .sort((left, right) => left.lastSale - right.lastSale || left.tieBreaker - right.tieBreaker)
    .slice(0, count)
    .map((entry) => entry.product);
}

export function buildSaleSelection<T extends SaleRotationPlanProduct>(
  products: T[],
  settings: SaleRotationPlanSettings,
  lastSale: Map<string, number>,
  random: () => number = Math.random,
) {
  const fixedForty = products.filter((product) => product.active && product.discountPercent === 40);
  const active = products.filter((product) => product.active && product.discountPercent !== 40);
  const selected = new Map<string, SaleRotationDiscount>();
  fixedForty.forEach((product) => selected.set(product.id, 40));
  const fixedTwenty = active.filter((product) => product.twentyPercentCandidate && product.fixedInSale);
  if (fixedTwenty.length > settings.discountCount20) {
    throw new Error(`There are ${fixedTwenty.length} fixed 20% products, but settings provide only ${settings.discountCount20} 20% slots.`);
  }

  const rotatingTwentyCount = settings.discountCount20 - fixedTwenty.length;
  const rotatingTwentyPool = active.filter((product) => product.twentyPercentCandidate && !product.fixedInSale);
  const rotatingTwenty = selectHistoryAwareProducts(rotatingTwentyPool, rotatingTwentyCount, lastSale, random);
  // Recalculate every run without modifying the merchant's configured counts.
  const movedToFifteen = rotatingTwentyCount - rotatingTwenty.length;
  const fifteenCount = settings.discountCount15 + movedToFifteen;

  const standardPool = active.filter((product) => !product.twentyPercentCandidate);
  const standardCount = settings.discountCount5 + settings.discountCount10 + fifteenCount;
  if (standardPool.length < standardCount) {
    throw new Error(`The sale requires ${standardCount} standard products, but only ${standardPool.length} are available.`);
  }
  const randomizedStandard = shuffleValues(
    selectHistoryAwareProducts(standardPool, standardCount, lastSale, random),
    random,
  );

  let offset = 0;
  for (const [discount, count] of [
    [5, settings.discountCount5],
    [10, settings.discountCount10],
    [15, fifteenCount],
  ] as const) {
    randomizedStandard.slice(offset, offset + count).forEach((product) => selected.set(product.id, discount));
    offset += count;
  }
  fixedTwenty.forEach((product) => selected.set(product.id, 20));
  rotatingTwenty.forEach((product) => selected.set(product.id, 20));
  const regular = [...fixedTwenty, ...rotatingTwenty, ...randomizedStandard];

  return {
    selected,
    fixedForty,
    movedToFifteen,
    fixedTwenty,
    rotatingTwenty,
    randomizedStandard,
    nextSale: fixedForty.length ? mixSaleOffers(fixedForty, regular, random) : regular,
    twentyPercentProducts: [...fixedTwenty, ...rotatingTwenty],
  };
}
