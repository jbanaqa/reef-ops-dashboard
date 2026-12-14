import assert from "node:assert/strict";
import test from "node:test";

import { buildSaleSelection, type SaleRotationPlanProduct } from "../lib/sale-rotation-plan";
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

test("the twelve fixed offers stay ahead of 60 normal picks and keep their Shopify order", () => {
  const standard = Array.from({ length: 70 }, (_, i) => product(i));
  const pinned = Array.from({ length: 12 }, (_, i) => product(200 + i, { discountPercent: 40, fixedInSale: true }));
  const twenty = Array.from({ length: 5 }, (_, i) => product(100 + i, { twentyPercentCandidate: true }));
  const order = pinned.map((p) => p.shopifyProductId).reverse();
  const unavailable = product(220, { discountPercent: 40, active: false });
  const products = [...standard, ...pinned, ...twenty, unavailable];
  for (const random of [0.1, 0.9]) {
    const plan = buildSaleSelection(products, settings, new Map(), () => random, [twenty[0].shopifyProductId, ...order]);
    assert.equal(plan.selected.size, 72);
    assert.equal(plan.selected.has(unavailable.id), false);
    assert.deepEqual(plan.nextSale.slice(0, 12).map((p) => p.shopifyProductId), order);
    assert.deepEqual(plan.nextSale.slice(12, 16), plan.twentyPercentProducts);
    for (const p of pinned) assert.equal(plan.selected.get(p.id), 40);
    assert.equal(plan.randomizedStandard.length, 56);
    assert.equal(plan.movedToFifteen, 0);
  }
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
