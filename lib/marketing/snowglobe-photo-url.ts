import { blackFridayShopifyPhoto } from "./black-friday-badged-photo-url";

export function snowglobePhotoUrl(base: string, source: string, discount: number, right: boolean, mobile: boolean) {
  const image = blackFridayShopifyPhoto(source);
  if (!image || !Number.isInteger(discount) || discount < 0 || discount > 100) return "";
  const params = new URLSearchParams({ image: image.href, discount: String(discount) });
  if (right) params.set("right", "1");
  if (mobile) params.set("mobile", "1");
  return base + "/api/marketing/snowglobe-photo?" + params;
}
