import assert from "node:assert/strict";
import test from "node:test";
import { planOfferRevenueArchive, type OfferRevenueArchiveCoverage } from "../lib/offer-revenue/archive";
import { shiftOfferRevenueDay } from "../lib/offer-revenue/ranges";

const input = {
  trackingFrom: "2026-01-01", recentFrom: "2026-10-02", through: "2026-12-30", previous: null,
};

test("new stores need no archive before their tracking start leaves the recent window", () => {
  for (const trackingFrom of ["2026-10-04", "2026-11-29"]) {
    assert.deepEqual(planOfferRevenueArchive({ trackingFrom, recentFrom: "2026-09-02", through: "2026-11-30", previous: null }), {
      keepPrevious: false, from: trackingFrom,
    });
  }
});

test("first archival backfill covers at most thirty days directly before the recent range", () => {
  assert.deepEqual(planOfferRevenueArchive(input), {
    keepPrevious: false, from: "2026-09-02", archive: { from: "2026-09-02", through: "2026-10-01" },
  });
  assert.deepEqual(planOfferRevenueArchive({ ...input, previous: { from: "2026-09-02", through: "2026-12-30" } }), {
    keepPrevious: true, from: "2026-08-03", archive: { from: "2026-08-03", through: "2026-09-01" },
  });
});

test("backfill clamps to tracking start and initializes the forward reconciliation cursor", () => {
  assert.deepEqual(planOfferRevenueArchive({
    trackingFrom: "2026-02-10", recentFrom: "2026-03-01", through: "2026-05-29", previous: null,
  }), {
    keepPrevious: false, from: "2026-02-10", archive: { from: "2026-02-10", through: "2026-02-28" }, nextArchive: "2026-02-10",
  });
  assert.deepEqual(planOfferRevenueArchive({ ...input, previous: { from: "2026-01-20", through: "2026-12-29", nextArchive: "2026-08-01" } }), {
    keepPrevious: true, from: "2026-01-01", archive: { from: "2026-01-01", through: "2026-01-19" }, nextArchive: "2026-01-20",
  });
});

test("recent data fills a previous snapshot's missing prefix without overlapping backfill", () => {
  assert.deepEqual(planOfferRevenueArchive({ ...input, previous: { from: "2026-10-10", through: "2026-12-29" } }), {
    keepPrevious: true, from: "2026-09-02", archive: { from: "2026-09-02", through: "2026-10-01" },
  });
  assert.deepEqual(planOfferRevenueArchive({
    trackingFrom: "2026-10-04", recentFrom: "2026-09-02", through: "2026-11-30",
    previous: { from: "2026-10-10", through: "2026-11-29" },
  }), { keepPrevious: true, from: "2026-10-04" });
});

test("overlapping and adjacent previous coverage remains contiguous but a gap discards it", () => {
  assert.equal(planOfferRevenueArchive({ ...input, previous: { from: "2026-01-01", through: "2026-10-01" } }).keepPrevious, true);
  const disconnected = { from: "2026-01-01", through: "2026-09-30", nextArchive: "2026-06-01" };
  assert.deepEqual(planOfferRevenueArchive({ ...input, previous: disconnected }), planOfferRevenueArchive(input));
  assert.deepEqual(planOfferRevenueArchive({ ...input, previous: { from: "2026-01-01", through: "2026-12-31" } }), planOfferRevenueArchive(input));
});

test("completed history rotates forward in bounded slices and wraps before the recent window", () => {
  const base = { trackingFrom: "2026-01-01", recentFrom: "2026-04-01", through: "2026-06-29" };
  const previous = { from: "2026-01-01", through: "2026-06-28" };
  assert.deepEqual(planOfferRevenueArchive({ ...base, previous }), {
    keepPrevious: true, from: "2026-01-01", archive: { from: "2026-01-01", through: "2026-01-30" }, nextArchive: "2026-01-31",
  });
  assert.deepEqual(planOfferRevenueArchive({ ...base, previous: { ...previous, nextArchive: "2026-01-31" } }), {
    keepPrevious: true, from: "2026-01-01", archive: { from: "2026-01-31", through: "2026-03-01" }, nextArchive: "2026-03-02",
  });
  assert.deepEqual(planOfferRevenueArchive({ ...base, previous: { ...previous, nextArchive: "2026-03-02" } }), {
    keepPrevious: true, from: "2026-01-01", archive: { from: "2026-03-02", through: "2026-03-31" }, nextArchive: "2026-01-01",
  });
});

