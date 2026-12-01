import assert from "node:assert/strict";
import test from "node:test";

import {
  buildPickList, isPickDate, mergeSourceOrderNumbers, orderDateCandidates, scheduledDateTags,
  type PickDateChoice, type PickOrder, type PickPhotos, type PickSourceItem,
} from "../lib/pick-list/model";

const december1 = "2026-12-01";
const december2 = "2026-12-02";
const december8 = "2026-12-08";

function line(id: string, overrides: Partial<PickSourceItem> = {}): PickSourceItem {
  return {
    id, title: "Strawberry Hammer", variantTitle: "Small", sku: "HAM-01", currentQuantity: 1,
    productId: "gid://shopify/Product/100", variantId: "gid://shopify/ProductVariant/101",
    productType: "HAMMER", isGiftCard: false, ...overrides,
  };
}

function order(number: number, options: Partial<PickOrder> = {}): PickOrder {
  return {
    id: `gid://shopify/Order/${number}`, name: `#${number}`,
    createdAt: new Date(Date.UTC(2026, 10, 23) + number * 1_000).toISOString(),
    cancelledAt: null, appName: "Online Store", tags: ["December 1 2026"], note: null,
    attributes: [], deliveryMethods: ["shipping"], items: [line(`line-${number}`)],
    ...options,
  };
}

function merge(number: number, sources: PickOrder[], options: Partial<PickOrder> = {}): PickOrder {
  return order(number, {
    appName: "TrioM: Order Merger", tags: [...new Set(sources.flatMap((source) => source.tags))],
    note: sources.map((source) => `${source.name}:\n${source.note ?? "Source note"}`).join("\n"),
    items: sources.flatMap((source, i) => source.items.map((item, j) => ({ ...item, id: `merged-${number}-${i}-${j}` }))),
    ...options,
  });
}

test("uses exact calendar dates and Shopify date labels; legacy yearless dates use the order's Pacific date", () => {
  assert(isPickDate("2028-02-29"));
  assert(!isPickDate("2026-02-29"));
  assert(!isPickDate("2026-12-1"));
  assert(scheduledDateTags(december1).includes("December 1 2026"));
  assert(scheduledDateTags(december1).includes("Dec 01, 2026"));
  assert(scheduledDateTags(december1).includes("Pickup: December 1 2026"));
  assert.deepEqual(scheduledDateTags("2026-13-01"), []);
  assert.deepEqual(orderDateCandidates(order(41000, {
    createdAt: "2027-01-01T05:00:00.000Z",
    tags: ["New Year's Day", "December 31", "pickup January 2"],
    attributes: [
      { key: "Delivery Date", value: "Jan 02, 2027" },
      { key: "Ship Date", value: "Dec 30, 2026" },
      { key: "Shipping Date", value: "Dec 30, 2026" },
      { key: "Manual hint", value: december1 },
    ],
  })), ["2026-12-31", "2027-01-02"]);
});

test("includes dated shipping and pickup together; an attribute alone does not qualify an ordinary order", () => {
  const orders = [
    order(41311, { items: [line("a", { currentQuantity: 2 })] }),
    order(41315, { deliveryMethods: ["PICK_UP"] }),
    order(41316, { tags: ["Dec 2 2026"] }),
    order(41317, { tags: ["Needs pickup"], attributes: [{ key: "Delivery Date", value: "Dec 1, 2026" }] }),
    order(41318, { cancelledAt: "2026-11-25T00:00:00.000Z" }),
  ];
  const result = buildPickList({ date: december1, orders });
  assert.equal(result.orderCount, 2);
  assert.equal(result.unitCount, 3);
  assert.deepEqual(result.conflicts, []);
  const product = result.sections[0].products[0];
  assert.equal(product.subgroup, "Hammer");
  assert.equal(product.id, "gid://shopify/Product/100");
  assert.equal(product.variants[0].id, "gid://shopify/ProductVariant/101");
  assert.deepEqual(product.variants[0].orderNumbers, ["#41311", "#41315"]);
});

test("counts the outermost verified merge once, including note headers copied from intermediate merges", () => {
  const first = order(41175, { tags: ["December 2 2026", "COMBINED"], items: [line("a", { currentQuantity: 4 })] });
  const added = order(41364, { tags: first.tags, items: [line("b", { currentQuantity: 2 })] });
  const middle = merge(41365, [first, added]);
  const later = order(41384, { tags: first.tags });
  const next = merge(41385, [middle, later]);
  const last = order(41390, { tags: first.tags });
  const final = merge(41391, [next, last]);
  const orders = [last, first, final, middle, next, later, added, final];

  const result = buildPickList({ date: december2, orders });
  assert.equal(result.orderCount, 1);
  assert.equal(result.unitCount, 8);
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(result.sections[0].products[0].variants[0].orderNumbers, ["#41391"]);
  assert.deepEqual(mergeSourceOrderNumbers(final), ["#41385", "#41365", "#41175", "#41364", "#41384", "#41390"]);
  assert.deepEqual(mergeSourceOrderNumbers(order(41200, { note: "#41391: Call about this order" })), []);
});

