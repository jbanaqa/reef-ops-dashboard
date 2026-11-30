import { loadEnvConfig } from "@next/env";
import { readPostPurchaseConfig } from "../lib/post-purchase/offers";

async function main() {
  loadEnvConfig(process.cwd());
  const config = readPostPurchaseConfig(process.env);
  if (config?.selection !== "history") return;

  const watchdog = setTimeout(() => {
    console.error("[post-purchase] Recommendation refresh exceeded 45 seconds.");
    process.exit(1);
  }, 45_000);
  try {
    const { refreshPostPurchaseRecommendations } = await import("../lib/post-purchase/recommendation-store");
    const { prisma } = await import("../lib/prisma");
    try {
      const result = await refreshPostPurchaseRecommendations(prisma, config.shopDomain, Date.now());
      if (result.status === "refreshed") console.log("[post-purchase] Recommendation counts refreshed", result);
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
