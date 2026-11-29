import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../app/generated/prisma/client";
import { getLatestBrokenLinkReport, parseBrokenLinkReport } from "../lib/broken-links/report";
import { runBrokenLinkReportTick } from "../lib/broken-links/runner";
import type { BrokenLinkReport } from "../lib/broken-links/types";

const HOUR = 60 * 60_000;
const BASE_TIME = Date.parse("2026-11-27T19:00:00Z");

function makeReport(time = BASE_TIME): BrokenLinkReport {
  return {
    startedAt: new Date(time).toISOString(), finishedAt: new Date(time).toISOString(),
    pagesScanned: 2, linksChecked: 1, unverified: 0, incomplete: false,
    issues: [{ url: "https://coralsanonymous.com/pages/old-guide", status: 404, sourceCount: 1, sources: ["https://coralsanonymous.com/"] }],
  };
}

test("rejects invalid report data instead of displaying untrusted links, statuses or counts", () => {
  const report = makeReport();
  assert.deepEqual(parseBrokenLinkReport(report), report);
  for (const url of [
    "https://coralsanonymous.com.example/pages/old-guide", "http://coralsanonymous.com/pages/old-guide",
    "https://coralsanonymous.com/pages/old-guide?token=mock", "https://coralsanonymous.com/pages/old-guide#mock",
    "https://mock:mock@coralsanonymous.com/pages/old-guide", "javascript:alert(1)",
  ]) {
    assert.throws(() => parseBrokenLinkReport({ ...report, issues: [{ ...report.issues[0], url }] }), /Unexpected URL/);
  }
  assert.throws(() => parseBrokenLinkReport({ ...report, linksChecked: 0 }), /report summary/);
  assert.throws(() => parseBrokenLinkReport({ ...report, issues: [{ ...report.issues[0], status: 500 }] }), /invalid broken-link issue/i);
  assert.throws(() => parseBrokenLinkReport({ ...report, issues: [{ ...report.issues[0], sourceCount: 3 }] }), /issue sources/);
});

test("isolated database: only one due scan runs and an outage never replaces its last useful report", { timeout: 15_000 }, async () => {
  const database = await PGlite.create();
  const socket = new PGLiteSocketServer({ db: database, host: "127.0.0.1", port: 0, maxConnections: 1 });
  let db: PrismaClient | undefined;
  const previous = process.env.BROKEN_LINK_REPORT_ENABLED;
  let time = BASE_TIME;
  const now = () => new Date(time);
  const notExpected = async (): Promise<BrokenLinkReport> => { throw new Error("This tick must not scan the store."); };
  let enteredResolve!: () => void;
  let release!: () => void;
  const entered = new Promise<void>((resolve) => { enteredResolve = resolve; });
  const blocked = new Promise<void>((resolve) => { release = resolve; });

  try {
    await database.exec(await readFile("prisma/migrations/20261128130000_broken_link_report/migration.sql", "utf8"));
    await socket.start();
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: `postgresql://postgres:postgres@${socket.getServerConn()}/postgres`, max: 1 }) });
    const options = { db, now, scan: notExpected };

    delete process.env.BROKEN_LINK_REPORT_ENABLED;
    assert.deepEqual(await runBrokenLinkReportTick(options), { status: "disabled" });
    assert.equal(await db.brokenLinkReportState.count(), 0);
    assert.equal(await getLatestBrokenLinkReport(db), null);
    process.env.BROKEN_LINK_REPORT_ENABLED = "true";

    const firstReport = makeReport();
    const first = runBrokenLinkReportTick({ ...options, scan: async () => { enteredResolve(); await blocked; return firstReport; } });
    await Promise.race([entered, first.then(() => assert.fail("The due scan did not start."))]);
    try {
      assert.deepEqual(await runBrokenLinkReportTick(options), { status: "not-due-or-in-progress" });
      assert.equal(await getLatestBrokenLinkReport(db), null);
    } finally { release(); }
    const saved = await first;
    assert.equal(saved.status, "saved");
    assert.deepEqual(await getLatestBrokenLinkReport(db), firstReport);

    time = BASE_TIME + 24 * HOUR - 1;
    assert.deepEqual(await runBrokenLinkReportTick(options), { status: "not-due-or-in-progress" });
    time += 1;
    const outage = await runBrokenLinkReportTick({ ...options, scan: async () => ({
      ...makeReport(time), linksChecked: 0, unverified: 2, incomplete: true, issues: [],
    }) });
    assert.equal(outage.status, "no-verifiable-links");
    assert.deepEqual(await getLatestBrokenLinkReport(db), firstReport);
    time += HOUR - 1;
    assert.deepEqual(await runBrokenLinkReportTick(options), { status: "not-due-or-in-progress" });

    time += 1;
    await assert.rejects(runBrokenLinkReportTick({ ...options, scan: async () => { throw new Error("Public storefront request failed"); } }), /Public storefront request failed/);
    assert.deepEqual(await getLatestBrokenLinkReport(db), firstReport);
    time += HOUR - 1;
    assert.deepEqual(await runBrokenLinkReportTick(options), { status: "not-due-or-in-progress" });

    time += 1;
    const recovered = { ...makeReport(time), issues: [] };
    assert.equal((await runBrokenLinkReportTick({ ...options, scan: async () => recovered })).status, "saved");
    assert.deepEqual(await getLatestBrokenLinkReport(db), recovered);
  } finally {
    release();
    if (previous === undefined) delete process.env.BROKEN_LINK_REPORT_ENABLED;
    else process.env.BROKEN_LINK_REPORT_ENABLED = previous;
    await db?.$disconnect();
    await socket.stop();
    await database.close();
  }
});
