import { loadEnvConfig } from "@next/env";

async function main() {
  loadEnvConfig(process.cwd());
  const { syncReefmas } = await import("../lib/reefmas/sync");
  const { prisma } = await import("../lib/prisma");
  const watchdog = setTimeout(() => {
    console.error("[reefmas] Order scan timed out. The next tick can resume it.");
    process.exit(1);
  }, 55_000);
  try {
    const result = await syncReefmas(prisma);
    if (result) console.log("[reefmas] Simulation only", result);
  } finally {
    clearTimeout(watchdog);
    await prisma.$disconnect();
  }
}

main().catch(() => {
  console.error("[reefmas] Could not refresh the reward simulation.");
  process.exitCode = 1;
});
