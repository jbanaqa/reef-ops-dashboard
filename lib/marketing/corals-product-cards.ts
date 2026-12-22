import type { CampaignEmailProduct } from "./rules";

export function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

export function shortText(value: unknown, limit: number) {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

function httpsUrl(value: unknown, message: string) {
  const raw = shortText(value, 501);
  let url: URL;
  try { url = new URL(raw); }
  catch { throw new Error(message); }
  if (url.protocol !== "https:" || url.username || url.password || url.href.length > 500)
    throw new Error(message);
  return url;
}

export function shopUrl(value: unknown, path?: RegExp) {
  const message = path?.source.includes("collections")
    ? "Use a Corals Anonymous collection URL for the section link."
    : "Use a Corals Anonymous storefront URL.";
  const url = httpsUrl(value, message);
  if (!["coralsanonymous.com", "www.coralsanonymous.com"].includes(url.host) || (path && !path.test(url.pathname)))
    throw new Error(message);
  return url.href;
}

export function productCards(value: unknown, limit: number) {
  if (!Array.isArray(value)) return [];
  if (value.length > limit) throw new Error(`Choose up to ${limit} products for this section.`);
  const seen = new Set<string>();
  const cards: CampaignEmailProduct[] = [];
  for (const data of value) {
    const item = record(data);
    const title = shortText(item.title, 200);
    if (!title) throw new Error("Every selected product needs a name.");
    const url = shopUrl(item.url, /^\/products\/[a-z0-9-]+\/?$/i);
    const handle = new URL(url).pathname.split("/")[2].toLowerCase();
    if (seen.has(handle)) continue;
    seen.add(handle);
    cards.push({
      id: shortText(item.id, 100) || handle,
      title,
      url,
      ...(typeof item.stockQuantity === "number" && Number.isSafeInteger(item.stockQuantity) && item.stockQuantity > 0
        ? { stockQuantity: item.stockQuantity } : {}),
      ...(item.variantLabel ? { variantLabel: shortText(item.variantLabel, 100) } : {}),
      ...(item.image ? { image: httpsUrl(item.image, "Use an HTTPS product image URL.").href } : {}),
      ...(item.salePrice ? { salePrice: shortText(item.salePrice, 80) } : {}),
      ...(item.compareAtPrice ? { compareAtPrice: shortText(item.compareAtPrice, 80) } : {}),
      ...(item.button ? { button: shortText(item.button, 80) } : {}),
      ...(item.showSalePrice === false ? { showSalePrice: false } : {}),
      ...(item.showCompareAtPrice === false ? { showCompareAtPrice: false } : {}),
      ...(item.showButton === false ? { showButton: false } : {}),
    });
  }
  return cards;
}
