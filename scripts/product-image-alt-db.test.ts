import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../app/generated/prisma/client";
import { runProductImageAltTick } from "../lib/product-image-alt/runtime";
import type { AltAuditGateway } from "../lib/product-image-alt/sweep";

test("isolated database: scan checkpoints survive a tick, exclude an overlap, and clear before the later write", async () => {
  const database = await PGlite.create();
  const socket = new PGLiteSocketServer({ db: database, host: "127.0.0.1", port: 0, maxConnections: 1 });
  let db: PrismaClient | undefined;
  const previous = [process.env.PRODUCT_IMAGE_ALT_ENABLED, process.env.PRODUCT_IMAGE_ALT_BOOSTER_PAUSED];
  const productId = "gid://shopify/Product/1";
  const imageId = "gid://shopify/MediaImage/1";
  const title = "Candy Cane Shrimp";
  const url = "https://coralsanonymous.com/products/candy-cane-shrimp";
  let reads = 0;
  let writes = 0;
  let started!: () => void;
  let resume!: () => void;
  const entered = new Promise<void>((resolve) => { started = resolve; });
  const blocked = new Promise<void>((resolve) => { resume = resolve; });
  const gateway: AltAuditGateway = {
    async productsPage(after) {
      const page = ++reads;
      assert.equal(after, page === 1 ? null : `page-${page - 1}`);
      if (page === 1) { started(); await blocked; }
      const product = { id: `gid://shopify/Product/${page}`, title, status: "ACTIVE", onlineStoreUrl: url };
      return {
        rows: page === 1 ? [product, { id: imageId, __parentId: productId, alt: null, fileStatus: "READY" }] : [product],
        next: page < 13 ? `page-${page}` : null,
      };
    },
    async currentProducts() { return [{ id: productId, title, status: "ACTIVE", onlineStoreUrl: url, mediaIds: [imageId] }]; },
    async currentImages() { return [{ id: imageId, alt: null, fileStatus: "READY" }]; },
    async writeAlts(changes) {
      assert.deepEqual(changes, [{ id: imageId, alt: title }]);
      writes++;
      return { updatedIds: [imageId], errors: [] };
    },
  };

  try {
    await database.exec(await readFile("prisma/migrations/20261128120000_product_image_alt_sweep/migration.sql", "utf8"));
    await socket.start();
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: `postgresql://postgres:postgres@${socket.getServerConn()}/postgres`, max: 1 }) });
    const dependencies = { db, gateway };
    process.env.PRODUCT_IMAGE_ALT_ENABLED = "true";
    process.env.PRODUCT_IMAGE_ALT_BOOSTER_PAUSED = "false";
    assert.deepEqual(await runProductImageAltTick(dependencies), { status: "disabled" });
    assert.equal(await db.productImageAltSweep.count(), 0);
    process.env.PRODUCT_IMAGE_ALT_BOOSTER_PAUSED = "true";

    const firstTick = runProductImageAltTick(dependencies);
    await Promise.race([entered, firstTick.then(() => assert.fail("Scan did not reach the first page"))]);
    try { assert.deepEqual(await runProductImageAltTick(dependencies), { status: "not-due-or-in-progress" }); }
    finally { resume(); }
    assert.deepEqual(await firstTick, { status: "scanning", pages: 12 });
    assert.equal(await db.productImageAltSweepPage.count(), 12);
    assert.equal(writes, 0);
    assert.equal((await runProductImageAltTick(dependencies)).status, "planned");
    assert.equal(await db.productImageAltSweepPage.count(), 0);
    assert.equal(writes, 0);
    assert.deepEqual(await runProductImageAltTick(dependencies), { status: "batch", updated: 1, skipped: 0, rejected: 0, remaining: 0 });
    assert.equal(writes, 1);
    assert.deepEqual(await runProductImageAltTick(dependencies), { status: "not-due-or-in-progress" });
    assert.equal(reads, 13);
  } finally {
    resume();
    ["PRODUCT_IMAGE_ALT_ENABLED", "PRODUCT_IMAGE_ALT_BOOSTER_PAUSED"].forEach((key, index) => {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    });
    await db?.$disconnect();
    await socket.stop();
    await database.close();
  }
});
