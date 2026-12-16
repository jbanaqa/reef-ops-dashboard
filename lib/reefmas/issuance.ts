import type { PrismaClient, ReefmasReward } from "../../app/generated/prisma/client";
import { getShopifyShopDomain } from "../shopify";
import { inspectReefmasCards, readReefmasCard } from "./card-check";
import { allowReefmasShopping } from "./consent";
import { evaluateReefmasOrder } from "./eligibility";
import { createReefmasCard, readReefmasAccess } from "./gift-card";
import { readReefmasOrder } from "./orders";
import { automationEnabled, coralsShop as shop, endsAt, redemptionCode, rewardTemplate, ruleKey, rulesFor, shoppingTemplate } from "./program";

const provider = {
  read: readReefmasOrder, access: readReefmasAccess, inspect: inspectReefmasCards,
  create: createReefmasCard, verify: readReefmasCard,
  clock: () => new Date(),
};
type Provider = typeof provider;
type RewardWindow = { liveFrom: Date; cartTiersFrom: Date };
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
async function matchingOrder(row: ReefmasReward, window: RewardWindow, api: Provider) {
  const order = await api.read(row.orderId);
  if (!order || order.id !== row.orderId) return null;
  const fresh = evaluateReefmasOrder(order, rulesFor(window.liveFrom, window.cartTiersFrom), api.clock());
  const unchanged = fresh.status === "eligible" && fresh.rewardCents === row.rewardCents &&
    fresh.customerId === row.customerId && fresh.email === row.email &&
    fresh.subtotalCents === row.subtotalCents && Date.parse(fresh.createdAt) === row.createdAt.getTime() &&
    Date.parse(fresh.updatedAt) === row.orderUpdatedAt.getTime();
  return unchanged ? order : null;
}

// Recheck the activation boundary and the most recent completed scan under a
// row lock after external reads. No Shopify call runs inside the transaction.
async function claim(db: PrismaClient, row: ReefmasReward, { liveFrom, cartTiersFrom }: RewardWindow, at: Date) {
  if (!available() || row.createdAt < liveFrom || row.createdAt.getTime() >= Date.parse(endsAt)) return false;
  return db.$transaction(async tx => {
    const locked = await tx.reefmasSync.updateMany({
      where: { shop, ruleKey, liveFrom, cartTiersFrom, startsAt: { lte: liveFrom }, error: null, automationError: null,
        leaseToken: null, until: null, lastSyncAt: { gte: new Date(at.getTime() - freshness), lte: at } },
      data: { liveFrom },
    });
    if (locked.count !== 1 || !available()) return false;
    const claimed = await tx.reefmasReward.updateMany({
      where: { shop, orderId: row.orderId, status: "eligible", reviewHold: null, customerId: row.customerId,
        email: row.email, orderUpdatedAt: row.orderUpdatedAt, firstName: row.firstName, createdAt: row.createdAt,
        readyAt: { lte: at }, rewardCents: row.rewardCents, subtotalCents: row.subtotalCents,
        issuance: "none", notification: "none", giftCardId: null, claimedAt: null },
      data: { issuance: "issuing", claimedAt: at, claimedCents: row.rewardCents },
    });
    return claimed.count === 1;
  });
}

async function issueOnce(db: PrismaClient, row: ReefmasReward, window: RewardWindow, api: Provider) {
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
  const order = await matchingOrder(row, window, api);
  if (!order) return false;
  // Shopify emails the assigned customer when the card is created. Perform
  // the final recipient and consent checks before this single side effect.
  const shopping = await allowReefmasShopping(db, order, api.clock());
  const current = await matchingOrder(row, window, api);
  if (!current) {
    await hold(db, row, "Order or recipient changed before issuance. Check Shopify.");
    return false;
  }
  const templateSuffix = shopping && await allowReefmasShopping(db, current, api.clock())
    ? shoppingTemplate : rewardTemplate;
  const claimedAt = api.clock();
  if (!await claim(db, row, window, claimedAt)) return false;
  const where = { shop, orderId, issuance: "issuing", claimedAt };
  try {
    const code = redemptionCode(row.firstName, amountCents);
    const result = await api.create({ orderId, customerId, amountCents, code, templateSuffix });
    if (result.customerId === customerId && result.amountCents === amountCents && result.currency === "USD" &&
        result.lastCharacters === code.slice(-4) && /^gid:\/\/shopify\/GiftCard\/[1-9]\d*$/.test(result.giftCardId)) {
      // Persist Shopify's confirmation before any further network request.
      const saved = await db.reefmasReward.updateMany({ where, data: {
        issuance: "issued", issuedAt: api.clock(), issuedCents: amountCents, giftCardId: result.giftCardId,
        lastCharacters: result.lastCharacters, notification: "shopify",
      } });
      if (saved.count === 1) {
        // Reconciliation only. Neither a delayed read nor a mismatch can resend.
        const verified = await api.verify({ customerId, orderId, amountCents,
          giftCardId: result.giftCardId, lastCharacters: result.lastCharacters }).catch(() => false);
        if (verified !== templateSuffix) {
          await db.reefmasReward.updateMany({
            where: { shop, orderId, issuance: "issued", giftCardId: result.giftCardId, reviewHold: null },
            data: { reviewHold: "Check the issued card, owner and email history in Shopify before taking action." },
          });
        }
        return true;
      }
    }
  } catch {
    // Losing the reply after Shopify committed is indistinguishable from a failure.
  }
  await db.reefmasReward.updateMany({ where, data: { issuance: "uncertain", notification: "uncertain" } });
  return false;
}

const paused = "Check Shopify gift card access and worker settings. Automatic rewards are on hold.";

// Called only by the server-side scheduler. Both switches default off. Setting
// up permissions alone must never release simulation orders or notifications.
export async function processReefmasRewards(db: PrismaClient, api: Provider = provider, deadline = Infinity) {
  // notifications counts only explicit email requests, never inferred deliveries.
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
  const { cartTiersFrom } = state;
  if (state.ruleKey !== ruleKey || !cartTiersFrom || state.until || state.leaseToken || state.error || !state.lastSyncAt ||
      state.lastSyncAt > api.clock() || api.clock().getTime() - state.lastSyncAt.getTime() > freshness) return stats;

  const access = await api.access().catch(() => null);
  if (!access?.canIssue || !access.canRead || access.shop !== shop || access.currency !== "USD") {
    await db.reefmasSync.updateMany({ where: { shop }, data: { automationError: paused } });
    return stats;
  }
  const liveFrom = state.liveFrom ?? api.clock();
  if (liveFrom < state.startsAt || liveFrom.getTime() >= Date.parse(endsAt) || !available()) return stats;
  const active = await db.reefmasSync.updateMany({
    where: { shop, liveFrom: state.liveFrom, cartTiersFrom, ruleKey, error: null, leaseToken: null, until: null, lastSyncAt: state.lastSyncAt },
    data: { liveFrom, automationError: null },
  });
  if (!active.count) return stats;
  stats.enabled = true;

  const scope = { shop, createdAt: { gte: liveFrom, lt: new Date(endsAt) }, reviewHold: null, status: "eligible" };
  const rows = await db.reefmasReward.findMany({
    where: { ...scope, issuance: "none", notification: "none", claimedAt: null,
      readyAt: { lte: api.clock() }, giftCardId: null },
    orderBy: [{ createdAt: "asc" }, { orderId: "asc" }], take: 20,
  });
  let interrupted = false;
  for (const row of rows) {
    if (Date.now() >= deadline || !available()) break;
    try {
      if (await issueOnce(db, row, { liveFrom, cartTiersFrom }, api)) stats.issued++;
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
