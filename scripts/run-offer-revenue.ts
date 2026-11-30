import { loadEnvConfig } from "@next/env";

async function main() {
  loadEnvConfig(process.cwd());
  const { OFFER_REVENUE_SHOPS, refreshOfferRevenueReport } = await import("../lib/offer-revenue/report-store");
  const { prisma } = await import("../lib/prisma");
  const watchdog = setTimeout(() => {
    console.error("[offer-revenue] Revenue refresh exceeded the allotted time.");
    process.exit(1);
  }, 60_000);
  try {
    const now = new Date();
    const results = await Promise.allSettled(OFFER_REVENUE_SHOPS.map(async shop => {
      const fresh = await refreshOfferRevenueReport(shop, now);
      if (fresh) console.log("[offer-revenue] Refreshed paid order activity", { shop, rows: fresh });
    }));
    for (const [index, result] of results.entries()) {
      if (result.status === "rejected") {
        const error = result.reason;
        const detail = error instanceof Error ? error.message : "Unknown refresh error.";
        console.error("[offer-revenue] Could not refresh", OFFER_REVENUE_SHOPS[index], detail);
        process.exitCode = 1;
      }
    }
  } finally {
    clearTimeout(watchdog);
    await prisma.$disconnect();
  }
}

main().catch(() => {
  console.error("[offer-revenue] Could not start the revenue refresh.");
  process.exitCode = 1;
});
