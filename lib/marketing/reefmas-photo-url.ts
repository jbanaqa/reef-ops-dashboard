import { blackFridayShopifyPhoto } from "./black-friday-badged-photo-url";

export function reefmasPhotoUrl(base: string, source: string, discount: number, green: boolean): string {
  const image = blackFridayShopifyPhoto(source);
  if (!image || !Number.isInteger(discount) || discount < 0 || discount > 100) return "";
  const params = new URLSearchParams({ image: image.href, discount: String(discount) });
  if (green && discount) params.set("green", "1");
  return base + "/api/marketing/reefmas-deal-photo?" + params;
}
