import { shop, type Tx } from "./store";

// A reversible email-only hold. Consent, suppressions and Shopify membership
// have their own lifecycles and must never be rewritten by this review.
export const MARKETING_REVIEW_HOLD = "Marketing email paused for signup review";

export async function isMarketingEmailHeld(tx: Tx, profileId: string) {
  const row = await tx.marketingResource.findUnique({
    where: { shop_kind_key: { shop: shop(), kind: "MARKETING_REVIEW", key: profileId } },
    select: { enabled: true },
  });
  return row?.enabled === true;
}

// A single indexed join keeps review recipients from consuming batch slots
// or preparing coupons. Already-held mail is never released or overwritten.
export async function holdReviewQueue(tx: Tx, onlyMessageId?: string) {
  return tx.$executeRaw`
    UPDATE "MarketingMessage" m
    SET status = 'HELD', error = ${MARKETING_REVIEW_HOLD}, "updatedAt" = NOW()
    FROM "MarketingResource" r
    WHERE m.shop = ${shop()} AND m.status = 'PENDING' AND m.channel = 'EMAIL'
      AND m."flowKey" IS DISTINCT FROM 'low-stock'
      AND (${onlyMessageId || null}::text IS NULL OR m.id = ${onlyMessageId || null})
      AND r.shop = m.shop AND r.kind = 'MARKETING_REVIEW'
      AND r.key = m."profileId" AND r.enabled`;
}

// A review may begin after candidate selection, or even during preparation.
export async function holdForReview(tx: Tx, message: {
  id: string; profileId: string; channel: string; flowKey: string | null;
}) {
  if (message.channel !== "EMAIL" || message.flowKey === "low-stock" ||
      !await isMarketingEmailHeld(tx, message.profileId)) return false;
  await tx.marketingMessage.update({
    where: { id: message.id },
    data: { status: "HELD", error: MARKETING_REVIEW_HOLD },
  });
  return true;
}
