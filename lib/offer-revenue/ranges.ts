export const OFFER_REVENUE_HISTORY_DAYS = 90;
export const OFFER_REVENUE_TRACKING_START = {
  "corals-anonymous.myshopify.com": "2026-10-04",
  "macroalgaefarms.myshopify.com": "2026-11-29",
} as const;

export type OfferRevenueShop = keyof typeof OFFER_REVENUE_TRACKING_START;
const FIRST_TRACKED_DAY = OFFER_REVENUE_TRACKING_START["corals-anonymous.myshopify.com"];

export type OfferRevenueRange = {
  key: "7" | "30" | "90" | "all" | "custom";
  from: string;
  through: string;
};

export type OfferRevenueRangeLimits = { earliest: string; latest: string };

type RangeQuery = { range?: string | string[] | null; from?: string | string[] | null; through?: string | string[] | null };

const pacificDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Los_Angeles",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function offerRevenueDay(date: Date) {
  const parts = pacificDay.formatToParts(date);
  const year = parts.find(part => part.type === "year")?.value;
  const month = parts.find(part => part.type === "month")?.value;
  const day = parts.find(part => part.type === "day")?.value;
  return `${year}-${month}-${day}`;
}

export function isOfferRevenueDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function shiftOfferRevenueDay(date: string, days: number) {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function selectOfferRevenueRange(query: RangeQuery = {}, now = new Date(), trackingFrom: string = FIRST_TRACKED_DAY): {
  range: OfferRevenueRange;
  limits: OfferRevenueRangeLimits;
  error?: string;
} {
  const latest = offerRevenueDay(now);
  const limits = { earliest: shiftOfferRevenueDay(latest, 1 - OFFER_REVENUE_HISTORY_DAYS), latest };
  const key = query.range ?? "30";
  if (key === "7" || key === "30" || key === "90") {
    return { range: { key, from: shiftOfferRevenueDay(latest, 1 - Number(key)), through: latest }, limits };
  }

  if (key === "all") {
    return { range: { key, from: trackingFrom <= latest ? trackingFrom : latest, through: latest }, limits };
  }

  const { from, through } = query;
  if (key === "custom" && isOfferRevenueDate(from) && isOfferRevenueDate(through) &&
      limits.earliest <= from && from <= through && through <= latest) {
    return { range: { key, from, through }, limits };
  }

  return {
    range: { key: "30", from: shiftOfferRevenueDay(latest, -29), through: latest },
    limits,
    error: key === "custom"
      ? "Choose a start and end date within the last 90 days, with the start on or before the end."
      : "Choose a supported date range.",
  };
}
