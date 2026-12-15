import { prisma } from "@/lib/prisma";
import { currentMarketingBrand, marketingBrandForShopifyWebhook } from "./context";
import { ingestionEnabled } from "./inbox";
import { inMacroOrderScope, macroOrderStart } from "./macro-order-scope";
import { orderStateUpdate } from "./order-evidence";
import { normalizedOrderPayment } from "./order-payments";
import { DAY } from "./rules";
import { shopifyGraphql } from "./shopify";
import { atomic, json, shop } from "./store";

const query = `query MacroCampaignOrders($query: String!, $after: String) {
  shop { id myshopifyDomain }
  orders(first: 100, query: $query, after: $after, sortKey: CREATED_AT, reverse: true) {
    nodes {
      id name createdAt updatedAt test cancelledAt displayFinancialStatus
      customer { id }
      totalPriceSet { shopMoney { amount currencyCode } }
      netPaymentSet { shopMoney { amount currencyCode } }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

type Money = { shopMoney: { amount: string; currencyCode: string } };
type ShopifyOrder = {
  id: string; name: string; createdAt: string; updatedAt: string;
  test: boolean; cancelledAt: string | null; displayFinancialStatus: string | null;
  customer: { id: string } | null;
  totalPriceSet: Money; netPaymentSet: Money;
};
type OrderPage = {
  shop: { id: string; myshopifyDomain: string };
  orders: { nodes: ShopifyOrder[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
};
type Checkpoint = {
  through?: string;
  page?: { start: string; end: string; after: string };
};

function summary(row: ShopifyOrder, checkedAt: string) {
  const orderId = /^gid:\/\/shopify\/Order\/(\d+)$/.exec(row.id)?.[1];
  const customerId = /^gid:\/\/shopify\/Customer\/(\d+)$/.exec(row.customer?.id || "")?.[1];
  if (!orderId || (row.customer && !customerId) || typeof row.test !== "boolean" ||
      !Number.isFinite(Date.parse(row.createdAt)) || !Number.isFinite(Date.parse(row.updatedAt))) {
    throw new Error("Invalid Macroalgae order identity or timestamp.");
  }
  const net = row.netPaymentSet.shopMoney;
  const payment = normalizedOrderPayment({
    amount: net.amount, currency: net.currencyCode, checkedAt, sourceUpdatedAt: row.updatedAt,
  });
  if (!payment) throw new Error("Invalid Macroalgae order payment.");
  const total = row.totalPriceSet.shopMoney;
  const payload = {
    orderId, orderLabel: row.name, revenue: total.amount, currency: total.currencyCode,
    payment, historical: true, source: "macro-order-reconciliation",
    model: "email-last-touch-with-welcome-rules",
    ...orderStateUpdate({}, {
      financial_status: row.displayFinancialStatus, cancelled_at: row.cancelledAt, test: row.test,
    }, new Date(row.updatedAt)),
  };
  return { key: "order:" + orderId, customerId, occurredAt: new Date(row.createdAt), payload };
}

/**
 * One bounded page per scheduled run. Freeze the range while paginating,
 * then overlap the last day to tolerate Shopify indexing delays.
 * No API calls inside the transaction.
 */
export async function reconcileMacroOrders({ dryRun = false, now = new Date() }: { dryRun?: boolean; now?: Date } = {}) {
  if (currentMarketingBrand() !== "macroalgae-farms") throw new Error("Expected Macroalgae Farms.");
  const tenant = shop();
  if (tenant !== "macroalgaefarms.myshopify.com" || marketingBrandForShopifyWebhook(tenant) !== "macroalgae-farms")
    throw new Error("Unexpected Macroalgae store configuration.");
  if (!(await ingestionEnabled())) return { skipped: "Ingestion disabled" };

  const scope = { shop: tenant, kind: "SYSTEM", key: "campaign-order-recovery" };
  const where = { shop_kind_key: scope };
  const state = await prisma.marketingResource.findUnique({ where });
  const checkpoint = (state?.data || {}) as Checkpoint;
  const start = checkpoint.page?.start ?? new Date(Math.max(
    macroOrderStart, checkpoint.through ? Date.parse(checkpoint.through) - DAY : 0,
  )).toISOString();
  const end = checkpoint.page?.end ?? now.toISOString();
  const after = checkpoint.page?.after ?? null;
  const { data } = await shopifyGraphql<{ data: OrderPage }>(query, {
    query: `created_at:>='${start}' created_at:<='${end}'`, after,
  });
  if (data?.shop?.id !== "gid://shopify/Shop/66771517699" ||
      marketingBrandForShopifyWebhook(data.shop.myshopifyDomain) !== "macroalgae-farms") {
    throw new Error("Unexpected Macroalgae Shopify identity.");
  }
  const { nodes, pageInfo } = data.orders;
  if (!Array.isArray(nodes) || typeof pageInfo?.hasNextPage !== "boolean" ||
      (pageInfo.hasNextPage && (!pageInfo.endCursor || pageInfo.endCursor === after))) {
    throw new Error("Invalid Macroalgae order page.");
  }
  const checkedAt = new Date().toISOString();
  const rows = nodes.filter(order => !order.test).map(order => summary(order, checkedAt))
    .filter(row => inMacroOrderScope(row.payload.orderId, +row.occurredAt))
    .filter(row => +row.occurredAt >= Date.parse(start) && +row.occurredAt <= Date.parse(end));

  // Existing subscriber IDs only. Do not replay Shopify customer/consent
  // events, create profiles, enroll flows, or pre-assign campaign credit.
  return atomic(async tx => {
    const current = await tx.marketingResource.findUnique({ where });
    if (current?.updatedAt.getTime() !== state?.updatedAt.getTime()) return { skipped: "Already advanced" };
    if (!(await ingestionEnabled(tx))) return { skipped: "Ingestion disabled" };

    const profiles = await tx.marketingProfile.findMany({
      where: { shop: tenant, shopifyId: { in: rows.flatMap(r => r.customerId ? [r.customerId] : []) } },
      select: { id: true, shopifyId: true },
    });
    const owners = new Map(profiles.map(profile => [profile.shopifyId, profile.id]));
    const existing = await tx.marketingEvent.findMany({
      where: { shop: tenant, key: { in: rows.map(r => r.key) } }, select: { key: true },
    });
    const seen = new Set(existing.map(event => event.key));
    let unmatched = 0;
    const missing = rows.flatMap(({ key, customerId, occurredAt, payload }) => {
      if (seen.has(key)) return [];
      seen.add(key);
      const profileId = customerId && owners.get(customerId);
      if (!profileId) { unmatched++; return []; }
      return [{ shop: tenant, type: "ORDER", key, profileId, occurredAt, payload: json(payload) }];
    });
    const stats = { scanned: nodes.length, missing: missing.length, unmatched, more: pageInfo.hasNextPage };
    if (dryRun) return { ...stats, dryRun, labels: missing.map(item => item.key) };

    // Same unique key as the webhook; late arrivals cannot replace the
    // payment or create a second sale. Never move lastOrderAt backwards.
    const inserted = missing.length ? await tx.marketingEvent.createManyAndReturn({
      data: missing, skipDuplicates: true, select: { profileId: true, occurredAt: true },
    }) : [];
    const latest = new Map<string, Date>();
    for (const { profileId, occurredAt } of inserted)
      if (profileId && occurredAt > (latest.get(profileId) ?? new Date(0))) latest.set(profileId, occurredAt);
    for (const [id, lastOrderAt] of latest)
      await tx.marketingProfile.updateMany({
        where: { shop: tenant, id, OR: [{ lastOrderAt: null }, { lastOrderAt: { lt: lastOrderAt } }] },
        data: { lastOrderAt },
      });

    const result = { ...stats, recovered: inserted.length };
    const next = pageInfo.hasNextPage ? { page: { start, end, after: pageInfo.endCursor } } : { through: end };
    const progress = json({ ...next, ...result, checkedAt });
    await tx.marketingResource.upsert({
      where, create: { ...scope, name: "Macroalgae campaign order reconciliation", data: progress },
      update: { data: progress },
    });
    return result;
  });
}
