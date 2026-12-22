import { blackFridayShopifyPhoto } from "./black-friday-badged-photo-url";
import { holidayDiscountPercent } from "./holiday-prices";
import type { CampaignEmailProduct } from "./rules";

export function lastCallPhotoUrl(base: string, p: CampaignEmailProduct, square: boolean): string {
  const image = blackFridayShopifyPhoto(p.image || "");
  if (!image) return "";
  const params = new URLSearchParams({
    image: image.href,
    discount: String(holidayDiscountPercent(p)),
    shape: square ? "square" : "grid",
  });
  return base.replace(/\/$/, "") + "/api/marketing/last-call-photo?" + params;
}
