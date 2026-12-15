import defaults from "./macro-holiday-products.json";
import { MACROALGAE_STOREFRONT, macroProductCards } from "./macro-black-friday";
import type { CampaignEmailProduct, Content } from "./rules";

export const MACRO_HOLIDAY_TITLE_LIMIT = 60;
export const MACRO_HOLIDAY_PICK_COUNT = 3;
export const MACRO_HOLIDAY_EXPANDED_COUNT = 2 * MACRO_HOLIDAY_PICK_COUNT;
export const MACRO_HOLIDAY_PHOTO_PREFIX = "https://cdn.shopify.com/s/files/1/0667/7151/7699/";
export const MACRO_HOLIDAY_SALE = MACROALGAE_STOREFRONT + "/collections/weekly-sale";
export const MACRO_HOLIDAY_ALGAE = MACROALGAE_STOREFRONT + "/collections/all-macroalgae";
export const MACRO_HOLIDAY_HERO = defaults.hero satisfies CampaignEmailProduct;

// Compare the prices captured for this variant. A checkout-only code does
// not lower the displayed Shopify price and should not affect this badge.
function cents(price?: string) {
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

export type MacroHolidaySection = {
  title: string;
  products: CampaignEmailProduct[];
};

export type MacroHolidayDesign = {
  sections: MacroHolidaySection[];
  showPostalAddress?: boolean;
};

export const macroHolidayCampaignTemplate = {
  key: "macro-holiday-sale",
  name: "Holiday Sale",
  subject: "Holiday Sale at Macroalgae Farms · Up to 40% off",
  content: {
    layout: "macro-holiday",
    template: "campaign-sale",
    heading: "Holiday Sale",
    body: "Up to 40% off select reef favorites.",
    preview: "Take an extra 15% off all macroalgae with MERRYMACRO through Dec 25.",
    button: "Shop the sale",
    url: MACRO_HOLIDAY_SALE,
    macroHoliday: { sections: defaults.sections, showPostalAddress: true } as MacroHolidayDesign,
  } satisfies Content,
};

// Only retire the exact old preset label. Preserve merchant edits, including
// their own variant descriptions, when opening a draft in the editor.
export function holidaySectionLabels(section: MacroHolidaySection): MacroHolidaySection {
  const products = section.products.map(p => {
    if (p.title !== "Flying Flame" || p.variantLabel !== "Scallop · expert care" ||
        !/^https:\/\/(?:www\.)?macroalgaefarms\.com\/products\/flying-flame-scallop\/?(?:\?|$)/i.test(p.url))
      return p;
    const updated = { ...p, title: "Flying Flame Scallop" };
    delete updated.variantLabel;
    return updated;
  });
  return { ...section, products };
}

// Keep the chosen Shopify variant, image and price together. An incomplete row
// must not fall back to the original product or change after scheduling.
function holidaySections(value: MacroHolidayDesign | undefined): MacroHolidaySection[] {
  if (!Array.isArray(value?.sections) || value.sections.length !== defaults.sections.length)
    throw new Error("Keep both product sections in the Holiday Sale email.");
  const seen = new Set([MACRO_HOLIDAY_HERO.id]);
  return value.sections.map((section, index) => {
    const title = typeof section?.title === "string" ? section.title.trim() : "";
    if (!title || title.length > MACRO_HOLIDAY_TITLE_LIMIT)
      throw new Error(`Enter a section ${index + 1} title of 1–${MACRO_HOLIDAY_TITLE_LIMIT} characters.`);
    // Keep a saved three-card selection intact, even when opening old drafts.
    const limit = index === 0 ? MACRO_HOLIDAY_EXPANDED_COUNT : MACRO_HOLIDAY_PICK_COUNT;
    const products = macroProductCards(section.products, limit);
    if ((products.length !== MACRO_HOLIDAY_PICK_COUNT && products.length !== limit) ||
        products.length !== section.products.length)
      throw new Error(index === 0 ? "Choose three or six different products for section 1."
        : "Choose three different products for section 2.");
    for (const product of products) {
      const url = new URL(product.url);
      const handle = url.pathname.split("/")[2].toLowerCase();
      if (seen.has(handle))
        throw new Error("Choose different products across both sections. Red Fern already appears on the cover.");
      seen.add(handle);
      if (!/^\?variant=\d+$/.test(url.search) || url.hash)
        throw new Error("Choose a Shopify variant for each Holiday Sale product.");
      if (!product.image?.startsWith(MACRO_HOLIDAY_PHOTO_PREFIX) || !product.salePrice)
        throw new Error("Choose Holiday Sale products with a Macroalgae Farms photo and a price.");
    }
    return holidaySectionLabels({ title, products });
  });
}

export function normalizeMacroHoliday(source: Content): Content {
  return {
    ...macroHolidayCampaignTemplate.content,
    preview: typeof source.preview === "string" ? source.preview.trim().slice(0, 300) : "",
    macroHoliday: {
      sections: holidaySections(source.macroHoliday),
      showPostalAddress: source.macroHoliday?.showPostalAddress !== false,
    },
  };
}

export function validateMacroHolidayCampaign(source: Content) {
  holidaySections(source.macroHoliday);
}