test("keeps merged Dec 1/2 orders out of either sheet until an exact snapshot choice is made", () => {
  const first = order(41205);
  const added = order(41325, { tags: ["December 2 2026"] });
  const final = merge(41326, [first, added], {
    attributes: [{ key: "Delivery Date", value: "Dec 2, 2026" }],
  });
  const orders = [first, added, final];
  const initial = buildPickList({ date: december1, orders });
  assert.equal(initial.orderCount, 0);
  assert.deepEqual(initial.conflicts[0].dates, [december1, december2]);
  assert.equal(initial.conflicts[0].orderNumber, "#41326");
  assert.equal(initial.conflicts[0].reason, null);
  assert.equal(initial.conflicts[0].selectedDate, null);
  assert.match(initial.conflicts[0].fingerprint, /^[a-f0-9]{64}$/);
  const choice: PickDateChoice = { orderId: final.id, date: december2, fingerprint: initial.conflicts[0].fingerprint };

  const otherDay = buildPickList({ date: december2, orders: [...orders].reverse(), choices: [choice] });
  assert.equal(otherDay.unitCount, 2);
  assert.equal(otherDay.conflicts[0].selectedDate, december2);
  assert.equal(buildPickList({ date: december1, orders, choices: [choice] }).unitCount, 0);

  const labeled: PickOrder = {
    ...final, tags: [...final.tags, "Label purchased", "Fulfilled"],
    items: final.items.map((item) => ({ ...item, title: "Updated product title", sku: "Revised SKU" })),
  };
  const afterLabel = buildPickList({ date: december2, orders: [first, added, labeled], choices: [choice] });
  assert.equal(afterLabel.unitCount, 2);
  assert.equal(afterLabel.conflicts[0].selectedDate, december2);
  assert.equal(afterLabel.conflicts[0].fingerprint, choice.fingerprint);

  const changed: PickOrder = { ...final, items: [...final.items, line("new-line")] };
  const stale = buildPickList({ date: december2, orders: [first, added, changed], choices: [choice] });
  assert.equal(stale.unitCount, 0);
  assert.equal(stale.conflicts[0].selectedDate, null);
  assert.notEqual(stale.conflicts[0].fingerprint, choice.fingerprint);
});

test("exposes an alternate attribute date through a valid choice, without requiring that alternate tag", () => {
  const target = order(41300, { attributes: [{ key: "Delivery Date", value: "Dec 8, 2026" }] });
  const originalDate = buildPickList({ date: december1, orders: [target] });
  assert.equal(originalDate.unitCount, 0);
  const choice = { orderId: target.id, date: december8, fingerprint: originalDate.conflicts[0].fingerprint };
  const newDate = buildPickList({ date: december8, orders: [target], choices: [choice] });
  assert.equal(newDate.unitCount, 1);
  assert.equal(newDate.conflicts[0].selectedDate, december8);
});

test("picks a later rerun only when both source orders and item totals are covered", () => {
  const original = order(41296);
  const addOn = order(41333, { tags: ["December 8 2026"] });
  const older = merge(41334, [original, addOn]);
  const later = merge(41376, [original, addOn], { items: [...older.items, line("new-item")] });
  const orders = [original, addOn, older, later];
  const report = buildPickList({ date: december1, orders });
  assert.equal(report.conflicts[0].orderNumber, "#41376");
  assert.equal(report.conflicts[0].reason, null);
  assert.equal(report.conflicts[0].unitCount, 3);
  const choice = { orderId: later.id, date: december1, fingerprint: report.conflicts[0].fingerprint };
  assert.equal(buildPickList({ date: december1, orders, choices: [choice] }).unitCount, 3);

  const incomplete = { ...later, items: [line("changed-line", { variantId: "gid://shopify/ProductVariant/999" })] };
  const ambiguous = buildPickList({ date: december1, orders: [original, addOn, older, incomplete] });
  assert.equal(ambiguous.unitCount, 0);
  assert.match(ambiguous.conflicts[0].reason ?? "", /final order could not be verified/);
});

test("withholds unverified merges, differing duplicate copies, and orphaned COMBINED records", () => {
  const original = order(41296);
  const missing = order(41333);
  const combined = merge(41334, [original, missing]);
  const orphan = order(41351, { tags: ["December 1 2026", "COMBINED"] });
  const changing = order(41352);
  const duplicate = { ...changing, items: [line("changed", { currentQuantity: 3 })] };
  const report = buildPickList({ date: december1, orders: [original, combined, orphan, changing, duplicate] });
  assert.equal(report.unitCount, 0);
  assert.equal(report.conflicts.length, 3);
  assert.match(report.conflicts[0].reason ?? "", /could not be verified/);
  assert.match(report.conflicts[1].reason ?? "", /marked COMBINED/);
  assert.match(report.conflicts[2].reason ?? "", /differing copies/);
});

