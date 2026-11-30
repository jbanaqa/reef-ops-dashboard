import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../app/generated/prisma/client";
import { readPostPurchaseSettings, setPostPurchasePaused, type PostPurchaseSettingsDb } from "../lib/post-purchase/settings";

const corals = "corals-anonymous.myshopify.com";
const macro = "macroalgaefarms.myshopify.com";
const env = {
  REEF_OPS_POST_PURCHASE_ENABLED: "true",
  REEF_OPS_POST_PURCHASE_RECOMMENDATIONS_ENABLED: "true",
  REEF_OPS_POST_PURCHASE_SHOP: corals,
  REEF_OPS_POST_PURCHASE_ADDITIONAL_SHOP: macro,
  REEF_OPS_POST_PURCHASE_CLIENT_ID: "local-settings-test-app",
  REEF_OPS_POST_PURCHASE_CLIENT_SECRET: "local-settings-test-secret",
};

test("stored pause controls are isolated by configured shop and absent settings preserve enabled offers", { timeout: 15_000 }, async () => {
  const database = await PGlite.create();
  const socket = new PGLiteSocketServer({ db: database, host: "127.0.0.1", port: 0, maxConnections: 1 });
  let prisma: PrismaClient | undefined;
  try {
    await database.exec(await readFile("prisma/migrations/20260907000000_add_our_klaviyo/migration.sql", "utf8"));
    await socket.start();
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: `postgresql://postgres:postgres@${socket.getServerConn()}/postgres`, max: 1 }),
    });
    const options = { env, db: prisma };
    assert.deepEqual(await readPostPurchaseSettings(corals, options), { paused: false, updatedAt: null });
    assert.deepEqual(await readPostPurchaseSettings(macro, options), { paused: false, updatedAt: null });
    await prisma.marketingResource.create({ data: {
      shop: corals, kind: "POST_PURCHASE_RECOMMENDATIONS", key: "90-day-history-pairs",
      name: "Fixture recommendation counts", data: { pairs: [] }, enabled: true,
    } });
    const paused = await setPostPurchasePaused(corals, true, options);
    assert.equal(paused.paused, true);
    assert.ok(paused.updatedAt && Number.isFinite(Date.parse(paused.updatedAt)));
    assert.deepEqual(await readPostPurchaseSettings(corals, options), paused);
    assert.deepEqual(await readPostPurchaseSettings(macro, options), { paused: false, updatedAt: null });
    await setPostPurchasePaused(macro, true, options);
    const resumed = await setPostPurchasePaused(corals, false, options);
    assert.equal(resumed.paused, false);
    assert.equal((await readPostPurchaseSettings(corals, options)).paused, false);
    assert.equal((await readPostPurchaseSettings(macro, options)).paused, true);
    assert.equal(await prisma.marketingResource.count({ where: { kind: "POST_PURCHASE_SETTINGS" } }), 2);
    assert.deepEqual((await prisma.marketingResource.findUniqueOrThrow({ where: { shop_kind_key: {
      shop: corals, kind: "POST_PURCHASE_RECOMMENDATIONS", key: "90-day-history-pairs",
    } } })).data, { pairs: [] });
  } finally {
    await prisma?.$disconnect();
    await socket.stop();
    await database.close();
  }
});

test("settings reject nonconfigured shops, canonical aliases, and malformed pause values before touching storage", async () => {
  let calls = 0;
  const db = { marketingResource: {
    findUnique: async () => { calls++; return null; },
    upsert: async () => { calls++; throw new Error("Should not write"); },
  } } as unknown as PostPurchaseSettingsDb;
  for (const shop of ["third.myshopify.com", "coralsanonymouswholesale.myshopify.com", `${corals} `]) {
    await assert.rejects(readPostPurchaseSettings(shop, { env, db }), /not configured/);
    await assert.rejects(setPostPurchasePaused(shop, true, { env, db }), /not configured/);
  }
  await assert.rejects(setPostPurchasePaused(corals, "true" as unknown as boolean, { env, db }), /Choose whether/);
  await assert.rejects(readPostPurchaseSettings(macro, { env: { ...env, REEF_OPS_POST_PURCHASE_ADDITIONAL_SHOP: undefined }, db }), /not configured/);
  assert.equal(calls, 0);
});

test("a settings read failure never becomes an enabled default", async () => {
  const db = { marketingResource: {
    findUnique: async () => { throw new Error("Storage unavailable"); },
  } } as unknown as PostPurchaseSettingsDb;
  await assert.rejects(readPostPurchaseSettings(corals, { env, db }), /Storage unavailable/);
});
