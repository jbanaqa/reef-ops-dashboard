import assert from "node:assert/strict";
import test from "node:test";

import { applyAltBatch, buildAltPlan } from "../lib/product-image-alt/planner";
import { runAltPreview, runAltSweepStep, type AltAuditGateway, type AltSweepState } from "../lib/product-image-alt/sweep";

const productId = (id: number) => `gid://shopify/Product/${id}`;
const imageId = (id: number) => `gid://shopify/MediaImage/${id}`;
const title = "Ocellaris Clownfish";

function candidate(id: number, owner = 1, alt = title) {
  return { id: imageId(id), productId: productId(owner), alt };
}

function product(id: number, fields: Record<string, unknown> = {}) {
  return {
    __typename: "Product",
    id: productId(id),
    title,
    status: "ACTIVE",
    onlineStoreUrl: "https://coralsanonymous.com/products/ocellaris-clownfish",
    ...fields,
  };
}

function imageFor(id: number, owner: number, fields: Record<string, unknown> = {}) {
  return {
    __typename: "MediaImage",
    ...currentImage(id),
    __parentId: productId(owner),
    ...fields,
  };
}

function currentImage(id: number, alt: string | null = null, fileStatus = "READY") {
  return { id: imageId(id), alt, fileStatus };
}

function liveProduct(id: number, mediaIds = [40, 41, 42, 43, 44].map(imageId)) {
  return { ...product(id), mediaIds };
}

async function* rows(...fixtures: unknown[]) {
  yield* fixtures;
}

type Gateway = Parameters<typeof applyAltBatch>[0];

function withProductReads(gateway: Omit<Gateway, "currentProducts">): Gateway {
  return {
    async currentProducts(ids) {
      return ids.map((id) => ({ ...liveProduct(1), id }));
    },
    ...gateway,
  };
}

test("storefront plan only proposes plain, title-based labels for unset ready photos", async () => {
  const plan = await buildAltPlan(rows(
    imageFor(40, 1), // Product and attachment lines may arrive out of order.
    product(1, { title: "  Ocellaris\u00a0\tClownfish \n (Tank Bred) " }),
    imageFor(41, 1, { alt: "  Existing staff description  " }),
    imageFor(42, 1, { alt: "" }),
    imageFor(43, 1, { alt: "   " }),
    imageFor(44, 1, { fileStatus: "PROCESSING" }),
    { __typename: "Video", id: "gid://shopify/Video/45", __parentId: productId(1) },
    { __typename: "ExternalVideo", id: "gid://shopify/ExternalVideo/46", __parentId: productId(1) },
    { __typename: "Model3d", id: "gid://shopify/Model3d/47", __parentId: productId(1) },
    product(2, { status: "DRAFT", onlineStoreUrl: null }),
    imageFor(48, 2),
    product(3, { onlineStoreUrl: null }),
    imageFor(49, 3),
    product(4, { status: "ARCHIVED", onlineStoreUrl: null }),
    imageFor(50, 4),
  ));

  assert.equal(plan.products, 4);
  assert.equal(plan.images, 8);
  assert.equal(plan.shared, 0);
  assert.equal(plan.explicitlyEmpty, 2);
  assert.deepEqual(plan.candidates, [candidate(40, 1, "Ocellaris Clownfish (Tank Bred)")]);
});

test("file-global edits skip shared files even when the second owner is archived or unpublished", async () => {
  const plan = await buildAltPlan(rows(
    product(1),
    imageFor(40, 1),
    imageFor(41, 1),
    imageFor(42, 1),
    imageFor(42, 1),
    product(2, { title: "Different fish", status: "ARCHIVED", onlineStoreUrl: null }),
    imageFor(40, 2),
    product(3, { title: "Another fish", onlineStoreUrl: null }),
    imageFor(41, 3),
  ));

  assert.equal(plan.images, 3);
  assert.equal(plan.shared, 2);
  assert.deepEqual(plan.candidates, [candidate(42)]);
});

test("blank and excessively long titles are not turned into placeholders or truncated", async () => {
  const longest = "🐠".repeat(125);
  const plan = await buildAltPlan(rows(
    product(1, { title: " \t \u00a0" }),
    imageFor(40, 1),
    product(2, { title: "X".repeat(126) }),
    imageFor(41, 2),
    product(3, { title: longest }),
    imageFor(42, 3),
  ));
  assert.deepEqual(plan.candidates, [candidate(42, 3, longest)]);
});

