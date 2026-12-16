import { spawn } from "node:child_process";

/**
 * Railway invokes this command from the existing cron service. Separate
 * child processes let each job retain its own environment loading,
 * Prisma cleanup, and time limits.
 */
function run(command: string, args: string[]) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: "inherit",
      shell: false,
      env: process.env,
    });

    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) {
        resolve();
        return;
      }

      reject(
        new Error(
          `${command} ${args.join(" ")} exited with ${
            signal ? `signal ${signal}` : `code ${code ?? "unknown"}`
          }`
        )
      );
    });
  });
}

async function main() {
  const runner = "node_modules/tsx/dist/cli.mjs";
  const tickStartedAt = Date.now();
  const failures: Array<{ job: string; error: Error }> = [];

  function recordFailure(job: string, error: unknown) {
    const failure =
      error instanceof Error ? error : new Error(String(error));
    failures.push({ job, error: failure });
    console.error(`[scheduled] ${job} failed:`, failure.message);
  }

  console.log("[scheduled] Running SKU synchronization.");
  try {
    await run(process.execPath, [runner, "scripts/run-sku-sync.ts"]);
  } catch (error) {
    recordFailure("SKU synchronization", error);
  }

  console.log("[scheduled] Running marketing worker.");
  try {
    await run(process.execPath, [runner, "scripts/run-marketing.ts"]);
  } catch (error) {
    recordFailure("Marketing worker", error);
  }

  console.log("[scheduled] Running Klaviyo open-history backfill batch.");
  try {
    await run(process.execPath, [runner, "scripts/run-engagement-backfill.ts"]);
  } catch (error) {
    recordFailure("Klaviyo open-history backfill", error);
  }

  console.log("[scheduled] Running collection rotation scheduler.");
  try {
    await run(process.execPath, [runner, "scripts/run-collection-rotations.ts"]);
  } catch (error) {
    recordFailure("Collection rotation scheduler", error);
  }

  console.log("[scheduled] Running sale rotation scheduler.");
  try {
    await run(process.execPath, [runner, "scripts/run-sale-rotation.ts"]);
  } catch (error) {
    recordFailure("Sale rotation scheduler", error);
  }

  if (process.env.REEF_OPS_POST_PURCHASE_RECOMMENDATIONS_ENABLED === "true" &&
      Date.now() - tickStartedAt < 165_000) {
    try {
      await run(process.execPath, [runner, "scripts/run-post-purchase-recommendations.ts"]);
    } catch {
      console.error("[scheduled] Post-purchase recommendations did not refresh. Checkout can proceed to order confirmation if the counts are unavailable.");
    }
  }

  if (process.env.PRODUCT_IMAGE_ALT_ENABLED === "true") {
    console.log("[scheduled] Running the product image alt-text check.");
    try {
      await run(process.execPath, [runner, "scripts/run-product-image-alt.ts"]);
    } catch {
      // An optional SEO task must not mark the other scheduled jobs as failed.
      console.error("[scheduled] Product image alt-text check did not complete. See its log above.");
    }
  }

  if (process.env.BROKEN_LINK_REPORT_ENABLED === "true") {
    // Leave room for the scanner's 75-second watchdog in the five-minute tick.
    if (Date.now() - tickStartedAt >= 210_000) {
      console.log("[scheduled] Deferring the broken-link report check to a quieter tick.");
    } else {
      try {
        await run(process.execPath, [runner, "scripts/run-broken-link-report.ts"]);
      } catch {
        // Storefront monitoring is independent of the operational cron jobs.
        console.error("[scheduled] Broken-link report check did not complete. See its log above.");
      }
    }
  }

  if (Date.now() - tickStartedAt < 220_000) {
    try {
      await run(process.execPath, [runner, "scripts/run-offer-revenue.ts"]);
    } catch {
      console.error("[scheduled] Offer revenue did not refresh. The prior report remains available.");
    }
  }

  if (Date.now() - tickStartedAt < 225_000) {
    try {
      await run(process.execPath, [runner, "scripts/run-reefmas-rewards.ts"]);
    } catch {
      console.error("[scheduled] Reefmas check did not complete. The prior report remains available.");
    }
  }

  if (process.env.WHOLESALE_APPLICATIONS_ENABLED === "true" && Date.now() - tickStartedAt < 250_000) {
    try {
      await run(process.execPath, [runner, "scripts/run-wholesale-alerts.ts"]);
    } catch {
      console.error("[scheduled] Wholesale alert retries did not complete. Applications remain in the inbox.");
    }
  }

  if (failures.length) {
    const summary = failures
      .map(({ job, error }) => `${job}: ${error.message}`)
      .join("; ");
    throw new Error(
      `${failures.length} scheduled job${
        failures.length === 1 ? "" : "s"
      } failed. ${summary}`
    );
  }

  console.log("[scheduled] Scheduled jobs completed.");
}

main().catch((error) => {
  console.error("[scheduled] Scheduled jobs failed:", error);
  process.exitCode = 1;
});
