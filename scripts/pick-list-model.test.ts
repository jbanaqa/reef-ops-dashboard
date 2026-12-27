import assert from "node:assert/strict";
import test from "node:test";

import {
  buildPickList, isPickDate, mergeSourceOrderNumbers, mergeExplicitSourceOrderIds, mergeExplicitTargetOrderIds,
  mergeExplicitSourceOrderNumbers, orderDateCandidates, scheduledDateTags, validatePickMergeChoice,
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

test("a stale merged copy requires confirmation and omits only fully removed units in that shipment", () => {
  const source = { tags: ["COMBINED"], note: "TrioM merged into: 41003" };
  const removed = line("a", { originalQuantity: 2, currentQuantity: 0 });
  const a = order(41001, { ...source, items: [removed] });
  const b = order(41002, { ...source, items: [line("b", { variantId: "gid://shopify/ProductVariant/102", currentQuantity: 11 })] });
  const final = merge(41003, [a, b], { trioMPair: true, tags: ["December 1 2026"],
    note: "TrioM merged from: 41001, 41002", items: [line("c", { currentQuantity: 2 }), { ...b.items[0], id: "d" }] });
  const other = order(41004);
  const orders = [a, b, final, other];
  const review = buildPickList({ date: december1, orders });
  assert.equal(review.unitCount, 1);
  assert.equal(review.conflicts[0].unitCount, 11);
  assert.deepEqual(review.conflicts[0].removedItems, ["2 × Strawberry Hammer"]);
  const choices = [{ orderId: final.id, date: december1, fingerprint: review.conflicts[0].fingerprint }];
  const saved = buildPickList({ date: december1, orders, choices });
  assert.deepEqual([saved.orderCount, saved.unitCount], [2, 12]);
  const rows = saved.sections[0].products[0].variants;
  assert.deepEqual(rows.find(v => v.id === removed.variantId)?.orderNumbers, [other.name]);
  assert.deepEqual(rows.find(v => v.id === b.items[0].variantId)?.orderNumbers, [final.name]);
  assert.equal(final.items[0].currentQuantity, 2);
  for (const changed of [{ currentQuantity: 1 }, { originalQuantity: 3 }, { originalQuantity: undefined }]) {
    const stale = buildPickList({ date: december1, choices, orders: [
      { ...a, items: [{ ...removed, ...changed }] }, b, final, other,
    ] });
    assert.equal(stale.unitCount, 1);
    assert.ok(stale.conflicts[0].reason);
  }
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

test("recognizes explicit TrioM note IDs with trusted exact boundaries and uses the final quantities", () => {
  const first = order(41156, {
    id: "gid://shopify/Order/19048773812450", tags: ["December 8 2026", "COMBINED"],
    note: "TrioM merged into: 19067684913378",
  });
  const added = order(41323, {
    id: "gid://shopify/Order/19067683995874", tags: first.tags,
    note: "TrioM merged into: gid://shopify/Order/19067684913378",
  });
  const final = merge(41324, [first, added], {
    id: "gid://shopify/Order/19067684913378",
    note: "Ordinary note\nTRIOM merged from: [19048773812450_19067683995874]\nNot an order reference: #41111:",
    items: [line("current", { currentQuantity: 3 })],
  });
  assert.deepEqual(mergeExplicitSourceOrderIds(final), [first.id, added.id]);
  assert.deepEqual(mergeExplicitTargetOrderIds(first), [final.id]);
  assert.deepEqual(mergeExplicitTargetOrderIds(added), [final.id]);
  const ordinary = order(41322, { tags: first.tags.filter((tag) => tag !== "COMBINED"), note: first.note });
  assert.deepEqual(mergeExplicitTargetOrderIds(ordinary), [], "unmarked customer notes are not evidence");
  const report = buildPickList({ date: december8, orders: [first, added, final] });
  assert.equal(report.orderCount, 1);
  assert.equal(report.unitCount, 3);
  assert.deepEqual(report.conflicts, []);
  assert.deepEqual(report.sections[0].products[0].variants[0].orderNumbers, ["#41324"]);
});

test("reciprocal-only exact notes can verify a previously unlinked merge", () => {
  const first = order(41150, { tags: ["December 8 2026", "COMBINED"], note: "TrioM merged into: #41324" });
  const added = order(41323, { tags: first.tags, note: "TrioM merged into: 41324" });
  const final = merge(41324, [first, added], { note: null });
  const report = buildPickList({ date: december8, orders: [first, added, final] });
  assert.equal(report.orderCount, 1);
  assert.equal(report.unitCount, 2);
  assert.deepEqual(report.conflicts, []);
  assert.deepEqual(report.sections[0].products[0].variants[0].orderNumbers, [final.name]);
});

test("a distinct older exact source note copied into a re-merge is not a competing claim", () => {
  const first = order(41150, { tags: ["December 8 2026", "COMBINED"] });
  const second = order(41151, { tags: first.tags });
  const middle = merge(41152, [first, second], { note: "TrioM merged from: #41150, #41151" });
  const added = order(41153, { tags: first.tags });
  const final = merge(41154, [middle, added], {
    note: "TrioM merged from: #41152, #41153\n#41152:\nTrioM merged from: #41150, #41151\nTrioM merged into: 41154\n#41153:",
  });
  assert.deepEqual(mergeExplicitSourceOrderNumbers(final), ["#41152", "#41153", "#41150", "#41151"]);
  const report = buildPickList({ date: december8, orders: [final, second, added, first, middle] });
  assert.equal(report.orderCount, 1);
  assert.equal(report.unitCount, 3);
  assert.deepEqual(report.conflicts, []);
  assert.deepEqual(report.sections[0].products[0].variants[0].orderNumbers, [final.name]);
});

test("a conflicting or malformed exact source note cannot be bypassed by legacy or historical evidence", () => {
  const first = order(41150, { tags: ["December 8 2026", "COMBINED"] });
  const second = order(41151, { tags: first.tags });
  const third = order(41152, { tags: first.tags });
  const malformed = merge(41153, [first, second], {
    note: "TrioM merged from: Call about #41150\n#41150:\n#41151:",
  });
  const bad = buildPickList({ date: december8, orders: [first, second, malformed] });
  assert.equal(bad.orderCount, 0);
  assert.ok(bad.conflicts.some(({ reason }) => reason?.includes("source note is incomplete")));
  const conflicting = { ...malformed, note: "TrioM merged from: 41150, 41151\nTrioM merged from: 41150, 41152" };
  const ambiguous = buildPickList({ date: december8, orders: [conflicting, third, second, first] });
  assert.equal(ambiguous.orderCount, 0);
  assert.equal(ambiguous.conflicts.length, 1);
  assert.match(ambiguous.conflicts[0].reason ?? "", /conflicting order IDs/);
});

const historyIdentity = { customerId: "gid://shopify/Customer/99123", shippingAddressKey: "test-destination" };
const december4 = "2026-12-04";

function historicalCase() {
  const older = order(41156, {
    ...historyIdentity, createdAt: "2026-11-24T21:00:00Z", tags: ["COMBINED"],
    attributes: [{ key: "Delivery Date", value: "Dec 4, 2026" }], mergeHistoryOnly: true,
    items: [line("original-a", { currentQuantity: 2 })],
  });
  const added = order(41323, {
    ...historyIdentity, createdAt: "2026-11-30T22:10:00Z", tags: ["COMBINED", "December 8 2026"],
    attributes: [{ key: "Delivery Date", value: "Dec 8, 2026" }],
    items: [line("original-b", { variantId: "gid://shopify/ProductVariant/102" })],
  });
  const final = merge(41324, [older, added], {
    ...historyIdentity, createdAt: "2026-11-30T22:11:00Z",
    note: "#41323:\nPartial legacy lineage", mergeHistoryComplete: true,
  });
  return { older, added, final };
}

test("uniquely recovers an older same-customer pair across days and asks only for its date", () => {
  const { older, added, final } = historicalCase();
  const detachedWitness = order(41200, {
    ...historyIdentity, mergeHistoryOnly: true, tags: ["December 8 2026"],
    attributes: [{ key: "Delivery Date", value: "Dec 8, 2026" }],
  });
  const orders = [older, added, final, detachedWitness];
  const report = buildPickList({ date: december8, orders });
  assert.equal(report.unitCount, 0);
  assert.equal(report.conflicts.length, 1);
  const [conflict] = report.conflicts;
  assert.equal(conflict.orderNumber, "#41324");
  assert.equal(conflict.reason, null);
  assert.deepEqual(conflict.orderNumbers, ["#41156", "#41323", "#41324"]);
  assert.deepEqual(conflict.dates, [december4, december8]);
  assert.deepEqual(buildPickList({ date: december8, orders: [...orders].reverse() }), report);
  assert.doesNotMatch(JSON.stringify(report), /test-destination|gid:\/\/shopify\/Customer/);
  const choices = [{ orderId: final.id, date: december8, fingerprint: conflict.fingerprint }];
  const after = buildPickList({ date: december8, orders, choices });
  assert.equal(after.orderCount, 1);
  assert.equal(after.unitCount, 3);
  assert.deepEqual(after.sections[0].products[0].variants.flatMap(({ orderNumbers }) => orderNumbers), [final.name, final.name]);
  assert.equal(buildPickList({ date: december4, orders, choices }).unitCount, 0);
});

test("leaves historical links in review when history, identity, or exact variant evidence is insufficient", () => {
  const { older, added, final } = historicalCase();
  for (const arrangements of [
    [older, added, { ...final, mergeHistoryComplete: false }],
    [older, added, { ...final, shippingAddressKey: null }],
    [{ ...older, shippingAddressKey: "another-address" }, added, final],
    [{ ...older, customerId: "gid://shopify/Customer/123456" }, added, final],
    [{ ...older, items: older.items.map(item => ({ ...item, variantId: null })) }, added, final],
    [{ ...older, items: older.items.map(item => ({ ...item, currentQuantity: 1 })) }, added, final],
  ]) {
    const report = buildPickList({ date: december8, orders: arrangements });
    assert.equal(report.unitCount, 0);
    const conflict = report.conflicts.find(({ orderNumber }) => orderNumber === final.name);
    assert.match(conflict?.reason ?? "", /does not name enough source orders/);
  }
});

test("keeps exact alternative pairs and shared originals across possible finals in review", () => {
  const { older, added, final } = historicalCase();
  const equallyLikely = order(41157, {
    ...older, id: "gid://shopify/Order/41157", name: "#41157",
    createdAt: "2026-11-25T21:00:00Z",
  });
  const ambiguous = buildPickList({ date: december8, orders: [older, added, final, equallyLikely] });
  assert.equal(ambiguous.unitCount, 0);
  assert.match(ambiguous.conflicts[0].reason ?? "", /does not name enough source orders/);
  const newer = merge(41328, [older, added], {
    ...historyIdentity, createdAt: "2026-11-30T22:12:00Z", note: null, mergeHistoryComplete: true,
  });
  const overlapping = buildPickList({ date: december8, orders: [older, added, final, newer] });
  assert.equal(overlapping.unitCount, 0);
  assert.ok(overlapping.conflicts.length >= 2);
  assert.ok(overlapping.conflicts.every(({ reason }) => reason !== null));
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

test("missing-note suggestions never count automatically; one known original can be confirmed before choosing its date", () => {
  const source = order(41178, { tags: ["December 2 2026", "COMBINED"], items: [line("source", { currentQuantity: 7 })] });
  const unrelated = order(41177, {
    tags: ["December 2 2026", "COMBINED"],
    items: [line("unrelated", { variantId: "gid://shopify/ProductVariant/999" })],
  });
  const final = merge(41179, [source], {
    note: null, tags: ["December 2 2026", "December 30 2025", "COMBINED"],
    attributes: [{ key: "Delivery Date", value: "December 30, 2025" }],
    items: [line("changed", { currentQuantity: 6 })],
  });
  const orders = [source, unrelated, final];
  const before = buildPickList({ date: december2, orders });
  assert.equal(before.unitCount, 0);
  assert.deepEqual(before.conflicts.find((row) => row.orderId === final.id)?.mergeCandidates, [{
    finalOrderNumber: "#41179", sourceOrderNumbers: ["#41178"],
  }]);
  assert.deepEqual(before.conflicts.find((row) => row.orderId === unrelated.id)?.mergeCandidates, []);
  assert.throws(() => validatePickMergeChoice(orders, final.id, [unrelated.id]), /matching Shopify variants/);
  const mergeChoice = validatePickMergeChoice(orders, final.id, [source.id]);
  assert.match(mergeChoice.fingerprint, /^[a-f0-9]{64}$/);
  const confirmed = buildPickList({ date: december2, orders, merges: [mergeChoice] });
  assert.equal(confirmed.unitCount, 0);
  const conflict = confirmed.conflicts.find((row) => row.orderId === final.id)!;
  assert.equal(conflict.reason, null);
  assert.deepEqual(conflict.orderNumbers, ["#41178", "#41179"]);
  assert.deepEqual(conflict.dateEvidence, [
    { date: "2025-12-30", orderNumber: "#41179", source: "checkout" },
    { date: "2025-12-30", orderNumber: "#41179", source: "tag" },
    { date: december2, orderNumber: "#41178", source: "tag" },
    { date: december2, orderNumber: "#41179", source: "tag" },
  ]);
  const result = buildPickList({ date: december2, orders, merges: [mergeChoice], choices: [
    { orderId: final.id, date: december2, fingerprint: conflict.fingerprint },
  ] });
  assert.equal(result.unitCount, 6);
  assert.deepEqual(result.sections[0].products[0].variants[0].orderNumbers, ["#41179"]);
});

test("partial Shopify lineage is retained; staff can confirm the matching off-date original", () => {
  const noteSource = order(41218, { tags: ["December 2 2026", "COMBINED"] });
  const other = order(41382, { tags: ["COMBINED"], items: [line("b", { variantId: "gid://shopify/ProductVariant/999" })] });
  const final = merge(41383, [noteSource, other], { note: "#41218:\nConfirmed source" });
  const orders = [noteSource, other, final];
  const before = buildPickList({ date: december2, orders });
  assert.equal(before.unitCount, 0);
  assert.deepEqual(before.conflicts[0].mergeCandidates, [{
    finalOrderNumber: "#41383", sourceOrderNumbers: ["#41218", "#41382"],
  }]);
  const choice = validatePickMergeChoice(orders, final.id, [other.id]);
  assert.deepEqual(choice.sourceOrderIds, [noteSource.id, other.id]);
  const after = buildPickList({ date: december2, orders, merges: [choice] });
  assert.equal(after.orderCount, 1);
  assert.equal(after.unitCount, 2);
  assert.deepEqual(after.conflicts, []);
  assert.deepEqual(after.sections.flatMap((section) => section.products.flatMap((product) => product.variants.flatMap((row) => row.orderNumbers))), ["#41383", "#41383"]);
});

test("a partial note alone cannot be confirmed as if it supplied independent evidence", () => {
  const source = order(41218, { tags: ["December 2 2026", "COMBINED"] });
  const final = merge(41383, [source]);
  assert.throws(() => validatePickMergeChoice([source, final], final.id, [source.id]), /distinct.*original|another.*original/i);
});

test("a small matching original needs the other known source to explain most of the final quantity", () => {
  const tags = ["December 2 2026", "COMBINED"];
  const small = order(41166, { tags, items: [line("s", { currentQuantity: 2 })] });
  const large = order(41184, { tags, items: [line("l", { currentQuantity: 3 })] });
  const final = merge(41185, [small, large], { note: null });
  const orders = [small, large, final];
  assert.throws(() => validatePickMergeChoice(orders, final.id, [small.id]), /matching Shopify variants/);
  assert.throws(() => validatePickMergeChoice(orders, final.id, [large.id]), /matching Shopify variants/);
  const report = buildPickList({ date: december2, orders });
  assert.deepEqual(report.conflicts.find((row) => row.orderId === final.id)?.mergeCandidates, [{
    finalOrderNumber: "#41185", sourceOrderNumbers: ["#41166", "#41184"],
  }]);
  const choice = validatePickMergeChoice(orders, final.id, [small.id, large.id]);
  assert.equal(buildPickList({ date: december2, orders, merges: [choice] }).unitCount, 5);
});

test("saved manual merge proofs survive order edits but never let two final orders count overlapping originals", () => {
  const source = order(41160, { tags: ["December 2 2026", "COMBINED"] });
  const finalA = merge(41161, [source], { note: null });
  const finalB = merge(41162, [source], { note: null });
  const first = validatePickMergeChoice([source, finalA], finalA.id, [source.id]);
  const second = validatePickMergeChoice([source, finalB], finalB.id, [source.id]);
  const edited = {
    ...finalA, tags: [...finalA.tags, "Printed", "Fulfilled"],
    items: finalA.items.map((item) => ({ ...item, currentQuantity: 3 })),
  };
  assert.equal(buildPickList({ date: december2, orders: [source, edited], merges: [first] }).unitCount, 3);
  const conflicted = buildPickList({ date: december2, orders: [source, edited, finalB], merges: [first, second] });
  assert.equal(conflicted.unitCount, 0);
  assert.match(conflicted.conflicts[0].reason ?? "", /overlaps another final/);
});

test("a verified newer merge may supersede a saved manual merge but cannot be relinked as an older one", () => {
  const firstSource = order(41160, { tags: ["December 2 2026", "COMBINED"] });
  const middle = merge(41161, [firstSource], { note: null });
  const choice = validatePickMergeChoice([firstSource, middle], middle.id, [firstSource.id]);
  const newSource = order(41162, { tags: ["December 2 2026", "COMBINED"] });
  const final = merge(41163, [middle, newSource]);
  const orders = [firstSource, middle, newSource, final];
  assert.throws(() => validatePickMergeChoice(orders, middle.id, [firstSource.id]), /superseded/);
  const result = buildPickList({ date: december2, orders, merges: [choice] });
  assert.equal(result.unitCount, 2);
  assert.deepEqual(result.sections[0].products[0].variants[0].orderNumbers, ["#41163"]);
});

test("leaving a held group off one date does not add it to another or clear that date's review", () => {
  const source = order(41160, { tags: ["December 2 2026", "COMBINED"] });
  const newSource = order(41161, { tags: ["December 1 2026", "COMBINED"] });
  const final = merge(41162, [source, newSource]);
  const orders = [source, newSource, final];
  const review = buildPickList({ date: december2, orders }).conflicts[0];
  const exclusions = [{ date: december2, orderId: final.id, fingerprint: review.fingerprint }];
  const leftOff = buildPickList({ date: december2, orders, exclusions });
  assert.equal(leftOff.unitCount, 0);
  assert.equal(leftOff.conflicts[0].excludedForDate, true);
  const prior = buildPickList({ date: december1, orders, exclusions });
  assert.equal(prior.unitCount, 0);
  assert.equal(prior.conflicts[0].excludedForDate, false);
  assert.equal(prior.conflicts[0].selectedDate, null);
  assert.equal(buildPickList({ date: december2, orders, exclusions: [
    { ...exclusions[0], fingerprint: "stale" },
  ] }).conflicts[0].excludedForDate, false);
});

test("applies the four staff-verified category corrections even if the current catalog has another type", () => {
  const items = ["8878087471330", "9198201077986", "8891517239522", "8179042222306"].map((id, i) =>
    line(`type-${i}`, { productId: `gid://shopify/Product/${id}`, productType: "HAMMER" }));
  const { sections } = buildPickList({ date: december1, orders: [order(41311, { items })] });
  assert.deepEqual(sections.map((section) => [section.id, section.products.length]), [["macroalgae", 1], ["inverts", 3]]);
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
