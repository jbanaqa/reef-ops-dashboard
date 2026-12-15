import { loadEnvConfig } from "@next/env";

// Run this from the worker's environment. This script cannot issue cards,
// send notifications, change settings, or move either order cutoff.
async function preflight() {
  loadEnvConfig(process.cwd());
  const { readReefmasAccess } = await import("../lib/reefmas/gift-card");
  const { automationEnabled } = await import("../lib/reefmas/program");
  const access = await readReefmasAccess();
  console.log("[reefmas] Read-only Shopify access check", { ...access, workerEnabled: automationEnabled() });
  if (!access.canIssue || !access.canRead) process.exitCode = 1;
}
preflight().catch(() => {
  console.error("[reefmas] Could not confirm gift card access for Corals Anonymous.");
  process.exitCode = 1;
});
