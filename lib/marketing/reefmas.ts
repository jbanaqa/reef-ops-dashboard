import snowglobeProducts from "./snowglobe-products.json";
import lastCallProducts from "./last-call-products.json";
import { newYearCards, newYearOffer, newYearProducts } from "./new-year-2027";
import { blackFridayShopifyPhoto } from "./black-friday-badged-photo-url";
import { cents } from "./holiday-prices";
import products from "./reefmas-products.json";
import { productCards, shortText } from "./corals-product-cards";
import type { CampaignEmailProduct, Content } from "./rules";

export const SNOWGLOBE_PICK_COUNT = 3;
export const REEFMAS_PICK_COUNT = 6;
export const REEFMAS_SALE = "https://coralsanonymous.com/collections/sale";
export const REEFMAS_BUNDLE = "https://coralsanonymous.com/products/november-special-macroalgae-pack";

export type ReefmasDesign = {
  edition?: "snowglobe" | "last-call" | "new-year-2027";
  products: CampaignEmailProduct[];
  showPostalAddress?: boolean;
};

export const reefmasCampaignTemplate = {
  key: "corals-mega-reefmas",
  name: "Mega Reefmas Sale",
  subject: "Mega Reefmas Sale 🎄 Up to 75% off + gift card rewards",
  content: {
    layout: "reefmas",
    template: "campaign-sale",
    heading: "Mega Reefmas Sale",
    body: "Up to 75% off, gift card rewards and an exclusive red and green macroalgae pack.",
    preview: "Get a $50 gift card at $500 or a $100 gift card at $1,000 for a future purchase.",
    button: "Shop all deals",
    url: REEFMAS_SALE,
    reefmas: { products, showPostalAddress: true } as ReefmasDesign,
  } satisfies Content,
};

export const snowglobeCampaignTemplate = {
  key: "corals-reefmas-best-sellers",
  name: "Reefmas Best Sellers",
  subject: "Reefmas Best Sellers ❄️ Up to 75% off + gift card rewards",
  content: {
    layout: "reefmas",
    template: "campaign-sale",
    heading: "Reefmas Best Sellers",
    body: "Shop Reefmas best sellers and earn a $50 or $100 gift card on qualifying orders.",
    preview: "Take an extra 20% off WYSIWYG and macroalgae with DECKMYTANK.",
    button: "Shop all deals",
    url: REEFMAS_SALE,
    reefmas: { edition: "snowglobe", products: snowglobeProducts, showPostalAddress: false } as ReefmasDesign,
  } satisfies Content,
};

export const lastCallCampaignTemplate = {
  key: "corals-reefmas-last-call",
  name: "Last Call for Reefmas",
  subject: "🎄 Don’t Let These Reefmas Deals Get Away!",
  content: {
    layout: "reefmas",
    template: "campaign-sale",
    heading: "Last Call for Reefmas",
    body: "Reefmas deals change after Dec 25. Take one more look at your reef wish list.",
    preview: "Still eyeing that coral? Reefmas deals change after Dec 25.",
    button: "Shop all Reefmas deals",
    url: REEFMAS_SALE,
    reefmas: { edition: "last-call", products: lastCallProducts, showPostalAddress: true } as ReefmasDesign,
  } satisfies Content,
};

export const newYearCampaignTemplate = {
  key: "corals-new-year-grand-sale-2027",
  name: "2027 New Year Grand Sale",
  subject: `New Year Grand Sale | ${newYearOffer}`,
  content: {
    layout: "reefmas",
    template: "campaign-sale",
    heading: "2027 New Year Grand Sale",
    body: `${newYearOffer}. Shop six picks at $30 or less.`,
    preview: "Six picks at $30 or less, including the Starry Night Tube Anemone and Red and White Coco Worm.",
    button: "Shop all deals",
    url: REEFMAS_SALE,
    reefmas: { edition: "new-year-2027", products: newYearProducts, showPostalAddress: true } as ReefmasDesign,
  } satisfies Content,
};

export function normalizeReefmas(source: Content): Content {
  // Older campaigns have no edition. Never infer the design from the number of
  // products or silently replace saved picks when the catalog changes.
  const design = source.reefmas;
  if (design?.edition === "new-year-2027") {
    const products = productCards(newYearCards(design.products), REEFMAS_PICK_COUNT);
    return {
      ...newYearCampaignTemplate.content,
      preview: shortText(source.preview, 300),
      reefmas: { edition: "new-year-2027", products, showPostalAddress: design.showPostalAddress !== false },
    };
  }
  const snow = design?.edition === "snowglobe";
  const lastCall = design?.edition === "last-call";
  const count = snow ? SNOWGLOBE_PICK_COUNT : REEFMAS_PICK_COUNT;
  const picks = productCards(design?.products, count);
  if (picks.length !== count)
    throw new Error(snow ? "Choose three different Reefmas Best Sellers." : "Choose six different products for Reefmas picks.");
  if (snow && picks.some(p => !blackFridayShopifyPhoto(p.image || "") || !cents(p.salePrice)))
    throw new Error("Choose three Best Sellers with a Corals Anonymous Shopify photo and a price.");
  if (lastCall) {
    for (const pick of picks) {
      const ids = new URL(pick.url).searchParams.getAll("variant");
      if (ids.length !== 1 || !/^\d+$/.test(ids[0]) || pick.id !== "gid://shopify/ProductVariant/" + ids[0])
        throw new Error("Choose a matching Shopify variant for each Last Call for Reefmas product.");
      if (!blackFridayShopifyPhoto(pick.image || "") || !cents(pick.salePrice))
        throw new Error("Each Last Call for Reefmas product needs a Corals Anonymous Shopify photo and a price.");
    }
  }
  const preset = lastCall ? lastCallCampaignTemplate : snow ? snowglobeCampaignTemplate : reefmasCampaignTemplate;
  return {
    ...preset.content,
    preview: shortText(source.preview, 300),
    reefmas: {
      ...preset.content.reefmas,
      products: picks,
      showPostalAddress: snow ? design?.showPostalAddress === true : design?.showPostalAddress !== false,
    },
  };
}

export function validateReefmasCampaign(source: Content) {
  if (source.reefmas?.edition === "new-year-2027") {
    newYearCards(source.reefmas.products);
    return;
  }
  const snow = source.reefmas?.edition === "snowglobe";
  if (source.reefmas?.products.length !== (snow ? SNOWGLOBE_PICK_COUNT : REEFMAS_PICK_COUNT) ||
    source.reefmas.products.some(p => !p.image || !p.salePrice))
    throw new Error(snow ? "Choose three Reefmas Best Sellers with a photo and a price before sending." :
      "Choose six Reefmas picks with a photo and a price before sending.");
}
