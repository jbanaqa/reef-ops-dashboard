import { randomInt } from "node:crypto";
import type { ReefmasRules } from "./types";

export const coralsShop = "corals-anonymous.myshopify.com";
export const rewardTemplate = "reefmas-2026";
export const shoppingTemplate = "reefmas-2026-shop";
export type ReefmasTemplate = typeof rewardTemplate | typeof shoppingTemplate;

// The end is exclusive, so all of Christmas Day in Los Angeles counts.
// The worker persists its first production start once, before reading Shopify.
export const endsAt = "2026-12-26T08:00:00.000Z";
export function rulesFor(startsAt: Date, cartTiersFrom: Date | null): ReefmasRules {
  return { startsAt: startsAt.toISOString(), endsAt, timing: "paid", cartTiersFrom: cartTiersFrom?.toISOString() ?? null };
}
export const ruleKey = JSON.stringify({ version: 2, endsAt });

function prefix(name: string) {
  return name.normalize("NFKD").toUpperCase().replace(/[^A-Z]/g, "") || "REEF";
}

// Keep the customer-facing code under Shopify's 20-character ceiling even
// at the $100 tier. Twelve independent base-32 characters supply 60 random bits.
// Only the last four characters may leave the creation boundary.
export function redemptionCode(firstName: string, amountCents: 5000 | 10000) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const suffix = Array.from({ length: 12 }, () => alphabet[randomInt(alphabet.length)]).join("");
  return prefix(firstName).slice(0, 5) + amountCents / 100 + suffix;
}

export function automationEnabled() {
  return process.env.REEFMAS_ISSUANCE_ENABLED === "true" &&
    process.env.REEFMAS_NOTIFICATIONS_ENABLED === "true";
}
