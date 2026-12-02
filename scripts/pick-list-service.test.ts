import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../app/generated/prisma/client";
import type { PickDateChoice, PickOrder } from "../lib/pick-list/model";
import { createPickListReviewStore, generatePickList, PickListDateChangedError, type PickListSource } from "../lib/pick-list/service";

const PICK_DATE = "2026-12-01";
const OTHER_DATE = "2026-12-02";
const SHOP = "pick-list-test.myshopify.com";
const PRODUCT_ID = "gid://shopify/Product/100";
const VARIANT_ID = "gid://shopify/ProductVariant/100";
const BUCKET_PHOTO = "https://cdn.shopify.com/s/files/1/0000/0000/files/fish.jpg";
const orderId = (id: number) => `gid://shopify/Order/${id}`;

test("pick-list saves ignore a proxy-rewritten URL without accepting cross-origin browser saves", async () => {
  const originalAuth = process.env.DASHBOARD_AUTH_DISABLED;
  const originalDb = process.env.DATABASE_URL;
  // Invalid bodies stop before any Shopify or database I/O.
  process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:1/test";
  try {
    const { POST } = await import("../app/api/pick-list/route");
    const save = (site?: string, contentType = "application/json", body = "{}") => POST(new Request("http://internal-host:8080/api/pick-list", {
      method: "POST",
      headers: {
        "content-type": contentType,
        origin: "https://reef-ops.example",
        ...(site ? { "sec-fetch-site": site } : {}),
      },
      body,
    }));

    process.env.DASHBOARD_AUTH_DISABLED = "true";
    assert.equal((await save("same-origin")).status, 400);
    assert.equal((await save()).status, 400);
    for (const site of ["cross-site", "same-site"]) {
      const rejected = await save(site);
      assert.equal(rejected.status, 403);
      assert.deepEqual(await rejected.json(), { error: "Open the pick list in Reef Ops to save this review." });
    }
    assert.equal((await save("same-origin", "text/plain")).status, 415);
    const badDate = await save("same-origin", "application/json", JSON.stringify({
      date: PICK_DATE, action: "include", selectedDate: "2026-12-99", orderId: "gid://shopify/Order/4103", fingerprint: "f".repeat(64),
    }));
    assert.equal(badDate.status, 400);
    assert.deepEqual(await badDate.json(), { error: "Choose a valid delivery or pickup date." });
    process.env.DASHBOARD_AUTH_DISABLED = "false";
    const unauthorized = await save("same-origin");
    assert.equal(unauthorized.status, 403);
    assert.deepEqual(await unauthorized.json(), { error: "Dashboard access is required." });
  } finally {
    if (originalAuth === undefined) delete process.env.DASHBOARD_AUTH_DISABLED;
    else process.env.DASHBOARD_AUTH_DISABLED = originalAuth;
    if (originalDb === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDb;
  }
});

function order(name: number, day: number, qty: number): PickOrder {
  return {
    id: orderId(name), name: `#${name}`, createdAt: `2026-11-${day}T12:00:00Z`, cancelledAt: null,
    appName: "Online Store", tags: ["December 1 2026", "Shipping"], note: null, attributes: [], deliveryMethods: ["SHIPPING"],
    items: [{ id: `gid://shopify/LineItem/${name}`, title: "Clownfish", variantTitle: "Single", sku: "F-22", currentQuantity: qty,
      productId: PRODUCT_ID, variantId: VARIANT_ID, productType: "Fish", isGiftCard: false }],
  };
}

async function withDb(run: (db: PrismaClient) => Promise<void>) {
  const db = await PGlite.create();
  const socket = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0, maxConnections: 1 });
  let client: PrismaClient | undefined;
  try {
    await db.exec(await readFile("prisma/migrations/20261201010000_pick_list_delivery_dates/migration.sql", "utf8"));
    await db.exec(await readFile("prisma/migrations/20261202153000_pick_list_review_decisions/migration.sql", "utf8"));
    await socket.start();
    const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: `postgresql://postgres:postgres@${socket.getServerConn()}/postgres`, max: 1 }) });
    client = prisma;
    await run(prisma);
  } finally {
    await client?.$disconnect();
    await socket.stop();
    await db.close();
  }
}

