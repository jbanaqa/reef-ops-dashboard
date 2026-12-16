import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaPg } from "@prisma/adapter-pg";
import * as XLSX from "xlsx";
import { PrismaClient } from "../app/generated/prisma/client";
import { applyWholesaleImport, parseWholesaleWorkbook, prepareWholesaleImport } from "../lib/wholesale/import";

const serialDate = (Date.UTC(2026, 11, 1) - Date.UTC(1899, 11, 30)) / 86_400_000;
const pdf = Buffer.from("%PDF-1.4\n% synthetic import test\n%%EOF");

function fixture(change?: (book: XLSX.WorkBook) => void): Buffer {
  const book = XLSX.utils.book_new();
  const responses = XLSX.utils.aoa_to_sheet([
    ["Id", "Response Id", "Date", "Status", "Contact's Name", "Company Name", "Email Address",
      "Shipping Address Line 1", "Shipping Address Line 2", "City", "State", "Zip Code", "Cell Number",
      "Website (Optional)", "Please upload a copy of your reseller permit here.", "How did you hear about us?",
      "What are the challenges/problems you face with your current suppliers?",
      "What are the products you are hoping to find with Corals Anonymous Wholesale?"],
    ["a", 1, serialDate, "Trash"],
    ["b", 2, serialDate, "Completed", "Mock", "Test store", "mock@example.test", "123 Road", "", "City", "ME",
      "01234", "123-123", "", "file.pdf", "Friend", "Stock", "Fish"],
    ["c", 3, "2026-12-02", "Reviewed  (Rejected)"],
  ]);
  XLSX.utils.cell_set_hyperlink(responses.O3, "https://example.invalid/private");
  XLSX.utils.book_append_sheet(book, responses, "Responses");
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
    ["Id", "Response Id", "Date", "Email", "Status", "Comment"],
    ["h1", 1, serialDate, "", "Trash", ""],
    ["h2", 2, serialDate, "", "Submitted", ""],
    ["h3", 2, serialDate, "", "Pending for Approval", "Verification needed"],
    ["h4", 2, serialDate, "", "Completed", ""],
    ["h5", 3, "2026-12-02", "", "Reviewed (Rejected)", ""],
  ]), "Response Statuses");
  change?.(book);
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" });
}

async function archive(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "wholesale-import-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, "responses.xlsx");
  const permits = join(root, "permits");
  await writeFile(file, fixture());
  await mkdir(permits);
  return { root, file, permits };
}

test("dry run checks the independent archive without credentials, applicant output or linked files", async t => {
  const { file } = await archive(t);
  const output = execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "scripts/import-wholesale.ts", "--file", file],
    { encoding: "utf8", env: { ...process.env, DATABASE_URL: "" } });
  assert.match(output, /Dry run only/);
  assert.match(output, /verifiedLocalPermits: 0/);
  assert.doesNotMatch(output, /mock|example|private|file.pdf|verification needed/i);
  const plan = await prepareWholesaleImport(file);
  assert.deepEqual(plan.summary, {
    responses: 3, historyEntries: 5, permitReferences: 1, withoutPermitReference: [1, 3],
    verifiedLocalPermits: 0, missingPermitFiles: 1,
  });
  assert.deepEqual(plan.applications.map(a => a.record.status), ["TRASH", "COMPLETED", "REJECTED"]);
  assert.equal(plan.applications[1].record.submittedAt.toISOString(), "2026-12-01T12:00:00.000Z");
  assert.equal(plan.applications[1].record.zip, "01234");
  assert.doesNotMatch(JSON.stringify(plan), /example.invalid|file.pdf/);
});

