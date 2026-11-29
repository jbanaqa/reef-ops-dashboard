import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@/app/generated/prisma/client";
import { createShopifyAltGateway } from "./shopify";
import { runAltPreview, runAltSweepStep, type AltAuditGateway, type AltSweepState } from "./sweep";
import { parseAltCandidates } from "./planner";

const SWEEP_ID = "corals-anonymous-product-photos";
// Longer than the hard runner deadline (90s); allows recovery if it is killed.
const LEASE_MS = 180_000;

export function runProductImageAltPreview() {
  return runAltPreview(createShopifyAltGateway());
}

export async function runProductImageAltTick(dependencies: { gateway?: AltAuditGateway; db?: PrismaClient } = {}) {
  if (process.env.PRODUCT_IMAGE_ALT_ENABLED !== "true" || process.env.PRODUCT_IMAGE_ALT_BOOSTER_PAUSED !== "true") {
    return { status: "disabled" };
  }
  const gateway = dependencies.gateway ?? createShopifyAltGateway();
  const prisma = dependencies.db ?? (await import("../prisma")).prisma;
  const state = prisma.productImageAltSweep;
  const now = new Date();
  const leaseToken = randomUUID();
  // Insert races are harmless. The following conditional write is the lock.
  await state.createMany({ data: [{ id: SWEEP_ID, nextRunAt: now }], skipDuplicates: true });
  const claimed = await state.updateMany({
    where: {
      id: SWEEP_ID,
      nextRunAt: { lte: now },
      OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
    },
    data: { leaseToken, leaseUntil: new Date(now.getTime() + LEASE_MS) },
  });
  if (!claimed.count) return { status: "not-due-or-in-progress" };

  try {
    let snapshot: AltSweepState = await state.findFirstOrThrow({ where: { id: SWEEP_ID, leaseToken } });
    const store = {
      async save(next: AltSweepState, options?: { append?: unknown[]; clear?: boolean }) {
        await prisma.$transaction(async (tx) => {
          const saved = await tx.productImageAltSweep.updateMany({
            where: { id: SWEEP_ID, leaseToken, leaseUntil: { gt: new Date() } },
            data: { ...next, pending: parseAltCandidates(next.pending) },
          });
          if (!saved.count) throw new Error("Product image audit no longer holds its processing lease.");
          if (options?.clear) await tx.productImageAltSweepPage.deleteMany({ where: { sweepId: SWEEP_ID } });
          if (options?.append) await tx.productImageAltSweepPage.create({
            data: { sweepId: SWEEP_ID, page: next.scanPages, rows: options.append as Prisma.InputJsonArray },
          });
        });
        snapshot = next;
      },
      async *rows() {
        const pages = await prisma.productImageAltSweepPage.findMany({ where: { sweepId: SWEEP_ID }, orderBy: { page: "asc" } });
        if (pages.length !== snapshot.scanPages) throw new Error("Product image audit has missing saved pages.");
        for (const [index, page] of pages.entries()) {
          if (page.page !== index + 1 || !Array.isArray(page.rows)) throw new Error("Invalid saved product image audit page.");
          yield* page.rows;
        }
      },
    };
    // Checkpoint after each Shopify page. Don't delay the other cron tasks,
    // and don't perform any file updates in the same tick as scan completion.
    const deadline = Date.now() + 45_000;
    let result = await runAltSweepStep(gateway, snapshot, store);
    for (let i = 1; i < 12 && result.status === "scanning" && Date.now() < deadline; i++) {
      result = await runAltSweepStep(gateway, snapshot, store);
    }
    return result;
  } finally {
    await state.updateMany({ where: { id: SWEEP_ID, leaseToken }, data: { leaseToken: null, leaseUntil: null } });
  }
}
