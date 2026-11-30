import { getOfferDashboardRevenue, offerDashboardStores } from "@/lib/offer-revenue/dashboard-data";
import { verifyShopifyOfferReportSession } from "@/lib/offer-revenue/shopify-admin-session";
import { OFFER_REVENUE_TRACKING_START, selectOfferRevenueRange } from "@/lib/offer-revenue/ranges";

export const runtime = "nodejs";

const headers = {
  "Cache-Control": "private, no-store",
  "Vary": "Authorization",
  "X-Content-Type-Options": "nosniff",
};

export async function GET(request: Request) {
  const session = verifyShopifyOfferReportSession(request.headers.get("authorization"));
  const store = session && offerDashboardStores.find(candidate => candidate.shop === session.shop);
  if (!store) return Response.json({ error: "Open Reef Ops from your Shopify admin." }, { status: 401, headers });
  const query = new URL(request.url).searchParams;
  const { range, limits, error } = selectOfferRevenueRange({
    range: query.get("range"), from: query.get("from"), through: query.get("through"),
  }, new Date(), OFFER_REVENUE_TRACKING_START[store.shop]);
  if (error) return Response.json({ error }, { status: 400, headers });
  return Response.json({ ...await getOfferDashboardRevenue(store, range), range, limits }, { headers });
}