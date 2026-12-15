import { randomInt } from "node:crypto";
import type { ReefmasEvaluation, ReefmasRules } from "./types";

export const coralsShop = "corals-anonymous.myshopify.com";

// The end is exclusive, so all of Christmas Day in Los Angeles counts.
// The worker persists its first production start once, before reading Shopify.
export const endsAt = "2026-12-26T08:00:00.000Z";
export function rulesFor(startsAt: Date): ReefmasRules {
  return { startsAt: startsAt.toISOString(), endsAt, timing: "paid", discounts: "all" };
}
export const ruleKey = JSON.stringify({ version: 1, endsAt });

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

// A human-readable reference only. It must never be accepted as payment.
export async function rewardLabel(
  row: ReefmasEvaluation, available: (label: string) => Promise<boolean>,
  draw = (limit: number) => randomInt(limit),
) {
  const reference = prefix(row.firstName).slice(0, 12) + row.rewardCents / 100 + "-";
  for (let attempt = 0; attempt < 20; attempt++) {
    const digits = attempt < 5 ? 3 : 4;
    const candidate = reference + String(draw(10 ** digits)).padStart(digits, "0");
    if (await available(candidate)) return candidate;
  }
  throw new Error("Could not reserve a unique reward reference.");
}