test("a date confirmation persists, never duplicates the originals, and stale or invented dates are rejected", { timeout: 20_000 }, () => withDb(async (prisma) => {
    const first = order(4101, 28, 3);
    const second = order(4102, 29, 2);
    const merged = { ...order(4103, 30, 5), appName: "TrioM: Order Merger", tags: ["December 1 2026", "COMBINED"], note: "#4101:\n\n#4102:",
      attributes: [{ key: "Delivery Date", value: "December 2, 2026" }] };
    const standalone = order(4104, 30, 1);
    const reportedDates: { date: string; extras: string[] }[] = [];
    const source: PickListSource = {
      orders: async (date, extras) => {
        reportedDates.push({ date, extras });
        return date === PICK_DATE ? [first, second, merged, standalone] : extras.includes(merged.id) ? [first, second, merged] : [];
      },
      lookupOrderIds: async () => assert.fail("No manually entered order numbers"),
      ...createPickListReviewStore(prisma, SHOP),
      photos: async ({ productIds, variantIds }) => {
        assert.deepEqual(productIds, [PRODUCT_ID]);
        assert.deepEqual(variantIds, [VARIANT_ID]);
        return { products: { [PRODUCT_ID]: { id: null, url: BUCKET_PHOTO } }, variants: {} };
      },
    };
    const blocked = await generatePickList(PICK_DATE, source);
    assert.equal(blocked.unitCount, 1);
    assert.equal(blocked.conflicts.length, 1);
    const { fingerprint, orderId: canonicalId } = blocked.conflicts[0];
    assert.equal(canonicalId, merged.id);
    assert.match(fingerprint, /^[a-f\d]{64}$/);
    assert.equal(blocked.sections[0].products[0].photoUrl, BUCKET_PHOTO);

    await assert.rejects(generatePickList(PICK_DATE, source, { orderId: canonicalId, selectedDate: "2026-12-03", fingerprint }), PickListDateChangedError);
    await assert.rejects(generatePickList(PICK_DATE, source, { orderId: canonicalId, selectedDate: PICK_DATE, fingerprint: "0".repeat(64) }), PickListDateChangedError);
    assert.equal(await prisma.pickListDeliveryDate.count(), 0);

    const sameDay = await generatePickList(PICK_DATE, source, { orderId: canonicalId, selectedDate: PICK_DATE, fingerprint });
    assert.equal(sameDay.unitCount, 6);
    assert.equal(sameDay.orderCount, 2);
    assert.deepEqual(sameDay.sections[0].products[0].variants[0].orderNumbers, ["#4103", "#4104"]);
    assert.equal((await generatePickList(PICK_DATE, source)).unitCount, 6);

    await assert.rejects(generatePickList(PICK_DATE, source, { orderId: canonicalId, selectedDate: OTHER_DATE, fingerprint }), PickListDateChangedError);
    const otherDay = await generatePickList(PICK_DATE, source, {
      action: "include", orderId: canonicalId, selectedDate: OTHER_DATE, fingerprint: sameDay.conflicts[0].fingerprint,
    });
    assert.equal(otherDay.unitCount, 1);
    assert.equal(otherDay.conflicts[0].selectedDate, OTHER_DATE);
    const chosen = await generatePickList(OTHER_DATE, source);
    assert.equal(chosen.unitCount, 5);
    assert.equal(chosen.orderCount, 1);
    assert.deepEqual(reportedDates.at(-1), { date: OTHER_DATE, extras: [canonicalId] });
    const saved: PickDateChoice[] = await source.choicesOnDate(OTHER_DATE);
    assert.equal(saved[0].orderId, canonicalId);
    assert.equal(saved[0].date, OTHER_DATE);
    assert.match(saved[0].fingerprint, /^[a-f\d]{64}$/);
    assert.notEqual(saved[0].fingerprint, otherDay.conflicts[0].fingerprint);
    assert.equal(await prisma.pickListDeliveryDate.count(), 1);
    const leftOff = await generatePickList(OTHER_DATE, source, {
      action: "exclude", orderId: canonicalId, fingerprint: chosen.conflicts[0].fingerprint,
    });
    assert.equal(leftOff.unitCount, 0);
    assert.equal(await prisma.pickListDeliveryDate.count(), 0);
    const heldOnReload = await generatePickList(OTHER_DATE, source);
    assert.equal(heldOnReload.unitCount, 0);
    assert.equal(heldOnReload.conflicts[0].excludedForDate, true);
    assert.deepEqual(reportedDates.at(-1), { date: OTHER_DATE, extras: [canonicalId] });
}));

test("leaving an unresolved merge source off persists only on the selected date", { timeout: 20_000 }, () => withDb(async (prisma) => {
  const row = { ...order(4106, 29, 3), tags: ["December 1 2026", "December 2 2026", "COMBINED", "Shipping"] };
  const source: PickListSource = {
    orders: async () => [row], lookupOrderIds: async () => [],
    photos: async () => ({ products: {}, variants: {} }),
    ...createPickListReviewStore(prisma, SHOP),
  };
  const before = await generatePickList(PICK_DATE, source);
  const conflict = before.conflicts.find(({ orderId }) => orderId === row.id)!;
  assert.ok(conflict?.reason);
  await assert.rejects(generatePickList(PICK_DATE, source, {
    action: "include", orderId: row.id, fingerprint: conflict.fingerprint,
  }), PickListDateChangedError);
  const after = await generatePickList(PICK_DATE, source, {
    action: "exclude", orderId: row.id, fingerprint: conflict.fingerprint,
  });
  assert.equal(after.unitCount, 0);
  assert.equal(after.conflicts[0].excludedForDate, true);
  assert.equal((await generatePickList(PICK_DATE, source)).conflicts[0].excludedForDate, true);
  assert.equal((await generatePickList(OTHER_DATE, source)).conflicts[0].excludedForDate, false);
  assert.equal(await prisma.pickListDeliveryDate.count(), 0);
  assert.equal(await prisma.pickListDateExclusion.count(), 1);
}));

