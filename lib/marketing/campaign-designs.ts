import type { MarketingBrand } from "./brands";
import type { Content } from "./rules";
import { validateBlackFridayCampaign } from "./black-friday";
import { validateReefmasCampaign } from "./reefmas";
import { validateMacroHolidayCampaign } from "./macro-holiday";
import { macroNewYearPicks } from "./macro-new-year";

// These presets have their own artwork, links and footer, independent of shared flow branding.
export function campaignDesignBrand(layout: unknown): MarketingBrand | undefined {
  if (layout === "black-friday" || layout === "reefmas") return "corals-anonymous";
  if (layout === "macro-black-friday" || layout === "macro-holiday" || layout === "macro-new-year") return "macroalgae-farms";
}

export function validateCampaignDesign(source: Content) {
  if (source.layout === "reefmas") validateReefmasCampaign(source);
  else if (source.layout === "macro-holiday") validateMacroHolidayCampaign(source);
  else if (source.layout === "macro-new-year") macroNewYearPicks(source);
  else validateBlackFridayCampaign(source);
}

export function validateCampaignEmailSize(html: string) {
  // Leave space for the sender's link rewriting below the inbox clipping limit.
  if (new TextEncoder().encode(html).length > 90 * 1024)
    throw new Error("This email is too long. Remove some products or collection sections before sending.");
}