test("uses every snapshot's dates and merge links when conflicting records share one ID", () => {
  const first = order(41352, { tags: ["December 2 2026"] });
  const second = order(41353, { tags: ["December 2 2026"] });
  const final = merge(41354, [first, second], { tags: ["December 1 2026"] });
  const conflicting = { ...final, tags: [], note: null };
  for (const snapshots of [[conflicting, final], [final, conflicting]]) {
    const report = buildPickList({ date: december1, orders: [first, second, ...snapshots] });
    assert.equal(report.unitCount, 0);
    assert.equal(report.conflicts.length, 1);
    assert.deepEqual(report.conflicts[0].orderNumbers, ["#41352", "#41353", "#41354"]);
    assert.deepEqual(report.conflicts[0].dates, [december1, december2]);
    assert.match(report.conflicts[0].reason ?? "", /differing copies/);
  }
});

test("does not revive older merge orders when the verified final order is canceled", () => {
  const original = order(41296);
  const addOn = order(41333);
  const final = merge(41334, [original, addOn], { cancelledAt: "2026-11-29T00:00:00.000Z" });
  const result = buildPickList({ date: december1, orders: [original, addOn, final] });
  assert.equal(result.unitCount, 0);
  assert.deepEqual(result.conflicts, []);
});

test("removes service fees and zero quantity, maps the verified blank types, and cleans only the exact SKU instruction", () => {
  const shrimp = { productId: "gid://shopify/Product/8877521797346", productType: null, title: "Shrimp" };
  const orderItems = [
    line("sku", { sku: "HAM-10  || To Customer: Please Acclimate 💧 / Shelf A" }),
    line("sku-2", { variantId: "gid://shopify/ProductVariant/102", sku: "HAM-11 II To Customer: Please Acclimate 💧 - C" }),
    line("sku-3", { variantId: "gid://shopify/ProductVariant/103", sku: "HAM-12 || unrelated detail" }),
    line("shrimp", { ...shrimp, variantId: "gid://shopify/ProductVariant/104" }),
    line("starfish", { title: "Starfish", productId: "gid://shopify/Product/8879717777634", productType: "", variantId: "gid://shopify/ProductVariant/105" }),
    line("box-fee", { productId: "gid://shopify/Product/8216362287330" }),
    line("protection-fee", { productId: "gid://shopify/Product/9275587821794" }),
    line("prior-protection-fee", { productId: "gid://shopify/Product/8132094165218" }),
    line("legacy-fee", { title: "Shipping Box Charge (livestock)" }),
    line("legacy-protection", { title: "Shipping Protection - (transport)" }),
    line("warranty", { productType: " wArranty " }),
    line("gift", { isGiftCard: true }),
    line("gift-type", { productType: "Gift Card" }),
    line("zero", { currentQuantity: 0 }),
  ];
  orderItems.push(orderItems[0]);
  const result = buildPickList({ date: december1, orders: [order(41301, { items: orderItems })] });
  assert.equal(result.unitCount, 5);
  assert.deepEqual(result.sections.map(({ id }) => id), ["corals", "inverts"]);
  assert.deepEqual(result.sections[0].products[0].variants.map(({ sku }) => sku), [
    "HAM-10 / Shelf A", "HAM-11 - C", "HAM-12 || unrelated detail",
  ]);
  assert.match(result.warnings[0], /counted only once/);
});

test("uses one product photo for a single variant and only distinct detail photos for multiple variants", () => {
  const productId = "gid://shopify/Product/100";
  const primaryId = "gid://shopify/ProductVariant/101";
  const otherId = "gid://shopify/ProductVariant/102";
  const base = { id: "image-1", url: "https://cdn.shopify.com/s/files/base.jpg?v=1" };
  const alternate = { id: "image-2", url: "https://cdn.shopify.com/s/files/detail.jpg?v=2" };
  const photos: PickPhotos = { products: { [productId]: base }, variants: { [primaryId]: alternate } };
  const first = order(41311);
  const main = buildPickList({ date: december1, orders: [first], photos }).sections[0].products[0];
  assert.equal(main.photoUrl, alternate.url);
  assert.equal(main.variants[0].photoUrl, null);
  const fallback = buildPickList({ date: december1, orders: [first], photos: { ...photos, variants: {} } }).sections[0].products[0];
  assert.equal(fallback.photoUrl, base.url);

  const other = order(41312, { items: [line("larger", { variantId: otherId, variantTitle: "Large" })] });
  const grouped = buildPickList({ date: december1, orders: [first, other], photos: {
    ...photos, variants: { ...photos.variants, [otherId]: { id: null, url: "https://cdn.shopify.com/s/files/base.jpg?width=180" } },
  } }).sections[0].products[0];
  assert.equal(grouped.photoUrl, base.url);
  assert.deepEqual(grouped.variants.map((variant) => variant.photoUrl), [null, alternate.url]);
});
