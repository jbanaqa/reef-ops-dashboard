import { isDashboardRequestAuthorized } from "@/lib/dashboard-request-auth";
import { prisma } from "@/lib/prisma";
import { getShopifyShopDomain } from "@/lib/shopify";
import { coralsShop } from "@/lib/reefmas/program";
import { readReefmasReport } from "@/lib/reefmas/report";

const headers = { "Cache-Control": "private, no-store" };
export async function GET(request: Request) {
  if (!isDashboardRequestAuthorized(request))
    return Response.json({ error: "Sign in required." }, { status: 401, headers });
  const brands = new URL(request.url).searchParams.getAll("brand");
  try {
    if (brands.length !== 1 || brands[0] !== "corals-anonymous" ||
        getShopifyShopDomain().toLowerCase() !== coralsShop) {
      return Response.json({ error: "Rewards unavailable for this store." }, { status: 404, headers });
    }
    return Response.json(await readReefmasReport(prisma), { headers });
  } catch {
    return Response.json({ error: "Could not load Reefmas rewards." }, { status: 503, headers });
  }
}
