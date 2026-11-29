import { loadEnvConfig } from "@next/env";

async function main() {
  const args = process.argv.slice(2);
  const preview = args.length === 1 && args[0] === "--dry-run";
  if (args.length > 0 && !preview) {
    console.error("[product-image-alt] Use --dry-run to preview, or no arguments for the scheduled check.");
    process.exitCode = 1;
    return;
  }

  loadEnvConfig(process.cwd());
  if (!preview && process.env.PRODUCT_IMAGE_ALT_ENABLED !== "true") {
    console.log("[product-image-alt] Automatic alt text is disabled.");
    return;
  }
  if (!preview && process.env.PRODUCT_IMAGE_ALT_BOOSTER_PAUSED !== "true") {
    console.warn("[product-image-alt] Skipped: turn off Booster's image alt-text automation before enabling writes.");
    return;
  }

  const watchdog = setTimeout(() => {
    console.error(`[product-image-alt] ${preview ? "Preview" : "Scheduled check"} exceeded its time limit.`);
    process.exit(1);
  }, preview ? 240_000 : 90_000);

  try {
    const runtime = await import("../lib/product-image-alt/runtime");
    if (preview) {
      const result = await runtime.runProductImageAltPreview();
      console.log("[product-image-alt] Preview only; no Shopify image labels were changed.");
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    const { prisma } = await import("../lib/prisma");
    try {
      console.log("[product-image-alt]", await runtime.runProductImageAltTick());
    } finally {
      await prisma.$disconnect();
    }
  } finally {
    clearTimeout(watchdog);
  }
}

main().catch(() => {
  // Provider errors can contain a signed export URL. Do not print raw errors.
  console.error("[product-image-alt] Check failed. Verify Shopify access and, for scheduled runs, that the database migration has been applied.");
  process.exitCode = 1;
});