test("ambiguous identifiers, unknown statuses and orphaned histories cannot import", () => {
  assert.throws(() => parseWholesaleWorkbook(fixture(b => { b.Sheets.Responses.B3.v = 1; })), /duplicate/);
  assert.throws(() => parseWholesaleWorkbook(fixture(b => { b.Sheets.Responses.A3.v = "a"; })), /duplicate/);
  assert.throws(() => parseWholesaleWorkbook(fixture(b => { b.Sheets.Responses.D3.v = "Other"; })), /Unknown status/);
  assert.throws(() => parseWholesaleWorkbook(fixture(b => { b.Sheets["Response Statuses"].B3.v = 8; })), /Unknown Response Id/);
  assert.throws(() => parseWholesaleWorkbook(fixture(b => { b.Sheets.Responses.C4.v = "2026-02-30"; })), /Invalid date/);
});

test("rejects symbolic links, invalid files, orphan files and duplicate files before writes", async t => {
  const { root, file, permits } = await archive(t);
  const link = join(root, "alias");
  await symlink(permits, link, "junction");
  await assert.rejects(prepareWholesaleImport(file, link), /Symbolic links/);
  await writeFile(join(permits, "2.pdf"), "<html>login required</html>");
  await assert.rejects(prepareWholesaleImport(file, permits), /Invalid permit/);
  await writeFile(join(permits, "2.pdf"), pdf);
  await writeFile(join(permits, "9.pdf"), pdf);
  await assert.rejects(prepareWholesaleImport(file, permits), /Unknown, unreferenced/);
  await rm(join(permits, "9.pdf"));
  await writeFile(join(permits, "2.rtf"), "{\\rtf1 mock}");
  await assert.rejects(prepareWholesaleImport(file, permits), /duplicate permit/);
});

test("isolated import: preserves history and staff edits, attaches files later, and never queues emails", { timeout: 30_000 }, async t => {
  const { file, permits } = await archive(t);
  const database = await PGlite.create();
  const socket = new PGLiteSocketServer({ db: database, host: "127.0.0.1", port: 0, maxConnections: 1 });
  await database.exec(await readFile("prisma/migrations/20261216193000_wholesale_applications/migration.sql", "utf8"));
  await socket.start();
  const db = new PrismaClient({ adapter: new PrismaPg({
    connectionString: `postgresql://postgres:postgres@${socket.getServerConn()}/postgres`, max: 1,
  }) });
  try {
    assert.deepEqual(await applyWholesaleImport(db, await prepareWholesaleImport(file)), { created: 3, skippedExisting: 0, attached: 0 });
    const where = { legacyNumber: 2 };
    const record = await db.wholesaleApplication.findUniqueOrThrow({ where, include: { events: { orderBy: { id: "asc" } } } });
    assert.deepEqual(record.events.map(e => e.status), ["SUBMITTED", "PENDING_APPROVAL", "COMPLETED"]);
    assert.equal(record.events[1].comment, "Verification needed");
    await db.wholesaleApplication.update({ where, data: { status: "APPROVED", version: 2 } });
    await writeFile(join(permits, "2.pdf"), pdf);
    const withFiles = await prepareWholesaleImport(file, permits);
    assert.equal(withFiles.summary.verifiedLocalPermits, 1);
    assert.equal(withFiles.summary.missingPermitFiles, 0);
    assert.deepEqual(await applyWholesaleImport(db, withFiles), { created: 0, skippedExisting: 3, attached: 1 });
    assert.deepEqual(await applyWholesaleImport(db, withFiles), { created: 0, skippedExisting: 3, attached: 0 });
    assert.equal(await db.wholesaleEvent.count(), 5);
    assert.equal(await db.wholesaleApplication.count({ where: { notification: "historical" } }), 3);
    assert.equal((await db.wholesaleApplication.findUniqueOrThrow({ where })).status, "APPROVED");
    await writeFile(join(permits, "2.pdf"), Buffer.from("%PDF-1.4\n%changed\n%%EOF"));
    await assert.rejects(applyWholesaleImport(db, await prepareWholesaleImport(file, permits)), /conflicts/);
    assert.deepEqual(Buffer.from((await db.wholesalePermit.findFirstOrThrow()).bytes), pdf);
  } finally {
    await db.$disconnect();
    await socket.stop();
    await database.close();
  }
});
