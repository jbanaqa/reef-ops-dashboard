import type { PrismaClient } from "@/app/generated/prisma/client";
import { BROKEN_LINK_STORE_ORIGIN, type BrokenLinkReport } from "./types";

export const BROKEN_LINK_REPORT_ID = "corals-anonymous";

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid broken-link report.");
  return value as Record<string, unknown>;
}

function count(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("Invalid broken-link count.");
  return value;
}

function timestamp(value: unknown) {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) throw new Error("Invalid broken-link report date.");
  return value;
}

function storefrontUrl(value: unknown) {
  const url = typeof value === "string" && value.length <= 1024 ? URL.parse(value) : null;
  if (!url || url.origin !== BROKEN_LINK_STORE_ORIGIN || url.username || url.password || url.search || url.hash || url.href !== value) {
    throw new Error("Unexpected URL in the broken-link report.");
  }
  return url.href;
}

// Treat stored data as untrusted. The dashboard never turns arbitrary strings
// from HTML or the database into external links.
export function parseBrokenLinkReport(value: unknown): BrokenLinkReport {
  const report = record(value);
  const startedAt = timestamp(report.startedAt);
  const finishedAt = timestamp(report.finishedAt);
  const pagesScanned = count(report.pagesScanned);
  const linksChecked = count(report.linksChecked);
  const unverified = count(report.unverified);
  if (Date.parse(finishedAt) < Date.parse(startedAt) || pagesScanned > 100 || linksChecked + unverified > 250 || typeof report.incomplete !== "boolean" ||
      !Array.isArray(report.issues) || report.issues.length > Math.min(linksChecked, 250)) {
    throw new Error("Invalid broken-link report summary.");
  }
  const seen = new Set<string>();
  const issues = report.issues.map((item) => {
    const issue = record(item);
    const url = storefrontUrl(issue.url);
    if ((issue.status !== 404 && issue.status !== 410) || seen.has(url) ||
        !Array.isArray(issue.sources) || issue.sources.length === 0 || issue.sources.length > 12) {
      throw new Error("Invalid broken-link issue.");
    }
    seen.add(url);
    const sourceCount = count(issue.sourceCount);
    const sources = issue.sources.map(storefrontUrl);
    if (sourceCount < sources.length || sourceCount > pagesScanned || new Set(sources).size !== sources.length) {
      throw new Error("Invalid broken-link issue sources.");
    }
    return { url, status: issue.status, sourceCount, sources } as const;
  });
  return { startedAt, finishedAt, pagesScanned, linksChecked, unverified, incomplete: report.incomplete, issues };
}

export async function getLatestBrokenLinkReport(db?: PrismaClient): Promise<BrokenLinkReport | null> {
  const database = db ?? (await import("../prisma")).prisma;
  const row = await database.brokenLinkReportState.findUnique({
    where: { id: BROKEN_LINK_REPORT_ID },
    select: { report: true },
  });
  return row?.report == null ? null : parseBrokenLinkReport(row.report);
}
