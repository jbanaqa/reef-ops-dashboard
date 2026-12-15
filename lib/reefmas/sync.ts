import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "../../app/generated/prisma/client";
import { getShopifyShopDomain } from "../shopify";
import { evaluateReefmasOrder } from "./eligibility";
import { readReefmasOrder, readReefmasOrders, type ReefmasOrder } from "./orders";
import { coralsShop as shop, endsAt, rewardLabel, ruleKey, rulesFor } from "./program";

type SyncOptions = {
  now?: Date;
  page?: typeof readReefmasOrders;
  order?: typeof readReefmasOrder;
  maxPages?: number;
};

async function recordOrder(tx: Prisma.TransactionClient, order: ReefmasOrder, now: Date, rules: ReturnType<typeof rulesFor>) {
  // Reject pre-launch orders even if an upstream search ignores its date filters.
  const created = Date.parse(order.createdAt);
  if (!Number.isFinite(created) || created < Date.parse(rules.startsAt) || created >= Date.parse(rules.endsAt)) return;
  const row = evaluateReefmasOrder(order, rules, now);
  const { orderId, customerId, email, firstName, subtotalCents, rewardCents, orderName } = row;
  const where = { shop_orderId: { shop, orderId } };
  const previous = await tx.reefmasReward.findUnique({ where });
  if (!previous && !row.relevant) return;
  const orderUpdatedAt = new Date(row.updatedAt);
  if (previous && previous.orderUpdatedAt > orderUpdatedAt) return;

  const locked = previous && previous.issuance !== "none";
  const changed = locked && (previous.email !== email || previous.customerId !== customerId ||
    rewardCents !== (previous.issuedCents || previous.claimedCents || previous.rewardCents) || row.status !== "eligible");
  let label = previous?.label ?? null;
  if (!locked) {
    if (!rewardCents) label = null;
    else if (!label || previous?.rewardCents !== rewardCents || previous.firstName !== firstName) {
      label = await rewardLabel(row, async candidate =>
        !(await tx.reefmasReward.findUnique({ where: { shop_label: { shop, label: candidate } } })));
    }
  }
  const data = {
    orderName, orderUpdatedAt, lastSeenAt: now, createdAt: new Date(row.createdAt),
    paidAt: row.paidAt ? new Date(row.paidAt) : null, readyAt: row.readyAt ? new Date(row.readyAt) : null,
    ...(locked ? { customerId: previous.customerId, email: previous.email, firstName: previous.firstName }
      : { customerId, email, firstName }),
    subtotalCents, rewardCents, label,
    status: changed ? "review" : row.status,
    reason: changed && row.status === "eligible" ? "Order changed after the card was requested. Check Shopify." : row.reason,
  };
  if (previous) {
    // Losing a concurrent issuance claim must never overwrite its recipient.
    await tx.reefmasReward.updateMany({ where: { shop, orderId, issuance: previous.issuance }, data });
  } else {
    await tx.reefmasReward.create({ data: { ...data, shop, orderId } });
  }
}

const minute = 60_000;
const day = 24 * 60 * minute;
const missing = "Order missing from latest scan. Confirm in Shopify.";

