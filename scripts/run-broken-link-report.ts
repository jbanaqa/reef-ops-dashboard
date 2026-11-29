import { loadEnvConfig } from "@next/env";

async function main() {
  const args = process.argv.slice(2);
  const preview = args.length === 1 && args[0] === "--dry-run";
  if (args.length && !preview) throw new Error("Unsupported broken-link report arguments.");
  loadEnvConfig(process.cwd());

  if (!preview && process.env.BROKEN_LINK_REPORT_ENABLED !== "true") {
    console.log("[broken-links] Daily storefront scan is disabled.");
    return;
  }

  const watchdog = setTimeout(() => {
    console.error("[broken-links] Scan exceeded its time limit. The previous report remains unchanged.");
    process.exit(1);
  }, 75_000);
  try {
    if (preview) {
      const { scanBrokenLinks } = await import("../lib/broken-links/crawl");
      const { parseBrokenLinkReport } = await import("../lib/broken-links/report");
      const { BROKEN_LINK_DAILY_SAMPLE } = await import("../lib/broken-links/types");
      const report = parseBrokenLinkReport(await scanBrokenLinks(BROKEN_LINK_DAILY_SAMPLE));
      console.log("[broken-links] Preview only; no report or storefront changes saved.");
      console.log(JSON.stringify(report, null, 2));
      if (!report.linksChecked) process.exitCode = 1;
      return;
    }

    const { prisma } = await import("../lib/prisma");
    try {
      const { runBrokenLinkReportTick } = await import("../lib/broken-links/runner");
      console.log("[broken-links]", await runBrokenLinkReportTick({ db: prisma }));
    } finally {
      await prisma.$disconnect();
    }
  } finally {
    clearTimeout(watchdog);
  }
}

main().catch(() => {
  // Don't log exception internals, DB connection details or storefront markup.
  console.error("[broken-links] Check failed. Verify the storefront is reachable and the Reef Ops migration is applied.");
  process.exitCode = 1;
});
