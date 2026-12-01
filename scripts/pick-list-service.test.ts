import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../app/generated/prisma/client";
import type { PickDateChoice, PickOrder } from "../lib/pick-list/model";
import { generatePickList, PickListDateChangedError, type PickListSource } from "../lib/pick-list/service";

const PICK_DATE = "2026-12-01";
const OTHER_DATE = "2026-12-02";
const SHOP = "pick-list-test.myshopify.com";
const PRODUCT_ID = "gid://shopify/Product/100";
const VARIANT_ID = "gid://shopify/ProductVariant/100";
const BUCKET_PHOTO = "https://cdn.shopify.com/s/files/1/0000/0000/files/fish.jpg";
const orderId = (id: number) => `gid://shopify/Order/${id}`;

function order(name: number, day: number, qty: number): PickOrder {
  return {
    id: orderId(name), name: `#${name}`, createdAt: `2026-11-${day}T12:00:00Z`, cancelledAt: null,
    appName: "Online Store", tags: ["December 1 2026", "Shipping"], note: null, attributes: [], deliveryMethods: ["SHIPPING"],
    items: [{ id: `gid://shopify/LineItem/${name}`, title: "Clownfish", variantTitle: "Single", sku: "F-22", currentQuantity: qty,
      productId: PRODUCT_ID, variantId: VARIANT_ID, productType: "Fish", isGiftCard: false }],
  };
}

test("a date confirmation persists, never duplicates the originals, and stale or invented dates are rejected", { timeout: 20_000 }, async () => {
  const db = await PGlite.create();
  const socket = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0, maxConnections: 1 });
  let client: PrismaClient | undefined;
  try {
    await db.exec(await readFile("prisma/migrations/20261201010000_pick_list_delivery_dates/migration.sql", "utf8"));
    await socket.start();
    const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: `postgresql://postgres:postgres@${socket.getServerConn()}/postgres`, max: 1 }) });
    client = prisma;
    const first = order(4101, 28, 3);
    const second = order(4102, 29, 2);
    const merged = { ...order(4103, 30, 5), appName: "TrioM: Order Merger", tags: ["December 1 2026", "COMBINED"], note: "#4101:\n\n#4102:",
      attributes: [{ key: "Delivery Date", value: "December 2, 2026" }] };
    const standalone = order(4104, 30, 1);
    const reportedDates: { date: string; extras: string[] }[] = [];
    const select = { orderId: true, date: true, fingerprint: true } as const;
    const source: PickListSource = {
      orders: async (date, extras) => {
        reportedDates.push({ date, extras });
        return date === PICK_DATE ? [first, second, merged, standalone] : extras.includes(merged.id) ? [first, second, merged] : [];
      },
      choicesOnDate: (date) => prisma.pickListDeliveryDate.findMany({ where: { shop: SHOP, date }, select }),
      choicesForOrders: (ids) => prisma.pickListDeliveryDate.findMany({ where: { shop: SHOP, orderId: { in: ids } }, select }),
      saveChoice: async (choice) => {
        await prisma.pickListDeliveryDate.upsert({ where: { shop_orderId: { shop: SHOP, orderId: choice.orderId } }, create: { shop: SHOP, ...choice }, update: choice });
      },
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

    const otherDay = await generatePickList(PICK_DATE, source, { orderId: canonicalId, selectedDate: OTHER_DATE, fingerprint });
    assert.equal(otherDay.unitCount, 1);
    assert.equal(otherDay.conflicts[0].selectedDate, OTHER_DATE);
    const chosen = await generatePickList(OTHER_DATE, source);
    assert.equal(chosen.unitCount, 5);
    assert.equal(chosen.orderCount, 1);
    assert.deepEqual(reportedDates.at(-1), { date: OTHER_DATE, extras: [canonicalId] });
    const saved: PickDateChoice[] = await source.choicesOnDate(OTHER_DATE);
    assert.deepEqual(saved, [{ orderId: canonicalId, date: OTHER_DATE, fingerprint }]);
    assert.equal(await prisma.pickListDeliveryDate.count(), 1);
  } finally {
    await client?.$disconnect();
    await socket.stop();
    await db.close();
  }
});

test("an image outage never changes pick quantities", async () => {
  const report = await generatePickList(PICK_DATE, {
    orders: async () => [order(4105, 30, 4)], choicesOnDate: async () => [], choicesForOrders: async () => [],
    saveChoice: async () => assert.fail("The read must not save anything"), photos: async () => { throw new Error("Unavailable"); },
  });
  assert.equal(report.unitCount, 4);
  assert.match(report.warnings.join(" "), /photos couldn’t be loaded/);
});
