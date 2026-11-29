import {
  ALT_BATCH_SIZE,
  applyAltBatch,
  buildAltPlan,
  parseAltCandidates,
  type AltCandidate,
  type AltWriteGateway,
} from "./planner";

export type AltAuditReader = {
  productsPage(after: string | null): Promise<{ rows: unknown[]; next: string | null }>;
};
export type AltAuditGateway = AltAuditReader & AltWriteGateway;
export type AltSweepState = {
  scanAfter: string | null;
  scanPages: number;
  auditStartedAt: Date | null;
  pending: unknown;
  morePending: boolean;
  lastPhotoId: string | null;
  nextRunAt: Date;
};
type AltSweepStore = {
  save(next: AltSweepState, options?: { append?: unknown[]; clear?: boolean }): Promise<void>;
  rows(): AsyncIterable<unknown>;
};

const MINUTE = 60_000;
const AUDIT_INTERVAL = 24 * 60 * MINUTE;
const EXPIRY = 2 * 60 * MINUTE;
const RETRY_DELAY = 30 * MINUTE;
const MAX_QUEUED = 100;
const MAX_PAGES = 500;
const SHOPIFY_PAGINATION_LIMIT = 25_000;

function emptyState(nextRunAt: Date, lastPhotoId: string | null): AltSweepState {
  return { scanAfter: null, scanPages: 0, auditStartedAt: null, pending: [], morePending: false, nextRunAt, lastPhotoId };
}

function checkPage(page: { rows: unknown[]; next: string | null }, previous: string | null) {
  if (!Array.isArray(page.rows) || (page.next !== null && (
    typeof page.next !== "string" || !page.next || page.next === previous || !page.rows.length
  ))) throw new Error("Shopify did not confirm a complete catalog page.");
}

function summarize({ candidates, ...counts }: Awaited<ReturnType<typeof buildAltPlan>>) {
  if (counts.products >= SHOPIFY_PAGINATION_LIMIT) {
    throw new Error("Catalog reached Shopify's pagination limit, so shared photo ownership could not be confirmed.");
  }
  return { ...counts, eligible: candidates.length };
}

export async function runAltPreview(reader: AltAuditReader, options: {
  now?: () => number;
  budgetMs?: number;
} = {}) {
  const now = options.now ?? Date.now;
  const deadline = now() + (options.budgetMs ?? 180_000);
  async function* allRows() {
    let cursor: string | null = null;
    const seen = new Set<string>();
    for (let pageNumber = 0; pageNumber < MAX_PAGES && now() < deadline; pageNumber++) {
      const page = await reader.productsPage(cursor);
      checkPage(page, cursor);
      yield* page.rows;
      if (page.next === null) return;
      if (seen.has(page.next)) throw new Error("Shopify repeated an image audit cursor.");
      seen.add(page.next);
      cursor = page.next;
    }
    throw new Error("Shopify product image preview did not finish within its scan budget.");
  }
  const plan = await buildAltPlan(allRows());
  return { status: "preview" as const, ...summarize(plan), proposed: plan.candidates.slice(0, 12) };
}

function comparePhotoIds(a: string, b: string) {
  // Identical prefix and numeric suffixes; compare without losing large ID precision.
  return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
}

function nextCandidates(input: AltCandidate[], previous: string | null) {
  const sorted = input.sort((a, b) => comparePhotoIds(a.id, b.id));
  const start = previous === null ? 0 : sorted.findIndex(({ id }) => comparePhotoIds(id, previous) > 0);
  if (start <= 0) return sorted.slice(0, MAX_QUEUED);
  const endCount = Math.min(start, Math.max(0, MAX_QUEUED - (sorted.length - start)));
  return sorted.slice(start, start + MAX_QUEUED).concat(sorted.slice(0, endCount));
}

/** One bounded step while holding an exclusive lease. */
export async function runAltSweepStep(
  gateway: AltAuditGateway,
  state: AltSweepState,
  store: AltSweepStore,
  now: () => number = Date.now,
) {
  const after = (ms: number) => new Date(now() + ms);
  if (state.nextRunAt.getTime() > now()) return { status: "not-due" };

  const pending = parseAltCandidates(state.pending);
  if (state.scanAfter !== null || pending.length) {
    if (!state.auditStartedAt || now() - state.auditStartedAt.getTime() >= EXPIRY) {
      await store.save(emptyState(after(RETRY_DELAY), state.lastPhotoId), { clear: true });
      return { status: "expired; waiting for a fresh audit" };
    }
  }

  if (pending.length) {
    if (state.scanAfter !== null || state.scanPages || pending.length > MAX_QUEUED) throw new Error("Invalid saved image audit progress.");
    const batch = pending.slice(0, ALT_BATCH_SIZE);
    const result = await applyAltBatch(gateway, batch);
    const remaining = pending.slice(ALT_BATCH_SIZE);
    // An ambiguous write throws before advancing. The next run reads each
    // file again instead of replaying the previous mutation blindly.
    const lastPhotoId = batch[batch.length - 1].id;
    await store.save(remaining.length ? { ...state, pending: remaining, nextRunAt: after(0), lastPhotoId }
      : emptyState(after(state.morePending ? RETRY_DELAY : AUDIT_INTERVAL), lastPhotoId));
    return { status: "batch", ...result, remaining: remaining.length };
  }

  const auditStartedAt = state.auditStartedAt ?? after(0);
  const current = await gateway.productsPage(state.scanAfter);
  checkPage(current, state.scanAfter);
  if (current.next !== null) {
    if (state.scanPages + 1 >= MAX_PAGES) {
      await store.save(emptyState(after(RETRY_DELAY), state.lastPhotoId), { clear: true });
      throw new Error("Product image audit exceeded the catalog page limit.");
    }
    await store.save({ ...state, auditStartedAt, scanAfter: current.next, scanPages: state.scanPages + 1 }, { append: current.rows });
    return { status: "scanning", pages: state.scanPages + 1 };
  }

  async function* completeRows() {
    yield* store.rows();
    yield* current.rows;
  }
  const plan = await buildAltPlan(completeRows());
  const counts = summarize(plan);
  const queue = nextCandidates(plan.candidates, state.lastPhotoId);
  await store.save(queue.length ? {
    ...emptyState(after(0), state.lastPhotoId),
    auditStartedAt,
    pending: queue,
    morePending: plan.candidates.length > queue.length,
  } : emptyState(after(AUDIT_INTERVAL), state.lastPhotoId), { clear: true });
  return { status: "planned", ...counts, queued: queue.length };
}
