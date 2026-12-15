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

// A human-readable reference only. It must never be accepted as payment.
export async function rewardLabel(
  row: ReefmasEvaluation, available: (label: string) => Promise<boolean>,
  draw = (limit: number) => randomInt(limit),
) {
  const name = row.firstName.normalize("NFKD").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 12);
  const prefix = (name || "REEF") + row.rewardCents / 100 + "-";
  for (let attempt = 0; attempt < 20; attempt++) {
    const digits = attempt < 5 ? 3 : 4;
    const candidate = prefix + String(draw(10 ** digits)).padStart(digits, "0");
    if (await available(candidate)) return candidate;
  }
  throw new Error("Could not reserve a unique reward reference.");
}
