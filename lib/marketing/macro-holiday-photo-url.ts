import { shopifyStorePhoto } from "./black-friday-badged-photo-url";
import { MACRO_HOLIDAY_PHOTO_PREFIX } from "./macro-holiday";

export function macroHolidayShopifyPhoto(source: string) {
  return shopifyStorePhoto(source, MACRO_HOLIDAY_PHOTO_PREFIX);
}

export function macroHolidayPhotoUrl(base: string, source: string, discount: number): string {
  const image = macroHolidayShopifyPhoto(source);
  if (!image || !Number.isInteger(discount) || discount < 1 || discount > 99) return "";
  const params = new URLSearchParams({ image: image.href, discount: String(discount) });
  return base.replace(/\/$/, "") + "/api/marketing/macro-holiday-deal-photo?" + params;
}
