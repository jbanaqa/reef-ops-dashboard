import type { PrismaClient } from "../../app/generated/prisma/client";
import { coralsShop as shop, ruleKey, rulesFor } from "./program";
import type { ReefmasReport, ReefmasRow } from "./types";

export async function readReefmasReport(db: PrismaClient, now = new Date()): Promise<ReefmasReport> {
  const [state, records] = await db.$transaction([
    db.reefmasSync.findUnique({ where: { shop } }),
    db.reefmasReward.findMany({
      where: { shop },
      orderBy: [{ createdAt: "desc" }, { orderId: "desc" }],
    }),
  ], { isolationLevel: "RepeatableRead" });
  const rules = rulesFor(state?.startsAt ?? now, state?.cartTiersFrom ?? null);
  // The dashboard can deploy before the scheduler. Keep the existing ledger
  // visible under its original terms until the first cart-tier scan starts.
  const current = state?.ruleKey === ruleKey || (!!state && !state.cartTiersFrom &&
    state.ruleKey === JSON.stringify({ version: 1, endsAt: rules.endsAt }));
  const complete = current && state.lastSyncAt;
  const staleAfter = now.getTime() > Date.parse(rules.endsAt) + 86_400_000 ? 26 * 60 : 20;
  const stale = complete && now.getTime() - complete.getTime() > staleAfter * 60_000;
  const warnings = [
    state?.automationError,
    state?.error || (stale && "Shopify data may be out of date. Check the scheduled worker."),
    (!complete || state?.until) && "The order scan is incomplete. Totals may change.",
    !state && "Waiting for the first scheduled Shopify scan. Earlier orders will stay outside this report.",
  ].filter(Boolean);
  const rows: ReefmasRow[] = current ? records.filter(r => r.createdAt >= state.startsAt && r.createdAt.getTime() < Date.parse(rules.endsAt)).map(record => {
    const beforeActivation = state.liveFrom && record.createdAt < state.liveFrom &&
      record.issuance === "none" && record.status === "eligible";
    // Legacy pending/sending rows may already have triggered Shopify's email on creation.
    const notification = record.notification === "none" || record.notification === "shopify" || record.notification === "accepted"
      ? record.notification : "uncertain";
    const hold = record.reviewHold || (beforeActivation ? "Before automatic issuance. Review separately."
      : notification === "uncertain" ? "Check the gift card timeline in Shopify. Reef Ops won’t resend the email." : null);
    return {
      orderId: record.orderId, orderName: record.orderName,
      orderUrl: "https://admin.shopify.com/store/corals-anonymous/orders/" + encodeURIComponent(record.orderId.split("/").pop()!),
      firstName: record.firstName, email: record.email, createdAt: record.createdAt.toISOString(),
      updatedAt: record.orderUpdatedAt.toISOString(), paidAt: record.paidAt?.toISOString() ?? null,
      readyAt: record.readyAt?.toISOString() ?? null, subtotalCents: record.subtotalCents,
      rewardCents: record.rewardCents as ReefmasRow["rewardCents"],
      status: hold ? "review" : record.status as ReefmasRow["status"],
      reason: hold ?? record.reason, issuedAt: record.issuedAt?.toISOString() ?? null,
      issuedCents: record.issuedCents,
      lastCharacters: record.issuance === "issued" && record.lastCharacters && /^[A-Z0-9]{4}$/.test(record.lastCharacters)
        ? record.lastCharacters : null,
      notification,
      notifiedAt: notification === "accepted" ? record.notifiedAt?.toISOString() ?? null : null,
      issuance: record.issuance === "issuing" && (!record.claimedAt ||
        record.claimedAt.getTime() < now.getTime() - 10 * 60_000) ? "uncertain" : record.issuance as ReefmasRow["issuance"],
    };
  }) : [];
  return {
    rules, mode: current && state.liveFrom ? "live" : "simulation",
    liveFrom: state?.liveFrom?.toISOString() ?? null, windowConfirmed: !!state,
    lastSyncAt: complete ? complete.toISOString() : null,
    pendingSync: !complete || !!state?.until || !!stale, warning: warnings.join(" ") || null, rows,
  };
}