test("an incomplete audit cannot silently drop ownership evidence", async () => {
  for (const malformed of [
    { ...imageFor(40, 2) }, // missing parent, so we cannot determine true ownership
    imageFor(40, 1, { __parentId: null }),
    imageFor(40, 1, { alt: undefined }),
    imageFor(40, 1, { fileStatus: undefined }),
    imageFor(40, 1, { id: "gid://not-shopify/MediaImage/40" }),
    product(2, { onlineStoreUrl: undefined }),
    "not a Shopify row",
  ]) {
    await assert.rejects(buildAltPlan(rows(product(1), imageFor(40, 1), malformed)));
  }

  const truncated = async function* () {
    yield product(1);
    yield imageFor(40, 1);
    throw new Error("truncated audit stream");
  };
  await assert.rejects(buildAltPlan(truncated()), /truncated audit stream/);
});

test("batch rechecks Shopify before writing and never overwrites newly edited or explicit blanks", async () => {
  const changes = [40, 41, 42, 43, 44].map((id) => candidate(id));
  const calls: unknown[] = [];
  const report = await applyAltBatch(withProductReads({
    async currentImages(ids) {
      calls.push(ids);
      return [
        currentImage(40, "Manually described after the audit"),
        currentImage(41, ""),
        null,
        currentImage(43, null, "FAILED"),
        currentImage(44),
      ];
    },
    async writeAlts(batch) {
      calls.push(batch);
      return { updatedIds: [imageId(44)], errors: [] };
    },
  }), changes);

  assert.deepEqual(calls, [changes.map(({ id }) => id), [{ id: imageId(44), alt: title }]]);
  assert.deepEqual(report, { updated: 1, skipped: 4, rejected: 0 });
});

test("product removal, a title edit, a detached image or a publishing change invalidates a stale proposal", async () => {
  const changes = [1, 2, 3, 4, 5, 6].map((id) => candidate(39 + id, id));
  const result = await applyAltBatch({
    async currentProducts(ids) {
      assert.deepEqual(ids, changes.map((change) => change.productId));
      return [
        null,
        { ...liveProduct(2), title: "A new product title" },
        { ...liveProduct(3), status: "ARCHIVED" },
        { ...liveProduct(4), onlineStoreUrl: null },
        liveProduct(5, [imageId(88)]),
        liveProduct(6, [imageId(45)]),
      ];
    },
    async currentImages(ids) {
      return ids.map((id) => ({ ...currentImage(40), id }));
    },
    async writeAlts(batch) {
      assert.deepEqual(batch, [{ id: imageId(45), alt: title }]);
      return { updatedIds: [imageId(45)], errors: [] };
    },
  }, changes);
  assert.deepEqual(result, { updated: 1, skipped: 5, rejected: 0 });
});

test("all-blank plan versus no longer blank: no writes are attempted when nothing remains eligible", async () => {
  let reads = 0;
  const gateway = withProductReads({
    async currentImages() {
      reads++;
      return [currentImage(40, "Already filled")];
    },
    async writeAlts(): Promise<never> {
      assert.fail("should not send an empty mutation");
    },
  });
  assert.deepEqual(await applyAltBatch(gateway, []), { updated: 0, skipped: 0, rejected: 0 });
  assert.equal(reads, 0);
  assert.deepEqual(
    await applyAltBatch(gateway, [candidate(40)]),
    { updated: 0, skipped: 1, rejected: 0 },
  );
  assert.equal(reads, 1);
});

test("Shopify rejection is not counted as a successful write", async () => {
  const choice = candidate(40);
  const result = await applyAltBatch(withProductReads({
    async currentImages() {
      return [currentImage(40)];
    },
    async writeAlts(batch) {
      assert.deepEqual(batch, [{ id: imageId(40), alt: title }]);
      return {
        updatedIds: [],
        errors: [{ field: ["files", "0", "alt"], message: "File not ready" }],
      };
    },
  }), [choice]);
  assert.deepEqual(result, { updated: 0, skipped: 0, rejected: 1 });
});

test("an uncertain write is not blindly retried; a later attempt rereads the current file", async () => {
  const choice = candidate(40);
  let alt: string | null = null;
  let writes = 0;
  const gateway = withProductReads({
    async currentImages() {
      return [currentImage(40, alt)];
    },
    async writeAlts(): Promise<never> {
      writes++;
      alt = choice.alt;
      throw new Error("connection closed before acknowledgement");
    },
  });
  await assert.rejects(applyAltBatch(gateway, [choice]), /connection closed/);
  assert.equal(writes, 1);
  assert.deepEqual(await applyAltBatch(gateway, [choice]), { updated: 0, skipped: 1, rejected: 0 });
  assert.equal(writes, 1);
});

