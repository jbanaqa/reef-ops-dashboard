import { randomUUID } from "node:crypto";
import { prisma } from "../prisma";
import { asObject } from "../post-purchase/offers";
import {
  combineOfferRevenueDays,
  summarizeOfferRevenueByDay,
  type OfferRevenueDay,
} from "./attribution";
import { planOfferRevenueArchive } from "./archive";
import {
  isOfferRevenueDate,
  OFFER_REVENUE_TRACKING_START,
  selectOfferRevenueRange,
  shiftOfferRevenueDay,
  type OfferRevenueRange,
  type OfferRevenueShop,
} from "./ranges";
import { fetchOfferRevenueOrders } from "./shopify-source";

const KIND = "OFFER_REVENUE_REPORT";
const KEY = "paid-sales-daily-all-time";
const REFRESH_INTERVAL_MS = 30 * 60_000;

export const OFFER_REVENUE_SHOPS = Object.keys(OFFER_REVENUE_TRACKING_START) as OfferRevenueShop[];

function resourceKey(shop: OfferRevenueShop) {
  return { shop, kind: KIND, key: KEY };
}

type DayWindow = { from: string; through: string };

function readSnapshot(value: unknown) {
  const snapshot = asObject(value);
  if (!snapshot || !isOfferRevenueDate(snapshot.from) || !isOfferRevenueDate(snapshot.through) ||
      snapshot.from > snapshot.through || !Array.isArray(snapshot.days)) {
    throw new Error("Invalid offer revenue snapshot.");
  }
  const { from, through, nextArchive } = snapshot;
  if (nextArchive !== undefined && (!isOfferRevenueDate(nextArchive) || nextArchive < from || nextArchive > through)) {
    throw new Error("Invalid offer revenue archive cursor.");
  }
  const dates = new Set<string>();
  const days = snapshot.days.map((value): OfferRevenueDay => {
    const day = asObject(value);
    if (!day || !isOfferRevenueDate(day.date) || day.date < from || day.date > through || dates.has(day.date) || !Array.isArray(day.rows)) {
      throw new Error("Invalid offer revenue report day.");
    }
    dates.add(day.date);
    return { date: day.date, rows: day.rows as OfferRevenueDay["rows"] };
  });
  return { from, through, nextArchive, days };
}

function inWindow(date: string, window: DayWindow) {
  return window.from <= date && date <= window.through;
}

function rowsForRange(days: readonly OfferRevenueDay[], range: OfferRevenueRange) {
  return combineOfferRevenueDays(days.filter(day => inWindow(day.date, range)));
}

export async function readOfferRevenueReport(shop: OfferRevenueShop, range = selectOfferRevenueRange().range) {
  const report = await prisma.marketingResource.findUnique({
    where: { shop_kind_key: resourceKey(shop) }, select: { data: true, updatedAt: true },
  });
  if (!report) return null;

  const snapshot = readSnapshot(report.data);
  const trackingFrom = OFFER_REVENUE_TRACKING_START[shop];
  const from = range.from < trackingFrom ? trackingFrom : range.from;
  if (range.through < from) return { updatedAt: report.updatedAt.toISOString(), rows: combineOfferRevenueDays([]) };
  if (snapshot.from > from || snapshot.through < from) return null;
  return { updatedAt: report.updatedAt.toISOString(), rows: rowsForRange(snapshot.days, { ...range, from }) };
}

async function fetchDays(shop: OfferRevenueShop, window: DayWindow, now: Date) {
  // Bound Shopify's UTC fetch around the local date window, then keep exact
  // Pacific dates. The 08:00Z ceiling covers Pacific midnight year-round.
  const from = new Date(`${window.from}T00:00:00.000Z`);
  const nextDay = shiftOfferRevenueDay(window.through, 1);
  const through = new Date(Math.min(+now, +new Date(`${nextDay}T08:00:00.000Z`)));
  const orders = await fetchOfferRevenueOrders(shop, from, through);
  return summarizeOfferRevenueByDay(orders).filter(day => inWindow(day.date, window));
}

export async function refreshOfferRevenueReport(shop: OfferRevenueShop, now: Date) {
  const saved = await prisma.marketingResource.findUnique({
    where: { shop_kind_key: resourceKey(shop) }, select: { data: true, updatedAt: true },
  });
  if (saved && +now - +saved.updatedAt < REFRESH_INTERVAL_MS) return null;

  const trackingFrom = OFFER_REVENUE_TRACKING_START[shop];
  const { range, limits } = selectOfferRevenueRange({}, now, trackingFrom);
  if (limits.latest < trackingFrom) return null;
  const previous = saved ? readSnapshot(saved.data) : null;
  const recent = {
    from: limits.earliest < trackingFrom ? trackingFrom : limits.earliest,
    through: limits.latest,
  };
  const plan = planOfferRevenueArchive({ trackingFrom, recentFrom: recent.from, through: recent.through, previous });
  const [recentDays, archiveDays] = await Promise.all([
    fetchDays(shop, recent, now),
    plan.archive ? fetchDays(shop, plan.archive, now) : [],
  ]);
  const kept = plan.keepPrevious && previous
    ? previous.days.filter(day => day.date >= plan.from && day.date <= recent.through &&
      !inWindow(day.date, recent) && (!plan.archive || !inWindow(day.date, plan.archive)))
    : [];
  const days = [...kept, ...archiveDays, ...recentDays].sort((a, b) => a.date.localeCompare(b.date));
  const data = JSON.stringify({ from: plan.from, through: recent.through, nextArchive: plan.nextArchive, days });
  await prisma.$executeRaw`
    INSERT INTO "MarketingResource" (id, shop, kind, key, name, data, enabled, "updatedAt")
    VALUES (${randomUUID()}, ${shop}, ${KIND}, ${KEY}, 'Reef Ops all-time offer revenue by day', ${data}::jsonb, true, ${now})
    ON CONFLICT (shop, kind, key) DO UPDATE
    SET data = EXCLUDED.data, "updatedAt" = EXCLUDED."updatedAt"
    WHERE "MarketingResource"."updatedAt" < EXCLUDED."updatedAt"
  `;
  return rowsForRange(days, range);
}
