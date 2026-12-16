import type { Prisma, PrismaClient } from "@/app/generated/prisma/client";
import { applicationFilters } from "./filters";
import { statuses, type WholesaleStatus, type WholesaleDetail, type WholesaleSummary } from "./types";
import { json, limitedBody, RequestError } from "./http";

const summarySelect = {
  id: true, number: true, legacyNumber: true, submittedAt: true, contactName: true,
  companyName: true, email: true, status: true, notification: true, setupPending: true, setupCompletedAt: true,
  permit: { select: { applicationId: true } },
} as const;
const detailSelect = {
  ...summarySelect, address1: true, address2: true, city: true, state: true, zip: true, phone: true,
  website: true, referral: true, supplierChallenges: true, productInterests: true, version: true,
  events: { select: { status: true, comment: true, createdAt: true, imported:true },
    orderBy: [{createdAt: "desc"}, {id: "desc"}] },
} satisfies Prisma.WholesaleApplicationSelect;

function summary(row: Prisma.WholesaleApplicationGetPayload<{ select: typeof summarySelect }>): WholesaleSummary {
  return {
    id: row.id, submittedAt: row.submittedAt.toISOString(), contactName: row.contactName,
    companyName: row.companyName, email: row.email, status: row.status as WholesaleStatus,
    reference: row.legacyNumber == null ? "W-" + row.number : "#" + row.legacyNumber,
    hasPermit: !!row.permit, notification: row.notification,
    setupPending: row.setupPending, setupCompletedAt: row.setupCompletedAt?.toISOString() ?? null,
  };
}

export async function listApplications(db: PrismaClient, url: URL, searchTerm = "") {
  const status = url.searchParams.get("status") || "INBOX";
  const { filter, where } = applicationFilters(status, searchTerm);
  const page = Number(url.searchParams.get("page") || "1");
  const pageSize = 25;
  if (!Number.isInteger(page) || page < 1 || page > 100000) throw new RequestError("Invalid page.");
  const totals = db.wholesaleApplication.groupBy({ by: ["status", "setupPending"], where: filter, _count: true });
  const [items, groups] = await db.$transaction([
    db.wholesaleApplication.findMany({
      where, select: summarySelect, orderBy: [{ submittedAt: "desc" }, {number: "desc"}],
      take: pageSize, skip: (page-1) * pageSize,
    }),
    totals,
  ], { isolationLevel: "RepeatableRead" });
  const counts: Record<string,number> = Object.fromEntries(statuses.map(s => [s, 0]));
  counts.SETUP = 0;
  for (const group of groups) {
    counts[group.status] += group._count;
    if (group.status === "APPROVED" && group.setupPending) counts.SETUP += group._count;
  }
  counts.INBOX = counts.PENDING_APPROVAL + counts.PENDING + counts.SETUP;
  counts.ALL = groups.reduce((sum,g) => sum + g._count, 0) - counts.TRASH;
  return json({ items: items.map(summary), total: counts[status], pageSize, counts });
}

export async function applicationDetail(db: Prisma.TransactionClient, id: string): Promise<WholesaleDetail> {
  const row = await db.wholesaleApplication.findUnique({where: {id}, select: detailSelect});
  if (!row) throw new RequestError("Application not found.", 404);
  const { address1, address2, city, state, zip, phone, website, referral, supplierChallenges, productInterests, version } = row;
  return {
    ...summary(row), address1, address2, city, state, zip, phone, website, referral, supplierChallenges, productInterests, version,
    events: row.events.map(event => ({
      status: event.status as WholesaleDetail["events"][number]["status"],
      comment: event.comment, createdAt: event.createdAt.toISOString(), imported:event.imported,
    })),
  };
}

export async function updateReview(db: PrismaClient, id: string, request: Request) {
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    throw new RequestError("Expected a review update.", 415);
  }
  const body = await limitedBody(request, 16384);
  let input;
  try { input = JSON.parse(body.toString("utf8")); } catch { throw new RequestError("Invalid review."); }
  const {status, version, comment = "", setupDone = false} = input ?? {};
  if (!statuses.includes(status) || !Number.isInteger(version) || version < 1 || version > 2147483646 ||
      typeof setupDone !== "boolean" || (setupDone && status !== "APPROVED") ||
      typeof comment !== "string" || comment.length > 2000 || comment.includes("\0")) {
    throw new RequestError("Check the review status and comment.");
  }
  return db.$transaction(async tx => {
    const current = await tx.wholesaleApplication.findUnique({
      where: {id}, select: {status:true, version:true, setupPending:true, setupCompletedAt:true,
        permit: { select: {applicationId:true} }},
    });
    if (!current || current.version !== version) throw new RequestError("This application changed. Reload before saving.", 409);
    const approving = status === "APPROVED" && current.status !== "APPROVED";
    if (approving && !current.permit) throw new RequestError("Attach the reseller permit before approving.");
    if (setupDone && !current.setupPending) throw new RequestError("Save approval before confirming account setup.");
    if (status === current.status && !comment.trim() && !setupDone) throw new RequestError("No changes to save.");
    // Only a new approval starts the handoff. Historical approvals never imply a new welcome email.
    const setupPending = status === "APPROVED" && !setupDone && (approving || current.setupPending);
    const result = await tx.wholesaleApplication.updateMany({
      where: { id, version }, data: { status, version: { increment: 1 }, setupPending,
        ...(setupDone ? {setupCompletedAt: new Date()} : {}) },
    });
    if (!result.count) throw new RequestError("This application changed. Reload before saving.", 409);
    const eventNote = setupDone ? "Staff confirmed Shopify account setup and customer sign-in instructions." :
      approving ? "Approved. Shopify account setup needs confirmation." : "";
    await tx.wholesaleEvent.create({ data: {applicationId: id, status, comment: [eventNote, comment.trim()].filter(Boolean).join("\n")} });
    return applicationDetail(tx, id);
  });
}
