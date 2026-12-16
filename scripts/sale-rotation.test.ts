import assert from "node:assert/strict";
import test from "node:test";

import { buildSaleSelection, isSaleRotationExcluded, mixSaleOffers, saleOrderMoves, type SaleRotationPlanProduct } from "../lib/sale-rotation-plan";
import { isDashboardMutationAuthorized } from "../lib/dashboard-request-auth";

const settings = { discountCount5: 30, discountCount10: 17, discountCount15: 9, discountCount20: 4 };

function product(id: number, options: Partial<SaleRotationPlanProduct> = {}): SaleRotationPlanProduct {
  return {
    id: String(id),
    shopifyProductId: `gid://shopify/Product/${id}`,
    active: true,
    twentyPercentCandidate: false,
    fixedInSale: false,
    ...options,
  };
}

test("manual price exclusions override the sale tag without excluding normal sale items", () => {
  assert.equal(isSaleRotationExcluded({ isGiftCard: false, tags: ["#shared", "sale-rotator-exclude"] }), true);
  assert.equal(isSaleRotationExcluded({ isGiftCard: false, tags: ["sale-rotator", " Sale-Rotator-Exclude "] }), true);
  assert.equal(isSaleRotationExcluded({ isGiftCard: false, tags: ["sale-rotator", "sale-rotator-exclude-old"] }), false);
  assert.equal(isSaleRotationExcluded({ isGiftCard: false, tags: [] }), false);
  assert.equal(isSaleRotationExcluded({ isGiftCard: true, tags: [] }), true);
});

test("allocates exactly 60 products across configured tiers", () => {
  const products = [
    ...Array.from({ length: 70 }, (_, index) => product(index + 1)),
    ...Array.from({ length: 8 }, (_, index) => product(100 + index, { twentyPercentCandidate: true })),
  ];
  const plan = buildSaleSelection(products, settings, new Map(), () => 0.25);
  const counts = new Map<number, number>();
  for (const discount of plan.selected.values()) counts.set(discount, (counts.get(discount) ?? 0) + 1);
  assert.equal(plan.selected.size, 60);
  assert.deepEqual(Object.fromEntries(counts), { 5: 30, 10: 17, 15: 9, 20: 4 });
});

test("always includes fixed 20 percent products and fills remaining slots", () => {
  const fixed = [product(101, { twentyPercentCandidate: true, fixedInSale: true }), product(102, { twentyPercentCandidate: true, fixedInSale: true })];
  const rotating = Array.from({ length: 5 }, (_, index) => product(200 + index, { twentyPercentCandidate: true }));
  const standard = Array.from({ length: 56 }, (_, index) => product(index + 1));
  const plan = buildSaleSelection([...standard, ...fixed, ...rotating], settings, new Map(), () => 0.5);
  assert.equal(plan.selected.get("101"), 20);
  assert.equal(plan.selected.get("102"), 20);
  assert.equal(plan.twentyPercentProducts.length, 4);
  assert.deepEqual(plan.twentyPercentProducts.slice(0, 2).map((item) => item.id), ["101", "102"]);
});

test("selects products that have never or least recently appeared", () => {
  const standard = Array.from({ length: 60 }, (_, index) => product(index + 1));
  const twenty = Array.from({ length: 4 }, (_, index) => product(100 + index, { twentyPercentCandidate: true }));
  const history = new Map(standard.map((item, index) => [item.id, index < 4 ? 10_000 + index : index]));
  const plan = buildSaleSelection([...standard, ...twenty], settings, history, () => 0.1);
  for (const recentlyUsed of ["1", "2", "3", "4"]) assert.equal(plan.selected.has(recentlyUsed), false);
});

test("rejects too many fixed products", () => {
  const standard = Array.from({ length: 56 }, (_, index) => product(index + 1));
  const fixed = Array.from({ length: 5 }, (_, index) => product(100 + index, { twentyPercentCandidate: true, fixedInSale: true }));
  assert.throws(() => buildSaleSelection([...standard, ...fixed], settings, new Map()), /fixed 20% products/);
});

test("rejects undersized standard pools including any shifted 20% slots", () => {
  const standard = Array.from({ length: 55 }, (_, index) => product(index + 1));
  const twenty = Array.from({ length: 4 }, (_, index) => product(100 + index, { twentyPercentCandidate: true }));
  assert.throws(() => buildSaleSelection([...standard, ...twenty], settings, new Map()), /requires 56 standard products/);
  assert.throws(() => buildSaleSelection(Array.from({ length: 56 }, (_, index) => product(index + 1)), settings, new Map()), /requires 60 standard products/);
});

