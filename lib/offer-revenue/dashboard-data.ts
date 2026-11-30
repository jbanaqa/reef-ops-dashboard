import { readOfferRevenueReport } from "./report-store";
import { offerRevenueDay, OFFER_REVENUE_TRACKING_START, type OfferRevenueRange } from "./ranges";

export const offerDashboardStores = [
  {
    shop: "corals-anonymous.myshopify.com",
    name: "Corals Anonymous",
    shopifyUrl: "https://admin.shopify.com/store/corals-anonymous/settings/checkout",
    shopifyAppUrl: "https://corals-anonymous.myshopify.com/admin/apps/reef-ops-checkout-protection",
  },
  {
    shop: "macroalgaefarms.myshopify.com",
    name: "Macroalgae Farms",
    shopifyUrl: "https://admin.shopify.com/store/macroalgaefarms/settings/checkout",
    shopifyAppUrl: "https://coralsanonymouswholesale.myshopify.com/admin/apps/reef-ops-checkout-protection",
  },
] as const;

type OfferDashboardStore = (typeof offerDashboardStores)[number];
const coverageDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles", month: "short", day: "numeric",
});

export async function getOfferDashboardRevenue(store: OfferDashboardStore, range: OfferRevenueRange) {
  const trackingDate = new Date(process.env.REEF_OPS_MACRO_CHECKOUT_TRACKING_SINCE ?? "");
  const trackingIsLive = Number.isFinite(trackingDate.getTime());
  const macroalgae = store.shop === "macroalgaefarms.myshopify.com";
  const checkoutFrom = macroalgae && trackingIsLive ? offerRevenueDay(trackingDate) : OFFER_REVENUE_TRACKING_START[store.shop];
  const checkoutAvailable = (!macroalgae || trackingIsLive) && checkoutFrom <= range.through;
  const meta = {
    ...(macroalgae ? { checkoutLabel: "Macroalgae Farms Offers" } : {}),
    checkoutTrackingAvailable: checkoutAvailable,
    checkoutNote: macroalgae || range.key === "all" || !checkoutAvailable
      ? macroalgae && !trackingIsLive ? "Checkout tracking has not started."
        : `Tracking began ${coverageDate.format(new Date(`${checkoutFrom}T12:00:00.000Z`))}.`
      : undefined,
    postPurchaseNote: range.key === "all" ? "Tracking began Nov 29." : undefined,
  };
  try {
    const report = await readOfferRevenueReport(store.shop, range);
    if (report) return { name: store.name, status: "ready" as const, ...report, ...meta };
  } catch {
    // A report failure should leave the rest of the offer dashboard usable.
  }
  return { name: store.name, status: "unavailable" as const, ...meta };
}