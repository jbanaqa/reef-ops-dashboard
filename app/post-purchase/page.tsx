import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { isDashboardRequestAuthorized } from "@/lib/dashboard-request-auth";
import { readOfferRevenueReport } from "@/lib/offer-revenue/report-store";
import OfferRevenueReport, { type OfferRevenueReportStore } from "./OfferRevenueReport";
import { readPostPurchaseConfigs } from "@/lib/post-purchase/offers";
import { readPostPurchaseSettings, setPostPurchasePaused } from "@/lib/post-purchase/settings";
import PostPurchaseWorkspace, {
  type PostPurchaseShop,
  type UpdatePostPurchaseResult,
} from "./PostPurchaseWorkspace";

export const metadata = { title: "Post-purchase offers | Reef Ops" };

const stores = [
  {
    shop: "corals-anonymous.myshopify.com",
    name: "Corals Anonymous",
    shopifyUrl: "https://admin.shopify.com/store/corals-anonymous/settings/checkout",
  },
  {
    shop: "macroalgaefarms.myshopify.com",
    name: "Macroalgae Farms",
    shopifyUrl: "https://admin.shopify.com/store/macroalgaefarms/settings/checkout",
  },
] as const;

async function updateOffers(input: { shop: string; paused: boolean }): Promise<UpdatePostPurchaseResult> {
  "use server";
  const request = { headers: await headers() };
  if (!isDashboardRequestAuthorized(request, { allowDisabled: false })) {
    return { ok: false, error: "Sign in to Reef Ops to change offer settings." };
  }
  if (!input || typeof input.paused !== "boolean" || !stores.some(store => store.shop === input.shop) ||
      !readPostPurchaseConfigs(process.env).some(config => config.shopDomain === input.shop)) {
    return { ok: false, error: "This store’s offer controls are unavailable." };
  }
  try {
    const { paused } = await setPostPurchasePaused(input.shop, input.paused);
    revalidatePath("/post-purchase");
    return { ok: true, paused };
  } catch {
    return { ok: false, error: "Reef Ops couldn’t save this setting. Try again." };
  }
}

export default async function PostPurchasePage() {
  const configured = new Set(readPostPurchaseConfigs(process.env).map(config => config.shopDomain));
  const canManage = isDashboardRequestAuthorized({ headers: await headers() }, { allowDisabled: false });
  const shopStatuses = Promise.all(stores.map(async (store): Promise<PostPurchaseShop> => {
    if (!configured.has(store.shop)) {
      return { ...store, status: "unavailable", statusDetail: "Reef Ops offers are unavailable for this store." };
    }
    try {
      const { paused } = await readPostPurchaseSettings(store.shop);
      return { ...store, status: paused ? "paused" : "active" };
    } catch {
      return { ...store, status: "unavailable", statusDetail: "Couldn’t read this store’s offer settings. Reload to try again." };
    }
  }));
  const reportStores = canManage ? Promise.all(stores.map(async (store): Promise<OfferRevenueReportStore> => {
    const checkoutTrackingSince = process.env.REEF_OPS_MACRO_CHECKOUT_TRACKING_SINCE;
    const checkoutTrackingDate = checkoutTrackingSince ? new Date(checkoutTrackingSince) : null;
    const trackingIsLive = checkoutTrackingDate !== null && Number.isFinite(checkoutTrackingDate.getTime());
    const meta = store.shop === "macroalgaefarms.myshopify.com" ? {
      checkoutLabel: "Macroalgae Farms Offers",
      checkoutTrackingAvailable: trackingIsLive,
      checkoutNote: trackingIsLive
        ? `Tracking began ${new Intl.DateTimeFormat("en-US", {
          timeZone: "America/Los_Angeles", month: "short", day: "numeric",
        }).format(checkoutTrackingDate)}.`
        : "Checkout tracking has not started.",
    } : {};
    try {
      const report = await readOfferRevenueReport(store.shop);
      if (report) return { name: store.name, status: "ready", ...report, ...meta };
    } catch {
      // Offer controls remain available while reporting is unavailable.
    }
    return { name: store.name, status: "unavailable", ...meta };
  })) : Promise.resolve(null);
  const [shops, reports] = await Promise.all([shopStatuses, reportStores]);
  return (
    <>
      <PostPurchaseWorkspace shops={shops} canManage={canManage} updateOffers={updateOffers} />
      {reports && <OfferRevenueReport stores={reports} />}
    </>
  );
}
