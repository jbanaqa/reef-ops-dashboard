import { loadEnvConfig } from "@next/env";

async function main() {
  loadEnvConfig(process.cwd());
  const { syncReefmas } = await import("../lib/reefmas/sync");
  const { processReefmasRewards } = await import("../lib/reefmas/issuance");
  const { prisma } = await import("../lib/prisma");
  const watchdog = setTimeout(() => {
    console.error("[reefmas] Order scan timed out. The next tick can resume it.");
    process.exit(1);
  }, 55_000);
  try {
    const deadline = Date.now() + 32_000;
    const result = await syncReefmas(prisma);
    const rewards = await processReefmasRewards(prisma, undefined, deadline);
    if (result) console.log("[reefmas] Order scan", { ...result, ...rewards });
  } finally {
    clearTimeout(watchdog);
    await prisma.$disconnect();
  }
}

main().catch(() => {
  console.error("[reefmas] Could not complete the reward check.");
  process.exitCode = 1;
});
