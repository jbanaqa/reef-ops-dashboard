import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { areDashboardCredentialsValid, isDashboardRequestAuthorized } from "@/lib/dashboard-request-auth";
import {
  createDashboardSession,
  DASHBOARD_SESSION_MAX_AGE_SECONDS,
  POST_PURCHASE_DASHBOARD_COOKIE,
  verifyDashboardSession,
} from "@/lib/post-purchase/dashboard-session";
import OfferSignIn, { type OfferSignInState } from "./OfferSignIn";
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

const reportPath = "/post-purchase";
const sessionCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
  path: reportPath,
} as const;

async function hasReportSession() {
  const stored = (await cookies()).get(POST_PURCHASE_DASHBOARD_COOKIE);
  return verifyDashboardSession(stored?.value);
}

async function canManageOffers() {
  if (await hasReportSession()) return true;
  return isDashboardRequestAuthorized({ headers: await headers() }, { allowDisabled: false });
}

async function signIn(_previous: OfferSignInState, formData: FormData): Promise<OfferSignInState> {
  "use server";
  const username = formData.get("username");
  const password = formData.get("password");
  if (typeof username !== "string" || typeof password !== "string" ||
      username.length > 256 || password.length > 1024 ||
      !areDashboardCredentialsValid(username, password)) {
    return { error: "Check your Reef Ops username and password and try again." };
  }

  const token = createDashboardSession();
  if (!token) return { error: "Reef Ops sign-in is temporarily unavailable." };
  (await cookies()).set(POST_PURCHASE_DASHBOARD_COOKIE, token, {
    ...sessionCookieOptions,
    maxAge: DASHBOARD_SESSION_MAX_AGE_SECONDS,
  });
  redirect(reportPath);
}

async function signOut() {
  "use server";
  (await cookies()).set(POST_PURCHASE_DASHBOARD_COOKIE, "", { ...sessionCookieOptions, maxAge: 0 });
  redirect(reportPath);
}

async function updateOffers(input: { shop: string; paused: boolean }): Promise<UpdatePostPurchaseResult> {
  "use server";
  if (!(await canManageOffers())) {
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

export default async function PostPurchasePage({
  searchParams,
}: {
  searchParams: Promise<{ manage?: string | string[] }>;
}) {
  const [session, requested] = await Promise.all([hasReportSession(), searchParams]);
  const canManage = session || isDashboardRequestAuthorized({ headers: await headers() }, { allowDisabled: false });
  if (!canManage && requested.manage === "1") return <OfferSignIn signIn={signIn} />;

  const configured = new Set(readPostPurchaseConfigs(process.env).map(config => config.shopDomain));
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
      <PostPurchaseWorkspace shops={shops} canManage={canManage} updateOffers={updateOffers} signOut={session ? signOut : undefined} />
      {reports && <OfferRevenueReport stores={reports} />}
    </>
  );
}
