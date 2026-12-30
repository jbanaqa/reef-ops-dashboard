import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../app/generated/prisma/client";
import {
  EXPOSURE_BASIS,
  eligibleRunOrders,
  loadExposureHistory,
} from "../lib/collection-exposure-history";
import { scoreProducts, STRATEGY_PRESETS } from "../lib/collection-rotation-scoring";

const now = new Date("2026-12-30T12:00:00Z");
const id = (n: number) => `gid://shopify/Product/${n}`;
const ids = (count: number) => Array.from({ length: count }, (_, i) => id(i + 1));

function rank(count: number, runOrders: string[][] = []) {
  const products = ids(count).map((productId, i) => ({
    id: productId,
    legacyResourceId: String(i + 1),
    title: `Test product ${i + 1}`,
    createdAt: now,
  }));
  const ranked = scoreProducts({
    now, products, runOrders, metrics: new Map(),
    realPositions: new Map(products.map((p, i) => [p.id, 2001 + i])),
    weights: STRATEGY_PRESETS.BALANCED,
    seed: "test",
  });
  return new Map(ranked.map((score) => [score.productId, score]));
}

test("cold start compresses the eligible order while retaining admin positions", () => {
  const scores = rank(32);
  assert.equal(scores.get(id(1))!.previousPosition, 2001);
  assert.equal(scores.get(id(1))!.exposure, 0);
  assert.equal(scores.get(id(12))!.exposure, 38.5);
  assert.equal(scores.get(id(22))!.exposure, 69.25);
  assert.equal(scores.get(id(32))!.exposure, 100);
  assert.equal(scores.get(id(32))!.breakdown.exposure.usedCurrentPositionFallback, true);
  assert.equal(rank(0).size, 0);
  assert.equal(rank(1).get(id(1))!.exposure, 0);
  assert.equal(rank(2).get(id(2))!.exposure.toFixed(1), "3.5");
});

test("each run uses its own eligible depth, skipping runs without the product", () => {
  const scores = rank(34, [ids(32), [id(32), ...ids(11)], [id(1)]]);
  assert.equal(scores.get(id(32))!.exposure, 50);
  assert.deepEqual(scores.get(id(32))!.breakdown.exposure, {
    appearedInRuns: 2, totalRuns: 3, averageOpportunityPercent: 50,
    usedCurrentPositionFallback: false,
  });
  assert.equal(scores.get(id(34))!.exposure, 100);
  assert.equal(scores.get(id(34))!.breakdown.exposure.usedCurrentPositionFallback, true);
});

test("saved exposure uses completed applied orders, verified eligibility and legacy fallback", async () => {
  const db = await PGlite.create();
  const socket = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0, maxConnections: 1 });
  await socket.start();
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: `postgresql://postgres:postgres@${socket.getServerConn()}/postgres` }),
  });
  try {
    await db.exec(`
      CREATE TABLE "CollectionRotationRun" (
        shop text, "rotationId" text, status text, "completedAt" timestamp(3),
        "undoneAt" timestamp(3), "shuffledProductIds" jsonb, "scoringSnapshot" jsonb
      );
    `);
    const since = new Date("2026-12-27T12:00:00Z");
    const sample = {
      shop: "test.shop", rotation: "r1", status: "Completed", undone: false,
      order: [id(7), id(3), id(2), id(1), ...ids(2066).slice(7)],
      snapshot: null as object | null,
    };
    const add = async (seconds: number, override: Partial<typeof sample> = {}) => {
      const row = { ...sample, ...override };
      await db.query(`INSERT INTO "CollectionRotationRun" VALUES ($1,$2,$3,$4,$5,$6,$7)`, [
        row.shop, row.rotation, row.status,
        new Date(since.getTime() + seconds * 1000).toISOString(),
        row.undone ? now.toISOString() : null, JSON.stringify(row.order), JSON.stringify(row.snapshot),
      ]);
    };
    const scores = [1, 2, 3].map((n) => ({ productId: id(n), metrics: { unitsSold: n } }));
    await add(-1);
    await add(0, { order: [null, id(7), id(1), id(1)] as string[] });
    await add(1, { snapshot: { scores: [{ broken: true }] }, order: [id(2)] });
    await add(2, { snapshot: { scores } });
    await add(3, { snapshot: { exposureBasis: EXPOSURE_BASIS, scores } });
    await add(4, { status: "Failed" });
    await add(5, { undone: true });
    await add(6, { shop: "different.shop" });
    await add(7, { rotation: "r2" });
    const history = await loadExposureHistory(prisma, "test.shop", "r1", since);
    assert.equal(history.length, 4);
    assert.deepEqual(history[0].ids, [id(3), id(2), id(1)]);
    assert.deepEqual(history[1].ids, [id(3), id(2), id(1)]);
    // #3 was sellable at the time but is now sold out. #7 was an
    // unavailable pin, now eligible. Only unscored runs use today's IDs alone.
    assert.deepEqual(eligibleRunOrders(history, [id(1), id(2), id(7)]), [
      [id(3), id(2), id(1)], [id(2), id(1)], [id(2)], [id(7), id(1)],
    ]);
    assert.deepEqual(eligibleRunOrders([{ trusted: true, ids: null }, { trusted: false, ids: [id(3)] }], ids(2)), []);
  } finally {
    await prisma.$disconnect();
    await socket.stop();
    await db.close();
  }
});