test("batch inputs and unexpected file IDs cannot lead to an update of an unrelated file", async () => {
  const choice = candidate(40);
  let writes = 0;
  const gateway = withProductReads({
    async currentImages() {
      return [currentImage(999)];
    },
    async writeAlts() {
      writes++;
      return { updatedIds: [imageId(40)], errors: [] };
    },
  });
  await assert.rejects(applyAltBatch(gateway, [{ ...choice, id: productId(40) }]));
  await assert.rejects(applyAltBatch(gateway, [{ ...choice, productId: imageId(40) }]));
  await assert.rejects(applyAltBatch(gateway, [{ ...choice, alt: " " }]));
  await assert.rejects(applyAltBatch(gateway, [choice, choice]));
  await assert.rejects(applyAltBatch(gateway, Array.from({ length: 11 }, (_, i) => candidate(i + 40))));
  await assert.rejects(applyAltBatch(gateway, [choice]));
  assert.equal(writes, 0);
});

const nextCursor = "next-audit-page";
const fiveMinutes = 5 * 60 * 1000;

function sweepState(now: number, extra: Partial<AltSweepState> = {}): AltSweepState {
  return {
    nextRunAt: new Date(now), scanAfter: null, scanPages: 0, auditStartedAt: null,
    pending: [], morePending: false, lastPhotoId: null, ...extra,
  };
}

function sweepStore(state: AltSweepState, fixtures: unknown[] = []) {
  let checkpoint = fixtures;
  return {
    get state() { return state; },
    get checkpoint() { return checkpoint; },
    async save(next: AltSweepState, options?: { append?: unknown[]; clear?: boolean }) {
      state = next;
      if (options?.clear) checkpoint = [];
      if (options?.append) checkpoint = [...checkpoint, ...options.append];
    },
    rows() { return rows(...checkpoint); },
  };
}

function sweepGateway(overrides: Partial<AltAuditGateway> = {}): AltAuditGateway {
  return {
    async productsPage(after) {
      assert.equal(after, null);
      return { rows: [product(1), imageFor(40, 1)], next: null };
    },
    async currentProducts(ids) { return ids.map((id) => ({ ...liveProduct(1), id })); },
    async currentImages() { return [currentImage(40)]; },
    async writeAlts(): Promise<never> { assert.fail("unexpected storefront write"); },
    ...overrides,
  };
}

test("preview reads every page, including unpublished sharing, without calling the write APIs", async () => {
  const cursors: (string | null)[] = [];
  const gateway = sweepGateway({
    async productsPage(after) {
      cursors.push(after);
      return after === null ? { rows: [product(1), imageFor(40, 1), imageFor(41, 1)], next: nextCursor }
        : { rows: [product(2, { status: "ARCHIVED", onlineStoreUrl: null }), imageFor(41, 2)], next: null };
    },
    async currentProducts(): Promise<never> { assert.fail("preview must only use audit reads"); },
  });
  const result = await runAltPreview(gateway);
  assert.deepEqual(cursors, [null, nextCursor]);
  assert.equal(result.status, "preview");
  if (result.status === "preview") {
    assert.equal(result.eligible, 1);
    assert.deepEqual(result.proposed, [candidate(40)]);
  }
});

test("a preview with an invalid cursor or an exceeded time budget does not expose a partial plan", async () => {
  let now = Date.UTC(2026, 10, 27);
  const slow = sweepGateway({
    async productsPage() {
      now += 10_000;
      return { rows: [product(1), imageFor(40, 1)], next: nextCursor };
    },
  });
  await assert.rejects(runAltPreview(slow, { now: () => now, budgetMs: 1_000 }), /scan budget/);
  const repeated = sweepGateway({
    async productsPage(after) {
      const id = after === null ? 1 : 2;
      return { rows: [product(id), imageFor(39 + id, id)], next: nextCursor };
    },
  });
  await assert.rejects(runAltPreview(repeated), /complete catalog page/);
});

