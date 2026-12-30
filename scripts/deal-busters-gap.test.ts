import assert from "node:assert/strict";
import { test } from "node:test";
import { fillDealGap } from "../lib/deal-busters-gap";

type Input = Parameters<typeof fillDealGap>[0];
const id = (rank: number) => `gid://shopify/Product/${rank}`;

function fixture(eligibleCount = 40): Input {
  const order = Array.from({ length: 44 }, (_, i) => id(i + 1));
  return {
    order, eligibleCount, pinned: new Set(), discounts: new Map(order.map(key => [key, 0])),
    runOrders: [order.slice(0, 12)],
  };
}

function unchanged(input: Input, reason: string) {
  const before = structuredClone(input);
  assert.deepEqual(fillDealGap(input), { order: before.order, reason, fromRank: null, promotedId: null });
  assert.deepEqual(input, before);
}

test("only fourth swaps, with ranks 13 and 36 inclusive and unavailable tail preserved", () => {
  for (const rank of [13, 36]) {
    const input = fixture(rank);
    input.discounts.set(id(4), 49);
    input.discounts.set(id(12), 85);
    input.discounts.set(id(rank), 50);
    input.discounts.set(id(rank + 1), 95);
    const expected = input.order.slice();
    expected[3] = id(rank);
    expected[rank - 1] = id(4);
    const before = structuredClone(input);
    assert.deepEqual(fillDealGap(input), { order: expected, reason: "promoted", fromRank: rank, promotedId: id(rank) });
    assert.deepEqual(input, before);
  }
});

test("skip if any of the first four has a deal or lacks a reliable discount", () => {
  for (const rank of [1, 2, 3, 4]) {
    const input = fixture();
    input.discounts.set(id(13), 70);
    input.discounts.delete(id(rank));
    unchanged(input, "unknown-discount");
    for (const pct of [-1, 49.9, NaN, Infinity, 101, 50, 80, 100]) {
      input.discounts.set(id(rank), pct);
      unchanged(input, [50, 80, 100].includes(pct) ? "already-covered" : "unknown-discount");
    }
  }
});

test("respect pins at both ends, boundaries, invalid or unavailable candidates", () => {
  const input = fixture();
  for (const rank of [1, 4, 14]) input.pinned.add(id(rank));
  for (const rank of [12, 14, 37, 41]) input.discounts.set(id(rank), 70);
  input.discounts.set(id(15), 49);
  input.discounts.set(id(16), 101);
  input.discounts.set(id(17), NaN);
  input.discounts.set(id(19), 50.1);
  input.discounts.delete(id(18));
  unchanged(input, "pinned");
  input.pinned.delete(id(4));
  unchanged(input, "no-candidate");
  input.discounts.set(id(33), 65);
  input.eligibleCount = 32;
  unchanged(input, "no-candidate");
  input.eligibleCount = 33;
  assert.equal(fillDealGap(input).fromRank, 33);
});

test("count once per run, top 12 only, last six only, fewest appearances then best rank", () => {
  const input = fixture();
  for (const rank of [13, 14, 15]) input.discounts.set(id(rank), 60);
  input.runOrders = [
    [id(4), id(13), id(14), id(14), id(15)], [id(13)], [], [], [],
    [...input.order.slice(0, 12), id(14)], [id(14)],
  ];
  assert.equal(fillDealGap(input).fromRank, 14);
  input.runOrders[5] = [];
  unchanged(input, "no-candidate");
  input.runOrders = [[id(4), id(4), id(13), id(14), id(15)]];
  unchanged(input, "no-candidate");
  input.runOrders = [];
  unchanged(input, "no-candidate");
});

test("short and malformed lists preserve original ordering", () => {
  for (const size of [0, 3, 4, 12]) unchanged(fixture(size), "short-list");
  for (const size of [-1, 45, 34.1, NaN]) unchanged(fixture(size), "invalid-order");
  const input = fixture();
  input.order[12] = id(4);
  unchanged(input, "invalid-order");
});

test("1,000 seeded rankings match independent exhaustive pool selection", () => {
  let seed = 9417;
  function random(max: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed / 4294967296 * max);
  }
  let swaps = 0;
  for (let n = 0; n < 1000; n++) {
    const input = fixture(random(45));
    const { order, eligibleCount, pinned, discounts } = input;
    for (const [i, key] of order.entries()) {
      if (!random(8)) pinned.add(key);
      if (!random(12)) discounts.delete(key);
      else discounts.set(key, random(i < 4 && n % 2 ? 50 : 101));
    }
    input.runOrders = Array.from({ length: random(12) }, () =>
      Array.from({ length: 20 }, () => id(random(44) + 1)));
    const before = structuredClone(input);
    const runs = input.runOrders.slice(0, 6);
    const count = (key: string) => runs.filter(run => run.slice(0, 12).includes(key)).length;
    const expected = order.slice();
    const candidates = order.slice(12, Math.min(36, eligibleCount))
      .filter(key => !pinned.has(key) && (discounts.get(key) ?? 0) >= 50 && count(key) < count(order[3]))
      .sort((a, b) => count(a) - count(b) || order.indexOf(a) - order.indexOf(b));
    const promote = !pinned.has(order[3]) && order.slice(0, 4).every(k => (discounts.get(k) ?? 100) < 50)
      ? candidates[0] : undefined;
    if (promote) {
      swaps++;
      expected[order.indexOf(promote)] = order[3];
      expected[3] = promote;
    }
    const result = fillDealGap(input);
    assert.deepEqual(result.order, expected);
    assert.equal(result.promotedId, promote ?? null);
    assert.equal(result.fromRank, promote ? order.indexOf(promote) + 1 : null);
    assert.deepEqual(input, before);
  }
  assert.ok(swaps > 50);
});
