import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@/app/generated/prisma/client";
import { scanBrokenLinks } from "./crawl";
import { BROKEN_LINK_REPORT_ID, parseBrokenLinkReport } from "./report";
import { BROKEN_LINK_DAILY_SAMPLE, type BrokenLinkReport } from "./types";

const DAY_MS = 24 * 60 * 60_000;
const RETRY_MS = 60 * 60_000;
// Longer than the runner's hard time limit. Allows the next process to
// recover a scan stopped by the cron service or by a deployment.
const LEASE_MS = 180_000;

export async function runBrokenLinkReportTick(options: {
  db?: PrismaClient;
  scan?: () => Promise<BrokenLinkReport>;
  now?: () => Date;
} = {}) {
  if (process.env.BROKEN_LINK_REPORT_ENABLED !== "true") return { status: "disabled" };

  const db = options.db ?? (await import("../prisma")).prisma;
  const state = db.brokenLinkReportState;
  const id = BROKEN_LINK_REPORT_ID;
  const now = options.now ?? (() => new Date());
  const startedAt = now();
  const leaseToken = randomUUID();
  await state.createMany({ data: [{ id, nextScanAt: startedAt }], skipDuplicates: true });
  const lease = await state.updateMany({
    where: { id, nextScanAt: { lte: startedAt }, OR: [{ leaseUntil: null }, { leaseUntil: { lte: startedAt } }] },
    data: { leaseToken, leaseUntil: new Date(startedAt.getTime() + LEASE_MS) },
  });
  if (!lease.count) return { status: "not-due-or-in-progress" };

  try {
    const result = options.scan ? await options.scan() : await scanBrokenLinks(BROKEN_LINK_DAILY_SAMPLE);
    const report = parseBrokenLinkReport(result);
    const useful = report.pagesScanned > 0 && report.linksChecked > 0;
    const finishedAt = now();
    const saved = await state.updateMany({
      where: { id, leaseToken, leaseUntil: { gt: finishedAt } },
      data: {
        // Keep the last useful result if the site was unreachable or a run
        // could not verify any links.
        ...(useful ? { report } : {}),
        nextScanAt: new Date(finishedAt.getTime() + (useful ? DAY_MS : RETRY_MS)),
        leaseToken: null,
        leaseUntil: null,
      },
    });
    if (!saved.count) return { status: "scan-superseded" };
    return { status: useful ? "saved" : "no-verifiable-links", pagesScanned: report.pagesScanned, linksChecked: report.linksChecked,
      broken: report.issues.length, unverified: report.unverified, incomplete: report.incomplete };
  } catch (error) {
    await state.updateMany({
      where: { id, leaseToken },
      data: { nextScanAt: new Date(now().getTime() + RETRY_MS), leaseToken: null, leaseUntil: null },
    });
    throw error;
  }
}