// The order reader remains independent of the optional issuance and notification steps.
export async function syncReefmas(db: PrismaClient, options: SyncOptions = {}) {
  if (getShopifyShopDomain().toLowerCase() !== shop) return;
  const now = options.now ?? new Date();
  const existing = await db.reefmasSync.findUnique({ where: { shop } });
  if (!existing && now.getTime() >= Date.parse(endsAt)) return;
  const state = existing ?? await db.reefmasSync.upsert({
    where: { shop }, create: { shop, ruleKey, startsAt: now }, update: {},
  });
  const rules = rulesFor(state.startsAt);
  if (now < state.startsAt) return;
  const reset = state.ruleKey !== ruleKey;
  // Restart an interrupted search if the saved cursor has gone stale.
  const continuing = !reset && !!state.until && now.getTime() - state.until.getTime() < 60 * minute;
  const age = now.getTime() - (state.lastSyncAt?.getTime() ?? 0);
  const closed = now.getTime() > Date.parse(rules.endsAt) + day;
  if (!reset && !state.until && age < (closed ? day : minute)) return;
  const full = reset || !state.lastFullAt || now.getTime() - state.lastFullAt.getTime() >= day;
  // Re-read the overlap for delayed indexing. The closed upper bound is kept
  // between pages even when a long scan crosses several scheduler ticks.
  const since = continuing ? state.since : full || !state.lastSyncAt ? null
    : new Date(state.lastSyncAt.getTime() - 10 * minute);
  const until = continuing ? state.until! : now;
  let cursor = continuing ? state.cursor : null;
  const leaseToken = randomUUID();
  const claim = await db.reefmasSync.updateMany({
    where: { shop, ruleKey: state.ruleKey, lastSyncAt: state.lastSyncAt, cursor: state.cursor,
      OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }] },
    data: { leaseToken, leaseUntil: new Date(now.getTime() + 2 * minute), since, until, cursor, ruleKey,
      ...(reset && { lastSyncAt: null, lastFullAt: null }) },
  });
  if (!claim.count) return;

  const start = Date.now();
  let scanned = 0;
  try {
    for (let i = 0; i < (options.maxPages ?? 6) && Date.now() - start < 30_000; i++) {
      const page = await (options.page ?? readReefmasOrders)(rules, {
        since: since?.toISOString() ?? null, until: until.toISOString(), after: cursor,
      });
      const orders = new Map(page.orders.map(order => [order.id, order]));
      const missingIds: string[] = [];
      if (!page.next && Date.now() - start < 20_000) {
        // Recheck elapsed timers without an updated_at change. Never let one
        // unavailable order strand the cursor or block the newer orders.
        const due = await db.reefmasReward.findMany({
          where: { shop, orderId: { notIn: [...orders.keys()] }, OR: [
            { status: "waiting", readyAt: { lte: now } },
            { status: "review", reason: missing },
          ] },
          orderBy: [{ status: "desc" }, { lastSeenAt: "asc" }], take: 4, select: { orderId: true },
        });
        const results = await Promise.allSettled(due.map(({ orderId }) =>
          (options.order ?? readReefmasOrder)(orderId)));
        results.forEach((result, index) => {
          if (result.status === "rejected") return;
          if (result.value) orders.set(result.value.id, result.value);
          else missingIds.push(due[index].orderId);
        });
      }
      await db.$transaction(async tx => {
        // Lock the cursor row before writing any labels. Roll back the entire
        // page if a newer worker has taken over or any order fails to persist.
        const write = await tx.reefmasSync.updateMany({ where: { shop, leaseToken }, data: {
          cursor: page.next, error: null,
          ...(!page.next && { lastSyncAt: until, since: null, until: null, ...(!since && { lastFullAt: until }) }),
        } });
        if (!write.count) throw new Error("Reefmas sync lease expired.");
        for (const order of orders.values()) await recordOrder(tx, order, now, rules);
        if (missingIds.length) {
          await tx.reefmasReward.updateMany({ where: { shop, orderId: { in: missingIds } },
            data: { status: "review", reason: "Order no longer available in Shopify" } });
        }
        // Only a completed full sweep can suggest a previously recorded order
        // disappeared. Hold it until Shopify returns a fresh copy.
        if (!page.next && since === null) {
          await tx.reefmasReward.updateMany({
            where: { shop, status: { in: ["eligible", "waiting"] }, lastSeenAt: { lt: until } },
            data: { status: "review", reason: missing },
          });
        }
      }, { timeout: 12_000 });
      scanned += orders.size;
      cursor = page.next;
      if (!cursor) break;
    }
    return { scanned, more: !!cursor };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const hint = message.includes("ACCESS_DENIED") ? " Check Shopify order access." : " The worker will retry.";
    await db.reefmasSync.updateMany({ where: { shop, leaseToken }, data: {
      error: "Shopify sync incomplete." + hint,
    } });
    throw new Error("Reefmas order sync incomplete." + hint);
  } finally {
    await db.reefmasSync.updateMany({ where: { shop, leaseToken }, data: { leaseToken: null, leaseUntil: null } });
  }
}
