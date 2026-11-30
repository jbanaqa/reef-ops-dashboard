import assert from "node:assert/strict";
import { test } from "node:test";
import { isOfferRevenueDate, selectOfferRevenueRange } from "../lib/offer-revenue/ranges";

const now = new Date("2026-11-30T03:18:00.000Z");

test("offer revenue presets use inclusive Pacific dates", () => {
  assert.deepEqual(selectOfferRevenueRange({}, now), {
    range: { key: "30", from: "2026-10-31", through: "2026-11-29" },
    limits: { earliest: "2026-09-01", latest: "2026-11-29" },
  });
  assert.deepEqual(selectOfferRevenueRange({ range: "7" }, now).range, {
    key: "7", from: "2026-11-23", through: "2026-11-29",
  });
  assert.deepEqual(selectOfferRevenueRange({ range: "90" }, now).range, {
    key: "90", from: "2026-09-01", through: "2026-11-29",
  });
});

test("custom ranges support a single day and the full reporting window", () => {
  for (const [from, through] of [
    ["2026-09-01", "2026-11-29"],
    ["2026-11-12", "2026-11-12"],
  ]) {
    const selection = selectOfferRevenueRange({ range: "custom", from, through }, now);
    assert.equal(selection.error, undefined);
    assert.deepEqual(selection.range, { key: "custom", from, through });
  }
});

test("malformed, future and reversed ranges fail validation", () => {
  for (const query of [
    { range: "unknown" },
    { range: ["7", "90"] },
    { range: "custom", from: "2026-08-31", through: "2026-11-29" },
    { range: "custom", from: "2026-09-01", through: "2026-11-30" },
    { range: "custom", from: "2026-11-12", through: "2026-11-11" },
    { range: "custom", from: "2026-10-32", through: "2026-11-11" },
  ]) {
    assert.ok(selectOfferRevenueRange(query, now).error);
  }
  assert.equal(isOfferRevenueDate("2024-02-29"), true);
  assert.equal(isOfferRevenueDate("2025-02-29"), false);
});

test("all-time starts on the verified launch day instead of the 90-day limit", () => {
  const later = new Date("2027-05-01T03:00:00.000Z");
  const all = selectOfferRevenueRange({ range: "all" }, later);
  assert.deepEqual(all.range, { key: "all", from: "2026-10-04", through: "2027-04-30" });
  assert.ok(all.limits.earliest > all.range.from);
  assert.deepEqual(selectOfferRevenueRange({ range: "all" }, later, "2026-11-29").range, {
    key: "all", from: "2026-11-29", through: "2027-04-30",
  });
  assert.equal(selectOfferRevenueRange({ range: "custom", from: all.range.from, through: all.range.through }, later).error !== undefined, true);
});
