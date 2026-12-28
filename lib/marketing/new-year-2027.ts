import artwork from "./new-year-2027-products.json";
import { productCards } from "./corals-product-cards";
import type { CampaignEmailProduct } from "./rules";

export const newYearProducts = productCards(artwork, 6);
// The hero describes the whole sale. Individual cards use their own prices.
export const newYearOffer = "Up to 80% off";
export function newYearAsset(device: "mobile" | "desktop", art: string) {
  const version = art === "hero" ? "v2" : "v1";
  return `ny27-${version}-${device}-${art}.jpg`;
}

export const newYearCollections = [
  ["corals", "Corals", "all-corals"],
  ["fish", "Fish", "fish"],
  ["inverts", "Inverts", "inverts"],
  ["anemones", "Anemones", "anemones"],
  ["macroalgae", "Macroalgae", "macroalgae-plants-and-sponges"],
  ["wysiwyg", "WYSIWYG", "wysiwyg"],
] as const;

// Each JPEG includes the badge, title and prices. Reject stale or modified
// versions rather than linking a different variant to an approved price.
export function newYearCards(products?: CampaignEmailProduct[]) {
  const seen = new Set<string>();
  const keys = ["id", "title", "url", "variantLabel", "image", "salePrice", "compareAtPrice"] as const;
  const message = "Use the six original 2027 New Year Grand Sale products. The prices and discounts are part of the artwork.";
  if (!Array.isArray(products) || products.length !== 6) throw new Error(message);
  return products.map((product, slot) => {
    const original = artwork.findIndex(card => card.id === product?.id);
    const card = artwork[original];
    if (!card || seen.has(card.id) || keys.some(k => card[k] !== product[k]))
      throw new Error(message);
    seen.add(card.id);
    return { ...card, art: cardName(original, slot) };
  });
}

// Both columns have their own gutters. Different rows use different parts
// of the sky backdrop, so each approved placement has its own export.
function cardName(original: number, slot: number) {
  return artwork[original].art + (slot === original ? "" : "-slot" + (slot + 1));
}

const artNames = [
  "hero", "shop", "collections", "wave",
  ...newYearCollections.map(([art]) => art),
  ...artwork.flatMap((_, original) => artwork.map((_, slot) => cardName(original, slot))),
];
export const newYearFiles = new Set(
  (["desktop", "mobile"] as const).flatMap(device => [
    // Keep old, immutable URLs available to previously delivered messages.
    `ny27-v1-${device}-hero.jpg`,
    ...artNames.map(art => newYearAsset(device, art)),
  ]),
);
