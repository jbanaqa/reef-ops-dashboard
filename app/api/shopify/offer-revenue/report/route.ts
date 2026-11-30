import { getOfferDashboardRevenue, offerDashboardStores } from "@/lib/offer-revenue/dashboard-data";
import { verifyShopifyOfferReportSession } from "@/lib/offer-revenue/shopify-admin-session";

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
  return Response.json(await getOfferDashboardRevenue(store), { headers });
}