import products from "./reefmas-products.json";
import { productCards, shortText } from "./corals-product-cards";
import type { CampaignEmailProduct, Content } from "./rules";

export const REEFMAS_PICK_COUNT = 6;
export const REEFMAS_SALE = "https://coralsanonymous.com/collections/sale";
export const REEFMAS_BUNDLE = "https://coralsanonymous.com/products/november-special-macroalgae-pack";

export type ReefmasDesign = {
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

export function normalizeReefmas(source: Content): Content {
  // Keep fixed offer artwork and destinations together. Never reselect a product
  // during preview, scheduling or delivery, even if the catalog has changed.
  const picks = productCards(source.reefmas?.products, REEFMAS_PICK_COUNT);
  if (picks.length !== REEFMAS_PICK_COUNT)
    throw new Error("Choose six different products for Reefmas picks.");
  return {
    ...reefmasCampaignTemplate.content,
    preview: shortText(source.preview, 300),
    reefmas: { products: picks, showPostalAddress: source.reefmas?.showPostalAddress !== false },
  };
}

export function validateReefmasCampaign(source: Content) {
  if (source.reefmas?.products.length !== REEFMAS_PICK_COUNT ||
    source.reefmas.products.some(p => !p.image || !p.salePrice))
    throw new Error("Choose six Reefmas picks with a photo and a price before sending.");
}
