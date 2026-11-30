import { loadEnvConfig } from "@next/env";
import { readPostPurchaseConfigs } from "../lib/post-purchase/offers";

async function main() {
  loadEnvConfig(process.cwd());
  const configs = readPostPurchaseConfigs(process.env).filter(config => config.selection === "history");
  if (!configs.length) return;

  const watchdog = setTimeout(() => {
    console.error("[post-purchase] Recommendation refresh exceeded 45 seconds.");
    process.exit(1);
  }, 45_000);
  try {
    const { refreshPostPurchaseRecommendationsForShops } = await import("../lib/post-purchase/recommendation-store");
    const { prisma } = await import("../lib/prisma");
    try {
      const results = await refreshPostPurchaseRecommendationsForShops(prisma, configs.map(config => config.shopDomain), Date.now());
      for (const [index, outcome] of results.entries()) {
        if (outcome.status === "fulfilled") {
          if (outcome.value.result.status === "refreshed")
            console.log("[post-purchase] Recommendation counts refreshed", outcome.value);
        } else {
          console.error("[post-purchase] Recommendation refresh failed for configured shop", configs[index].shopDomain);
          process.exitCode = 1;
        }
      }
    } finally {
      await prisma.$disconnect();
    }
  } finally {
    clearTimeout(watchdog);
  }
}

main().catch(() => {
  console.error("[post-purchase] Recommendation refresh failed. Check database availability and the scheduled job configuration.");
  process.exitCode = 1;
});
