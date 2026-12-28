import { MACROALGAE_STOREFRONT as store } from "./macro-black-friday";
import { MACRO_HOLIDAY_PHOTO_PREFIX, MACRO_HOLIDAY_SALE } from "./macro-holiday";
import type { CampaignEmailProduct, Content } from "./rules";

export type MacroNewYearDesign = {
  products: CampaignEmailProduct[];
  showPostalAddress: boolean;
};

// The catalog thumbnail is only for the editor. Both inbox sizes carry the
// original photo, description and prices in a single linked panel.
const cards = [
  {
    id: "49716873462019", title: "Red Ribbon", variantLabel: "Full Starter Plant",
    handle: "red-plastic-macroalgae-1", art: "ribbon",
    thumbnail: "hf_20260927_214217_cc774a80-8d00-4572-87d8-e65e673dc44f.png?v=1790546184",
    salePrice: "$33.24", compareAtPrice: "$34.99",
    description: "Broad burgundy blades stand out against pale rock and fine green fronds.",
  },
  {
    id: "47819126538499", title: "Long Reef Grass", variantLabel: "Small Rock Colony",
    handle: "long-reef-grass-macroalgae", art: "grass",
    thumbnail: "hf_20260821_192506_f026b2f6-01d4-4d67-9839-f141690ae724.png?v=1787340499",
    salePrice: "$73.79", compareAtPrice: "$81.99",
    description: "Fine green blades sway in the current. Give them room to move behind a low rock ledge.",
  },
  {
    id: "47833185812739", title: "Pom Pom", variantLabel: "Golf Ball Size 1.5″",
    handle: "pom-pom-macroalgae", art: "pom",
    thumbnail: "hf_20260821_215539_10e2f444-f04c-48ae-9c97-f35422e5932e-2.jpg?v=1787349630",
    salePrice: "$13.79", compareAtPrice: "$22.99",
    description: "Tuck a small clump below taller fronds. Its ruffled branches grow into a soft, rounded mound.",
  },
].map(({ thumbnail, handle, art, description, ...pick }) => ({
  art, description,
  product: {
    ...pick,
    url: store + "/products/" + handle + "?variant=" + pick.id,
    image: MACRO_HOLIDAY_PHOTO_PREFIX + "files/" + thumbnail + "&width=100",
  },
}));

export const macroNewYearCampaignTemplate = {
  key: "macro-new-year-2027",
  name: "New Year Sale 2027",
  subject: "Grow something new this year | Up to 55% off",
  content: {
    layout: "macro-new-year",
    template: "campaign-sale",
    heading: "Grow something new.",
    body: "Start with our New Year deals on macroalgae.",
    preview: "Get up to 55% off on qualifying $1,000+ orders. Explore our farm favorites.",
    button: "Shop the sale",
    url: MACRO_HOLIDAY_SALE,
    macroNewYear: { products: cards.map(({ product }) => ({ ...product })), showPostalAddress: false } as MacroNewYearDesign,
  } satisfies Content,
};

export function macroNewYearPicks(source: Content) {
  const picks = source.macroNewYear?.products;
  const message = "Use each of the three New Year Sale products once. The prices and photos are part of the artwork.";
  if (!Array.isArray(picks) || picks.length !== cards.length) throw new Error(message);
  const remaining = new Map(cards.map(card => [card.product.id, card]));
  return picks.map(pick => {
    const card = remaining.get(pick?.id);
    if (!card || Object.entries(card.product).some(([key, value]) => pick[key as keyof CampaignEmailProduct] !== value))
      throw new Error(message);
    remaining.delete(pick.id);
    return card;
  });
}

export function normalizeMacroNewYear(source: Content): Content {
  return {
    ...macroNewYearCampaignTemplate.content,
    preview: typeof source.preview === "string" ? source.preview.trim().slice(0, 300) : "",
    macroNewYear: {
      products: macroNewYearPicks(source).map(({ product }) => ({ ...product })),
      showPostalAddress: source.macroNewYear?.showPostalAddress === true,
    },
  };
}

export const macroNewYearCollections = [
  ["fish", "Saltwater Fish", "saltwater-fish"],
  ["corals", "Corals", "corals"],
  ["anemones", "Anemones", "anemones"],
  ["invertebrates", "Invertebrates", "decorative-invertebrates"],
] as const;

const png = new Set(["mast", "favorites", "shop", "collections", "farm", "contact", "shipping", "unsubscribe"]);
export function macroNewYearAsset(device: "mobile" | "desktop", art: string) {
  return "maf-ny27-v1-" + device + "-" + art + (png.has(art) ? ".png" : ".jpg");
}

export const macroNewYearFiles = (["mobile", "desktop"] as const).flatMap(device => [
  ...png, "hero", ...macroNewYearCollections.map(([art]) => art),
  ...cards.flatMap(({ art }) => [art + "-left", art + "-right"]),
].map(art => macroNewYearAsset(device, art)));