import { randomUUID } from "node:crypto";
import { prisma } from "../prisma";
import { asObject } from "../post-purchase/offers";
import { summarizeOfferRevenue } from "./attribution";
import { fetchOfferRevenueOrders } from "./shopify-source";

const KIND = "OFFER_REVENUE_REPORT";
const KEY = "paid-sales-30-days";
const DAY_MS = 86_400_000;
const LOOKBACK_MS = 30 * DAY_MS;
const REFRESH_INTERVAL_MS = 30 * 60_000;

export const OFFER_REVENUE_SHOPS = [
  "corals-anonymous.myshopify.com",
  "macroalgaefarms.myshopify.com",
] as const;

type ReportShop = (typeof OFFER_REVENUE_SHOPS)[number];
type ReportRows = ReturnType<typeof summarizeOfferRevenue>;

function resourceKey(shop: ReportShop) {
  return { shop, kind: KIND, key: KEY };
}

function reportRows(value: unknown): ReportRows {
  const data = asObject(value);
  if (!Array.isArray(data?.rows) || data.rows.length !== 2) throw new Error("Invalid offer revenue report.");
  const rows = data.rows as unknown[];
  const surfaces = new Set();
  for (const value of rows) {
    const row = asObject(value);
    if (!row || (row.surface !== "checkout" && row.surface !== "post-purchase") ||
        surfaces.has(row.surface) || !Number.isSafeInteger(row.orders) || !Number.isSafeInteger(row.items) ||
        Number(row.orders) < 0 || Number(row.items) < 0 || !Array.isArray(row.revenue)) {
      throw new Error("Invalid offer revenue report.");
    }
    surfaces.add(row.surface);
    for (const value of row.revenue) {
      const money = asObject(value);
      if (!money || typeof money.currency !== "string" || !/^[A-Z]{3}$/.test(money.currency) ||
          typeof money.amount !== "number" || !Number.isFinite(money.amount) || money.amount < 0) {
        throw new Error("Invalid offer revenue amounts.");
      }
    }
  }
  return rows as ReportRows;
}

export async function readOfferRevenueReport(shop: ReportShop) {
  const report = await prisma.marketingResource.findUnique({
    where: { shop_kind_key: resourceKey(shop) }, select: { data: true, updatedAt: true },
  });
  return report ? { updatedAt: report.updatedAt.toISOString(), rows: reportRows(report.data) } : null;
}

export async function refreshOfferRevenueReport(shop: ReportShop, now: Date) {
  const saved = await prisma.marketingResource.findUnique({
    where: { shop_kind_key: resourceKey(shop) }, select: { updatedAt: true },
  });
  if (saved && +now - +saved.updatedAt < REFRESH_INTERVAL_MS) return null;

  const since = new Date(+now - LOOKBACK_MS);
  const orders = await fetchOfferRevenueOrders(shop, since, now);
  const rows = summarizeOfferRevenue(orders);
  const data = JSON.stringify({ from: since.toISOString(), through: now.toISOString(), rows });
  await prisma.$executeRaw`
    INSERT INTO "MarketingResource" (id, shop, kind, key, name, data, enabled, "updatedAt")
    VALUES (${randomUUID()}, ${shop}, ${KIND}, ${KEY}, 'Reef Ops offer revenue', ${data}::jsonb, true, ${now})
    ON CONFLICT (shop, kind, key) DO UPDATE
    SET data = EXCLUDED.data, "updatedAt" = EXCLUDED."updatedAt"
    WHERE "MarketingResource"."updatedAt" < EXCLUDED."updatedAt"
  `;
  return rows;
}
