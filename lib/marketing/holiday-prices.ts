import type { CampaignEmailProduct } from "./rules";

// Compare the prices captured for this variant. A checkout-only code does
// not lower the displayed Shopify price and should not affect this badge.
export function cents(price?: string) {
  if (!price || !/^\$(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{2})?$/.test(price)) return 0;
  const [units, fraction = "00"] = price.slice(1).replaceAll(",", "").split(".");
  const value = Number(units + fraction);
  return Number.isSafeInteger(value) ? value : 0;
}

export function holidayDiscountPercent(p: CampaignEmailProduct) {
  const current = cents(p.salePrice);
  const original = cents(p.compareAtPrice);
  if (!current || current >= original) return 0;
  return Math.min(99, Math.round((original - current) * 100 / original));
}
