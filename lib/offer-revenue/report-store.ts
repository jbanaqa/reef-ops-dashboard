import { randomUUID } from "node:crypto";
import { prisma } from "../prisma";
import { asObject } from "../post-purchase/offers";
import {
  combineOfferRevenueDays,
  summarizeOfferRevenueByDay,
  type OfferRevenueDay,
} from "./attribution";
import { isOfferRevenueDate, OFFER_REVENUE_HISTORY_DAYS, selectOfferRevenueRange, type OfferRevenueRange } from "./ranges";
import { fetchOfferRevenueOrders } from "./shopify-source";

const KIND = "OFFER_REVENUE_REPORT";
const KEY = "paid-sales-daily-90-days";
const REFRESH_INTERVAL_MS = 30 * 60_000;

export const OFFER_REVENUE_SHOPS = [
  "corals-anonymous.myshopify.com",
  "macroalgaefarms.myshopify.com",
] as const;

type ReportShop = (typeof OFFER_REVENUE_SHOPS)[number];

function resourceKey(shop: ReportShop) {
  return { shop, kind: KIND, key: KEY };
}

function readSnapshot(value: unknown) {
  const snapshot = asObject(value);
  if (!snapshot || !isOfferRevenueDate(snapshot.from) || !isOfferRevenueDate(snapshot.through) ||
      snapshot.from > snapshot.through || !Array.isArray(snapshot.days) || snapshot.days.length > OFFER_REVENUE_HISTORY_DAYS) {
    throw new Error("Invalid offer revenue snapshot.");
  }
  const { from, through } = snapshot;
  const dates = new Set<string>();
  const days = snapshot.days.map((value): OfferRevenueDay => {
    const day = asObject(value);
    if (!day || !isOfferRevenueDate(day.date) || day.date < from || day.date > through || dates.has(day.date) || !Array.isArray(day.rows)) {
      throw new Error("Invalid offer revenue report day.");
    }
    dates.add(day.date);
    return { date: day.date, rows: day.rows as OfferRevenueDay["rows"] };
  });
  return { from, through, days };
}

function rowsForRange(days: readonly OfferRevenueDay[], range: OfferRevenueRange) {
  return combineOfferRevenueDays(days.filter(day => range.from <= day.date && day.date <= range.through));
}

export async function readOfferRevenueReport(shop: ReportShop, range = selectOfferRevenueRange().range) {
  const report = await prisma.marketingResource.findUnique({
    where: { shop_kind_key: resourceKey(shop) }, select: { data: true, updatedAt: true },
  });
  if (!report) return null;

  const snapshot = readSnapshot(report.data);
  if (snapshot.from > range.from || snapshot.through < range.from) return null;
  return { updatedAt: report.updatedAt.toISOString(), rows: rowsForRange(snapshot.days, range) };
}

export async function refreshOfferRevenueReport(shop: ReportShop, now: Date) {
  const saved = await prisma.marketingResource.findUnique({
    where: { shop_kind_key: resourceKey(shop) }, select: { updatedAt: true },
  });
  if (saved && +now - +saved.updatedAt < REFRESH_INTERVAL_MS) return null;

  const { range, limits } = selectOfferRevenueRange({}, now);
  // UTC midnight is earlier than Pacific midnight on the same date. Fetch this
  // short buffer, then discard orders outside the exact local calendar range.
  const from = new Date(`${limits.earliest}T00:00:00.000Z`);
  const orders = await fetchOfferRevenueOrders(shop, from, now);
  const days = summarizeOfferRevenueByDay(orders).filter(day => limits.earliest <= day.date && day.date <= limits.latest);
  const data = JSON.stringify({ from: limits.earliest, through: limits.latest, days });
  await prisma.$executeRaw`
    INSERT INTO "MarketingResource" (id, shop, kind, key, name, data, enabled, "updatedAt")
    VALUES (${randomUUID()}, ${shop}, ${KIND}, ${KEY}, 'Reef Ops offer revenue by day', ${data}::jsonb, true, ${now})
    ON CONFLICT (shop, kind, key) DO UPDATE
    SET data = EXCLUDED.data, "updatedAt" = EXCLUDED."updatedAt"
    WHERE "MarketingResource"."updatedAt" < EXCLUDED."updatedAt"
  `;
  return rowsForRange(days, range);
}
