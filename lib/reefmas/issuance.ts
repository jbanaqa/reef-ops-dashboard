import type { PrismaClient, ReefmasReward } from "../../app/generated/prisma/client";
import { getShopifyShopDomain } from "../shopify";
import { inspectReefmasCards, readReefmasCard } from "./card-check";
import { allowReefmasShopping } from "./consent";
import { evaluateReefmasOrder } from "./eligibility";
import { createReefmasCard, readReefmasAccess } from "./gift-card";
import { requestReefmasNotification } from "./notification";
import { readReefmasOrder } from "./orders";
import { automationEnabled, coralsShop as shop, endsAt, redemptionCode, rewardTemplate, ruleKey, rulesFor, shoppingTemplate } from "./program";

const provider = {
  read: readReefmasOrder, access: readReefmasAccess, inspect: inspectReefmasCards,
  create: createReefmasCard, verify: readReefmasCard, notify: requestReefmasNotification,
  clock: () => new Date(),
};
type Provider = typeof provider;
const freshness = 15 * 60_000;

function available() {
  return automationEnabled() && getShopifyShopDomain().toLowerCase() === shop;
}

async function hold(db: PrismaClient, row: ReefmasReward, reason: string) {
  await db.reefmasReward.updateMany({
    where: { shop, orderId: row.orderId, issuance: row.issuance, notification: row.notification,
      reviewHold: null, orderUpdatedAt: row.orderUpdatedAt },
    data: { reviewHold: reason },
  });
}

// The order and eligibility must still agree with the snapshot. Any order edit
// waits for the next scheduled scan, even if the tier would stay the same.
async function matchingOrder(row: ReefmasReward, liveFrom: Date, api: Provider) {
  const order = await api.read(row.orderId);
  if (!order || order.id !== row.orderId) return null;
  const fresh = evaluateReefmasOrder(order, rulesFor(liveFrom), api.clock());
  const unchanged = fresh.status === "eligible" && fresh.rewardCents === row.rewardCents &&
    fresh.customerId === row.customerId && fresh.email === row.email &&
    fresh.subtotalCents === row.subtotalCents && Date.parse(fresh.createdAt) === row.createdAt.getTime() &&
    Date.parse(fresh.updatedAt) === row.orderUpdatedAt.getTime();
  return unchanged ? order : null;
}

// Recheck the activation boundary and the most recent completed scan under a
// row lock after external reads. No Shopify call runs inside the transaction.
async function claim(db: PrismaClient, row: ReefmasReward, liveFrom: Date, at: Date, notify: boolean) {
  if (!available() || row.createdAt < liveFrom || row.createdAt.getTime() >= Date.parse(endsAt)) return false;
  return db.$transaction(async tx => {
    const locked = await tx.reefmasSync.updateMany({
      where: { shop, ruleKey, liveFrom, startsAt: { lte: liveFrom }, error: null, automationError: null,
        leaseToken: null, until: null, lastSyncAt: { gte: new Date(at.getTime() - freshness), lte: at } },
      data: { liveFrom },
    });
    if (locked.count !== 1 || !available()) return false;
    const claimed = await tx.reefmasReward.updateMany({
      where: { shop, orderId: row.orderId, status: "eligible", reviewHold: null, customerId: row.customerId,
        email: row.email, orderUpdatedAt: row.orderUpdatedAt, firstName: row.firstName, createdAt: row.createdAt,
        readyAt: { lte: at }, rewardCents: row.rewardCents, subtotalCents: row.subtotalCents,
        ...(notify ? { issuance: "issued", notification: "pending", giftCardId: row.giftCardId,
          issuedCents: row.rewardCents, lastCharacters: row.lastCharacters }
          : { issuance: "none", notification: "none", giftCardId: null, claimedAt: null }) },
      data: notify ? { notification: "sending", notifyClaimedAt: at }
        : { issuance: "issuing", claimedAt: at, claimedCents: row.rewardCents },
    });
    return claimed.count === 1;
  });
}