test("twelve 40% offers stay fixed in the sale but move among the 60 regular picks", () => {
  const standard = Array.from({ length: 70 }, (_, i) => product(i));
  const offers = Array.from({ length: 12 }, (_, i) => product(200 + i, { discountPercent: 40, fixedInSale: true }));
  const twenty = Array.from({ length: 5 }, (_, i) => product(100 + i, { twentyPercentCandidate: true }));
  const unavailable = product(220, { discountPercent: 40, active: false });
  const products = [...standard, ...offers, ...twenty, unavailable];
  const positions = [];
  for (const random of [0.1, 0.9]) {
    const plan = buildSaleSelection(products, settings, new Map(), () => random);
    assert.equal(plan.selected.size, 72);
    assert.equal(plan.selected.has(unavailable.id), false);
    assert.deepEqual(new Set(plan.nextSale.map((p) => p.id)), new Set(plan.selected.keys()));
    assert.equal(plan.nextSale.length, 72);
    const slots = plan.nextSale.flatMap((p, i) => plan.selected.get(p.id) === 40 ? [i] : []);
    assert.deepEqual(slots.map((i) => Math.floor(i / 6)), Array.from({ length: 12 }, (_, i) => i));
    positions.push(slots);
    for (const p of offers) assert.equal(plan.selected.get(p.id), 40);
    assert.equal(plan.randomizedStandard.length, 56);
    assert.equal(plan.movedToFifteen, 0);
  }
  assert.notDeepEqual(positions[0], positions[1]);
});

test("40% offers do not bunch at group boundaries, even with a changing stock count", () => {
  for (const count of [0, 1, 7, 11, 12, 13, 19, 60]) {
    const offers = Array.from({ length: count }, (_, i) => i);
    const other = Array.from({ length: 60 }, (_, i) => 100 + i);
    let step = 0;
    const order = mixSaleOffers(offers, other, () => step++ % 2 ? 0 : 0.99999);
    assert.equal(order.length, count + 60);
    assert.deepEqual(new Set(order), new Set([...offers, ...other]));
    const slots = order.flatMap((item, i) => item < 100 ? [i] : []);
    for (const [i, slot] of slots.entries()) {
      assert.ok(slot >= Math.floor(i * order.length / count));
      assert.ok(slot < Math.floor((i + 1) * order.length / count));
      if (i) assert.ok(slot - slots[i - 1] >= Math.floor(order.length / count / 2));
    }
  }
});

test("reorder moves skip missing IDs, leave archived items alone and apply sequentially", () => {
  const current = ["a", "archived", "b", "c", "d"];
  const desired = ["b", "missing", "d", "d", "a", "c"];
  const moves = saleOrderMoves(current, desired);
  assert.ok(moves.every(({ id }) => desired.includes(id) && current.includes(id)));
  for (const { id, newPosition } of moves) {
    current.splice(current.indexOf(id), 1);
    current.splice(Number(newPosition), 0, id);
  }
  assert.deepEqual(current, ["b", "d", "a", "c", "archived"]);
  assert.deepEqual(saleOrderMoves(current, desired), []);
});

test("an open 20% slot goes to 15% until the next eligible product is available", () => {
  const counts = { discountCount5: 31, discountCount10: 16, discountCount15: 11, discountCount20: 2 };
  const fixed = product(101, { twentyPercentCandidate: true, fixedInSale: true });
  const returning = product(102, { twentyPercentCandidate: true, active: false });
  const extra = product(103, { discountPercent: 40, fixedInSale: true });
  const products = [...Array.from({ length: 65 }, (_, i) => product(i)), fixed, returning, extra];
  for (const inStock of [false, true]) {
    returning.active = inStock;
    const plan = buildSaleSelection(products, counts, new Map());
    assert.equal(plan.movedToFifteen, inStock ? 0 : 1);
    assert.equal(plan.selected.size, 61);
    assert.equal(plan.selected.get(extra.id), 40);
    assert.equal(plan.selected.get(fixed.id), 20);
    assert.equal(plan.selected.get(returning.id), inStock ? 20 : undefined);
    assert.equal([...plan.selected.values()].filter((percent) => percent === 15).length, inStock ? 11 : 12);
    assert.equal(counts.discountCount20, 2);
  }
});

test("requires dashboard credentials and rejects cross-origin mutations", () => {
  const previous = {
    disabled: process.env.DASHBOARD_AUTH_DISABLED,
    username: process.env.DASHBOARD_USERNAME,
    password: process.env.DASHBOARD_PASSWORD,
  };
  process.env.DASHBOARD_AUTH_DISABLED = "false";
  process.env.DASHBOARD_USERNAME = "operator";
  process.env.DASHBOARD_PASSWORD = "secret";
  const authorization = `Basic ${Buffer.from("operator:secret").toString("base64")}`;
  try {
    assert.equal(isDashboardMutationAuthorized(new Request("https://reef.example/api/sale-rotation/run", { headers: { authorization, origin: "https://reef.example" } })), true);
    assert.equal(isDashboardMutationAuthorized(new Request("https://reef.example/api/sale-rotation/run", { headers: { authorization, origin: "https://attacker.example" } })), false);
    assert.equal(isDashboardMutationAuthorized(new Request("https://reef.example/api/sale-rotation/run", { headers: { origin: "https://reef.example" } })), false);
  } finally {
    if (previous.disabled === undefined) delete process.env.DASHBOARD_AUTH_DISABLED; else process.env.DASHBOARD_AUTH_DISABLED = previous.disabled;
    if (previous.username === undefined) delete process.env.DASHBOARD_USERNAME; else process.env.DASHBOARD_USERNAME = previous.username;
    if (previous.password === undefined) delete process.env.DASHBOARD_PASSWORD; else process.env.DASHBOARD_PASSWORD = previous.password;
  }
});
