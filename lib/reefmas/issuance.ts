import type { PrismaClient } from "../../app/generated/prisma/client";
import { getShopifyShopDomain } from "../shopify";
import { evaluateReefmasOrder } from "./eligibility";
import { readReefmasOrder } from "./orders";
import { coralsShop as shop, ruleKey, rulesFor } from "./program";

type IssueRequest = { orderId: string; customerId: string; label: string; amountCents: 5000 | 10000 };
type Confirmation = { giftCardId: string; customerId: string; currency: string; amountCents: number };

// No live issuer, API action or scheduled invocation in the simulation release.
// The boundary deliberately accepts only a confirmation, never a bearer code.
// A future issuer must verify existing manual cards before supplying this adapter.
export async function issueOnce(
  db: PrismaClient, orderId: string, issue: (request: IssueRequest) => Promise<Confirmation>,
  { now = new Date(), read = readReefmasOrder }: { now?: Date; read?: typeof readReefmasOrder } = {},
) {
  if (getShopifyShopDomain().toLowerCase() !== shop) return "blocked";
  const state = await db.reefmasSync.findUnique({ where: { shop } });
  if (!state || state.ruleKey !== ruleKey || state.error || !state.lastSyncAt || state.until) return "blocked";
  const row = await db.reefmasReward.findUnique({ where: { shop_orderId: { shop, orderId } } });
  if (!row?.label || row.issuance !== "none" || row.status !== "eligible") return "blocked";
  const order = await read(orderId);
  if (!order || order.id !== orderId) return "blocked";
  const fresh = evaluateReefmasOrder(order, rulesFor(state.startsAt), now);
  if (fresh.status !== "eligible" || !fresh.rewardCents || !fresh.customerId ||
    fresh.rewardCents !== row.rewardCents || fresh.customerId !== row.customerId ||
    fresh.email !== row.email || fresh.subtotalCents !== row.subtotalCents ||
    Date.parse(fresh.updatedAt) !== row.orderUpdatedAt.getTime()) return "blocked";

  const claim = await db.reefmasReward.updateMany({
    where: { shop, orderId, issuance: "none", giftCardId: null, status: "eligible",
      orderUpdatedAt: row.orderUpdatedAt, rewardCents: fresh.rewardCents,
      customerId: fresh.customerId, email: fresh.email, label: row.label },
    data: { issuance: "issuing", claimedAt: now },
  });
  if (claim.count !== 1) return "blocked";
  // An interrupted process leaves an outstanding claim. Never retry an
  // ambiguous creation, including timeouts and failure to persist the result.
  const where = { shop, orderId, issuance: "issuing", claimedAt: now };
  try {
    const result = await issue({
      orderId, customerId: fresh.customerId, label: row.label, amountCents: fresh.rewardCents,
    });
    if (result.customerId === fresh.customerId && result.amountCents === fresh.rewardCents &&
        result.currency === "USD" && /^gid:\/\/shopify\/GiftCard\/[1-9]\d*$/.test(result.giftCardId)) {
      const saved = await db.reefmasReward.updateMany({ where, data: {
        issuance: "issued", issuedAt: now, issuedCents: fresh.rewardCents, giftCardId: result.giftCardId,
      } });
      if (saved.count === 1) return "issued";
    }
  } catch {
    // Never log a provider error that might include sensitive payment details.
  }
  await db.reefmasReward.updateMany({ where, data: { issuance: "uncertain" } });
  return "uncertain";
}