async function issueOnce(db: PrismaClient, row: ReefmasReward, liveFrom: Date, api: Provider) {
  const { orderId, orderName, customerId, createdAt, rewardCents: amountCents } = row;
  if (!customerId || (amountCents !== 5000 && amountCents !== 10000)) return false;
  const others = await db.reefmasReward.findMany({ where: {
    shop, customerId, issuance: "issued", giftCardId: { not: null }, orderId: { not: orderId },
  }, select: { giftCardId: true } });
  const match = await api.inspect({ orderId, orderName, customerId, createdAt, amountCents,
    knownIds: others.map(other => other.giftCardId!) });
  if (match !== "clear") {
    await hold(db, row, match === "existing" ? "A Shopify card already references this order."
      : "Possible manual gift card. Confirm in Shopify before issuing.");
    return false;
  }
  const order = await matchingOrder(row, liveFrom, api);
  if (!order) return false;
  const templateSuffix = await allowReefmasShopping(db, order, api.clock()) ? shoppingTemplate : rewardTemplate;
  const claimedAt = api.clock();
  if (!await claim(db, row, liveFrom, claimedAt, false)) return false;
  const where = { shop, orderId, issuance: "issuing", claimedAt };
  try {
    const code = redemptionCode(row.firstName, amountCents);
    const result = await api.create({ orderId, customerId, amountCents, code, templateSuffix });
    if (result.customerId === customerId && result.amountCents === amountCents && result.currency === "USD" &&
        result.lastCharacters === code.slice(-4) && /^gid:\/\/shopify\/GiftCard\/[1-9]\d*$/.test(result.giftCardId)) {
      const saved = await db.reefmasReward.updateMany({ where, data: {
        issuance: "issued", issuedAt: api.clock(), issuedCents: amountCents, giftCardId: result.giftCardId,
        lastCharacters: result.lastCharacters, notification: "pending",
      } });
      if (saved.count === 1) return true;
    }
  } catch {
    // Losing the reply after Shopify committed is indistinguishable from a failure.
  }
  await db.reefmasReward.updateMany({ where, data: { issuance: "uncertain" } });
  return false;
}

// The customer notification is a separate claim. An interrupted request must
// be reconciled, never blindly repeated. A pending notification can resume.
async function notifyOnce(db: PrismaClient, row: ReefmasReward, liveFrom: Date, api: Provider) {
  const { giftCardId, orderId, customerId, lastCharacters, issuedCents: amountCents } = row;
  const details = giftCardId && customerId && lastCharacters && amountCents
    ? { giftCardId, customerId, orderId, lastCharacters, amountCents } : null;
  const template = details && await api.verify(details);
  if (!details || !template) {
    await hold(db, row, "Verify the Shopify card and owner before sending.");
    return false;
  }
  const order = await matchingOrder(row, liveFrom, api);
  if (!order) {
    await hold(db, row, "Recheck order and recipient before sending the card.");
    return false;
  }
  const notifyClaimedAt = api.clock();
  if (!await claim(db, row, liveFrom, notifyClaimedAt, true)) return false;
  // A pending notification may resume after an unsubscribe. Only a verified
  // shopping card can be downgraded, and a reward-only card is never upgraded.
  const shopping = template === shoppingTemplate ? {
    allowed: () => allowReefmasShopping(db, order, api.clock()),
    verifyDowngrade: async () => (await api.verify(details)) === rewardTemplate &&
      !!await matchingOrder(row, liveFrom, api),
  } : null;
  let result: Awaited<ReturnType<Provider["notify"]>> = false;
  try { result = await api.notify(details.giftCardId, details.customerId, shopping); } catch { /* Ambiguous, hold for review. */ }
  const where = { shop, orderId, giftCardId, notification: "sending", notifyClaimedAt };
  if (result === "retry" || result === "review") {
    // These outcomes are possible only before the notification request.
    await db.reefmasReward.updateMany({ where, data: {
      notification: "pending", notifyClaimedAt: null,
      ...(result === "review" && { reviewHold: "Verify the reward-only template and recipient before sending." }),
    } });
    if (result === "retry") throw new Error("Shopify gift card preparation unavailable.");
    return false;
  }
  await db.reefmasReward.updateMany({
    where, data: result ? { notification: "accepted", notifiedAt: api.clock() } : { notification: "uncertain" },
  });
  return result;
}