test("daily rollover moves a newly old day into the historical rotation without losing coverage", () => {
  const plan = planOfferRevenueArchive({
    trackingFrom: "2026-01-01", recentFrom: "2026-04-02", through: "2026-06-30",
    previous: { from: "2026-01-01", through: "2026-06-29", nextArchive: "2026-04-01" },
  });
  assert.deepEqual(plan, {
    keepPrevious: true, from: "2026-01-01", archive: { from: "2026-04-01", through: "2026-04-01" }, nextArchive: "2026-01-01",
  });
});

test("an out-of-range historical cursor resets safely and pretracking coverage is clamped", () => {
  for (const nextArchive of ["2025-12-31", "2026-10-02", "2026-12-31"]) {
    const plan = planOfferRevenueArchive({ ...input, previous: { from: "2025-01-01", through: "2026-12-29", nextArchive } });
    assert.deepEqual(plan, {
      keepPrevious: true, from: "2026-01-01", archive: { from: "2026-01-01", through: "2026-01-30" }, nextArchive: "2026-01-31",
    });
  }
});

test("the plan is deterministic and never mutates a prior cursor before a successful commit", () => {
  const previous = Object.freeze({ from: "2026-01-01", through: "2026-12-29", nextArchive: "2026-03-01" });
  const first = planOfferRevenueArchive({ ...input, previous });
  assert.deepEqual(planOfferRevenueArchive({ ...input, previous }), first);
  assert.deepEqual(previous, { from: "2026-01-01", through: "2026-12-29", nextArchive: "2026-03-01" });
});

test("multi-year backfill and a complete historical rotation stay bounded and never create coverage gaps", () => {
  const trackingFrom = "2020-01-01";
  const through = "2026-11-30";
  const recentFrom = shiftOfferRevenueDay(through, -89);
  let previous: OfferRevenueArchiveCoverage | null = null;
  let completed = false;
  let coveredFrom = recentFrom;
  for (let run = 0; run < 100; run++) {
    const plan = planOfferRevenueArchive({ trackingFrom, recentFrom, through, previous });
    assert.ok(plan.archive);
    const count = (+new Date(`${plan.archive.through}T00:00:00Z`) - +new Date(`${plan.archive.from}T00:00:00Z`)) / 86400000 + 1;
    assert.ok(count >= 1 && count <= 30);
    assert.equal(plan.archive.through, shiftOfferRevenueDay(coveredFrom, -1));
    coveredFrom = plan.from;
    previous = { from: plan.from, through, ...(plan.nextArchive ? { nextArchive: plan.nextArchive } : {}) };
    if (plan.from === trackingFrom) { completed = true; break; }
  }
  assert.equal(completed, true);
  const reconciled = new Set<string>();
  const historicalEnd = shiftOfferRevenueDay(recentFrom, -1);
  // Restart at the beginning to assert a complete forward reconciliation pass.
  previous = { from: trackingFrom, through, nextArchive: trackingFrom };
  for (let run = 0; run < 100; run++) {
    const plan = planOfferRevenueArchive({ trackingFrom, recentFrom, through, previous });
    assert.equal(plan.keepPrevious, true);
    assert.equal(plan.from, trackingFrom);
    assert.ok(plan.archive && plan.nextArchive);
    let count = 0;
    for (let date = plan.archive.from; date <= plan.archive.through; date = shiftOfferRevenueDay(date, 1)) {
      assert.ok(!reconciled.has(date));
      reconciled.add(date);
      count++;
    }
    assert.ok(count <= 30);
    assert.ok(plan.archive.through <= historicalEnd);
    previous = { from: plan.from, through, nextArchive: plan.nextArchive };
    if (plan.nextArchive === trackingFrom) break;
  }
  const expectedDays = (+new Date(`${historicalEnd}T00:00:00Z`) - +new Date(`${trackingFrom}T00:00:00Z`)) / 86400000 + 1;
  assert.equal(reconciled.size, expectedDays);
});

test("invalid calendar dates and reversed ranges fail before planning an archive", () => {
  for (const changed of [
    { trackingFrom: "2026-02-30" }, { recentFrom: "2026-2-01" }, { through: "invalid" },
    { trackingFrom: "2027-01-01" }, { recentFrom: "2027-01-01" },
    { previous: { from: "2026-11-01", through: "2026-10-01" } },
    { previous: { from: "2026-01-01", through: "2026-12-29", nextArchive: "2026-02-30" } },
  ]) assert.throws(() => planOfferRevenueArchive({ ...input, ...changed }), /valid offer revenue archive dates/);
});