test("manual merge lookup is exact, persists across date views, and doesn't assign a ship date", { timeout: 20_000 }, () => withDb(async (prisma) => {
  const first = { ...order(4121, 28, 3), tags: ["December 1 2026", "COMBINED"] };
  const second = { ...order(4122, 29, 2), tags: ["December 2 2026", "COMBINED"] };
  const final = { ...order(4123, 30, 5), appName: "TrioM: Order Merger", tags: ["December 1 2026", "COMBINED"], note: "#4121:" };
  const catalog = [first, second, final];
  const reads: { date: string; ids: string[] }[] = [];
  const lookups: string[][] = [];
  const source: PickListSource = {
    orders: async (date, ids) => {
      reads.push({ date, ids });
      const seed = date === PICK_DATE ? [first, final] : [second];
      const loaded = new Set([...seed.map(({ id }) => id), ...ids]);
      return catalog.filter(({ id }) => loaded.has(id));
    },
    lookupOrderIds: async (names) => { lookups.push(names); return catalog.filter(({ name }) => names.includes(name)); },
    photos: async () => ({ products: {}, variants: {} }),
    ...createPickListReviewStore(prisma, SHOP),
  };
  const firstPass = await generatePickList(PICK_DATE, source);
  const conflict = firstPass.conflicts.find(({ orderId }) => orderId === final.id)!;
  assert.ok(conflict);
  await assert.rejects(generatePickList(PICK_DATE, source, {
    action: "merge", orderId: final.id, fingerprint: conflict.fingerprint, finalOrderNumber: final.name, sourceOrderNumbers: ["#99999"],
  }), PickListDateChangedError);
  assert.equal(await prisma.pickListMergeChoice.count(), 0);
  const merged = await generatePickList(PICK_DATE, source, {
    action: "merge", orderId: final.id, fingerprint: conflict.fingerprint, finalOrderNumber: final.name, sourceOrderNumbers: ["4122"],
  });
  assert.deepEqual(lookups, [["#99999"], ["#4122"]]);
  assert.equal(await prisma.pickListMergeChoice.count(), 1);
  assert.equal(await prisma.pickListMergeMember.count(), 3);
  assert.equal(merged.unitCount, 0);
  assert.ok(!merged.conflicts[0].reason);
  assert.equal(await prisma.pickListDeliveryDate.count(), 0);

  const reloaded = await generatePickList(OTHER_DATE, source);
  assert.equal(reloaded.unitCount, 0);
  assert.equal(reloaded.conflicts[0].orderId, final.id);
  assert.deepEqual([...reads.at(-1)!.ids].sort(), [first.id, final.id]);
  const picked = await generatePickList(OTHER_DATE, source, {
    action: "include", orderId: final.id, fingerprint: reloaded.conflicts[0].fingerprint,
  });
  assert.equal(picked.unitCount, 5);
  assert.deepEqual(picked.sections[0].products[0].variants[0].orderNumbers, [final.name]);
  assert.equal((await generatePickList(PICK_DATE, source)).unitCount, 0);
}));

test("an intervening shop-scoped decision isn't overwritten by stale writes", { timeout: 20_000 }, () => withDb(async (prisma) => {
  const id = orderId(4141);
  const store = createPickListReviewStore(prisma, SHOP);
  const otherStore = createPickListReviewStore(prisma, "other-shop.myshopify.com");
  const before = await store.reviewForOrders([id]);
  const exclusion = { orderId: id, date: PICK_DATE, fingerprint: "b".repeat(64) };
  await store.saveReview({ action: "exclude", exclusion }, [id], before);
  await assert.rejects(store.saveReview({ action: "include", choice: exclusion }, [id], before), PickListDateChangedError);
  assert.deepEqual((await store.reviewForOrders([id])).exclusions, [exclusion]);
  assert.deepEqual(await otherStore.reviewForOrders([id]), before);
}));

test("an image outage never changes pick quantities", async () => {
  const report = await generatePickList(PICK_DATE, {
    orders: async () => [order(4105, 30, 4)], lookupOrderIds: async () => [], choicesOnDate: async () => [],
    reviewForOrders: async () => ({ choices: [], exclusions: [], merges: [] }),
    saveReview: async () => assert.fail("The read must not save anything"), photos: async () => { throw new Error("Unavailable"); },
  });
  assert.equal(report.unitCount, 4);
  assert.match(report.warnings.join(" "), /photos couldn’t be loaded/);
});