const paused = "Check Shopify gift card access and worker settings. Automatic rewards are on hold.";

// Called only by the server-side scheduler. Both switches default off. Setting
// up permissions alone must never release simulation orders or notifications.
export async function processReefmasRewards(db: PrismaClient, api: Provider = provider, deadline = Infinity) {
  const stats = { enabled: false, issued: 0, notifications: 0 };
  if (getShopifyShopDomain().toLowerCase() !== shop) return stats;
  const state = await db.reefmasSync.findUnique({ where: { shop } });
  if (!state) return stats;
  if (!available()) {
    const incomplete = process.env.REEFMAS_ISSUANCE_ENABLED === "true" || process.env.REEFMAS_NOTIFICATIONS_ENABLED === "true";
    const automationError = incomplete ? "Only one reward switch is enabled. Issuance and notification are both off." : null;
    if (state.liveFrom || state.automationError !== automationError) {
      await db.reefmasSync.updateMany({ where: { shop, liveFrom: state.liveFrom },
        data: { liveFrom: null, automationError } });
    }
    return stats;
  }
  if (state.ruleKey !== ruleKey || state.until || state.leaseToken || state.error || !state.lastSyncAt ||
      state.lastSyncAt > api.clock() || api.clock().getTime() - state.lastSyncAt.getTime() > freshness) return stats;

  const access = await api.access().catch(() => null);
  if (!access?.canIssue || !access.canRead || access.shop !== shop || access.currency !== "USD") {
    await db.reefmasSync.updateMany({ where: { shop }, data: { automationError: paused } });
    return stats;
  }
  const liveFrom = state.liveFrom ?? api.clock();
  if (liveFrom < state.startsAt || liveFrom.getTime() >= Date.parse(endsAt) || !available()) return stats;
  const active = await db.reefmasSync.updateMany({
    where: { shop, liveFrom: state.liveFrom, ruleKey, error: null, leaseToken: null, until: null, lastSyncAt: state.lastSyncAt },
    data: { liveFrom, automationError: null },
  });
  if (!active.count) return stats;
  stats.enabled = true;

  const scope = { shop, createdAt: { gte: liveFrom, lt: new Date(endsAt) }, reviewHold: null, status: "eligible" };
  const rows = await db.reefmasReward.findMany({
    where: { ...scope, OR: [
      { issuance: "issued", notification: "pending" },
      { issuance: "none", readyAt: { lte: api.clock() }, giftCardId: null },
    ] },
    orderBy: [{ createdAt: "asc" }, { orderId: "asc" }], take: 20,
  });
  let interrupted = false;
  for (const row of rows) {
    if (Date.now() >= deadline || !available()) break;
    try {
      if (row.issuance === "none") {
        if (!await issueOnce(db, row, liveFrom, api)) continue;
        stats.issued++;
      }
      // Reload to include concurrent refund holds and newly confirmed card IDs.
      const current = await db.reefmasReward.findFirst({ where: {
        ...scope, orderId: row.orderId, issuance: "issued", notification: "pending",
      } });
      if (current && Date.now() < deadline && await notifyOnce(db, current, liveFrom, api)) stats.notifications++;
    } catch {
      // Never include a provider exception, order details or card code in logs.
      interrupted = true;
    }
  }
  if (interrupted) {
    await db.reefmasSync.updateMany({ where: { shop, liveFrom },
      data: { automationError: "Some Shopify checks were unavailable. Unclaimed work will retry." } });
  }
  return stats;
}