test("scheduled steps save a no-write audit first, then process a batch and wait before scanning again", async () => {
  let now = Date.UTC(2026, 10, 27);
  const store = sweepStore(sweepState(now));
  const cursors: (string | null)[] = [];
  let writes = 0;
  const gateway = sweepGateway({
    async productsPage(after) {
      cursors.push(after);
      return after === null ? { rows: [product(1), imageFor(40, 1), imageFor(41, 1)], next: nextCursor }
        : { rows: [product(2, { status: "DRAFT", onlineStoreUrl: null }), imageFor(41, 2)], next: null };
    },
    async writeAlts(changes) {
      writes++;
      assert.deepEqual(changes, [{ id: imageId(40), alt: title }]);
      return { updatedIds: [imageId(40)], errors: [] };
    },
  });

  await runAltSweepStep(gateway, store.state, store, () => now);
  assert.equal(store.state.scanAfter, nextCursor);
  assert.equal(store.state.scanPages, 1);
  assert.equal(store.checkpoint.length, 3);
  assert.deepEqual(store.state.pending, []);
  assert.equal(writes, 0);
  now += fiveMinutes;
  const planned = await runAltSweepStep(gateway, store.state, store, () => now);
  assert.equal(planned.status, "planned");
  assert.deepEqual(store.state.pending, [candidate(40)]);
  assert.equal(store.checkpoint.length, 0);
  assert.equal(writes, 0);
  now += fiveMinutes;
  assert.deepEqual(await runAltSweepStep(gateway, store.state, store, () => now),
    { status: "batch", updated: 1, skipped: 0, rejected: 0, remaining: 0 });
  assert.deepEqual(store.state.pending, []);
  assert.ok(store.state.nextRunAt.getTime() > now + fiveMinutes);
  now += fiveMinutes;
  assert.deepEqual(await runAltSweepStep(gateway, store.state, store, () => now), { status: "not-due" });
  assert.deepEqual(cursors, [null, nextCursor]);
  assert.equal(writes, 1);
});

test("an incomplete catalog page never queues candidates and stale proposals never reach Shopify", async () => {
  const now = Date.UTC(2026, 10, 27);
  const incomplete = sweepGateway({
    async productsPage() { return { rows: [imageFor(50, 2)], next: null }; },
    async currentProducts(): Promise<never> { assert.fail("stale queue must not trigger preflight"); },
  });
  const store = sweepStore(
    sweepState(now, { scanAfter: nextCursor, scanPages: 1, auditStartedAt: new Date(now - fiveMinutes) }),
    [product(1), imageFor(40, 1)],
  );
  await assert.rejects(runAltSweepStep(incomplete, store.state, store, () => now));
  assert.deepEqual(store.state.pending, []);
  const stale = sweepStore(sweepState(now, {
    auditStartedAt: new Date(now - 365 * 24 * 60 * 60 * 1000), pending: [candidate(40)],
  }));
  assert.match((await runAltSweepStep(incomplete, stale.state, stale, () => now)).status, /expired/);
  assert.deepEqual(stale.state.pending, []);
});

test("an oversized backlog resumes after the last examined photo rather than starving later candidates", async () => {
  const now = Date.UTC(2026, 10, 27);
  const store = sweepStore(sweepState(now, { lastPhotoId: imageId(189) }));
  const gateway = sweepGateway({
    async productsPage() {
      return {
        rows: [product(1), ...Array.from({ length: 105 }, (_, i) => imageFor(i + 90, 1))],
        next: null,
      };
    },
  });
  await runAltSweepStep(gateway, store.state, store, () => now);
  assert.equal(store.state.morePending, true);
  assert.ok(Array.isArray(store.state.pending));
  assert.deepEqual(store.state.pending.slice(0, 6), [190, 191, 192, 193, 194, 90].map((id) => candidate(id)));
});

test("a scheduled mutation with a lost acknowledgement cannot erase the saved queue or overwrite a later edit", async () => {
  let now = Date.UTC(2026, 10, 27);
  const store = sweepStore(sweepState(now, { auditStartedAt: new Date(now), pending: [candidate(40)] }));
  let writes = 0;
  let alt: string | null = null;
  const gateway = sweepGateway({
    async currentImages() { return [currentImage(40, alt)]; },
    async writeAlts() {
      writes++;
      alt = title;
      throw new Error("acknowledgement lost");
    },
  });
  await assert.rejects(runAltSweepStep(gateway, store.state, store, () => now), /acknowledgement lost/);
  assert.deepEqual(store.state.pending, [candidate(40)]);
  alt = "Staff-edited fish photo description";
  now += fiveMinutes;
  assert.deepEqual(await runAltSweepStep(gateway, store.state, store, () => now),
    { status: "batch", updated: 0, skipped: 1, rejected: 0, remaining: 0 });
  assert.deepEqual(store.state.pending, []);
  assert.equal(writes, 1);
});
