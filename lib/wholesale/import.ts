import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, readdir } from "node:fs/promises";
import path from "node:path";
import * as XLSX from "xlsx";
import type { PrismaClient } from "../../app/generated/prisma/client";
import { MAX_PERMIT_BYTES, readPermit } from "./permit";
import type { WholesaleStatus } from "./types";

// CLI callers only display these messages, never raw workbooks, filesystem or database errors.
export class WholesaleImportError extends Error {}

const responseColumns = [
  "Id", "Response Id", "Date", "Status", "Contact's Name", "Company Name", "Email Address",
  "Shipping Address Line 1", "Shipping Address Line 2", "City", "State", "Zip Code", "Cell Number",
  "Website (Optional)", "Please upload a copy of your reseller permit here.", "How did you hear about us?",
  "What are the challenges/problems you face with your current suppliers?",
  "What are the products you are hoping to find with Corals Anonymous Wholesale?",
];
const eventColumns = ["Id", "Response Id", "Date", "Email", "Status", "Comment"];
type EventStatus = WholesaleStatus | "SUBMITTED";
const statuses = new Map<string, EventStatus>([
  ["submitted", "SUBMITTED"], ["pending for approval", "PENDING_APPROVAL"], ["pending", "PENDING"],
  ["reviewed (approved)", "APPROVED"], ["reviewed (rejected)", "REJECTED"],
  ["completed", "COMPLETED"], ["trash", "TRASH"],
]);
type Event = { status: EventStatus; createdAt: Date; comment: string };

function rows(book: XLSX.WorkBook, name: string, headers: string[]) {
  const sheet = book.Sheets[name];
  if (!sheet?.["!ref"]) throw new WholesaleImportError(`Missing sheet: ${name}.`);
  const range = XLSX.utils.decode_range(sheet["!ref"]);
  if (range.e.r > 100_000) throw new WholesaleImportError(`${name} exceeds the import limit.`);
  const data = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1, raw: true, defval: "", blankrows: true,
    range: { s: { r: 0, c: 0 }, e: { r: range.e.r, c: headers.length - 1 } },
  });
  if (!headers.every((header, i) => data[0]?.[i] === header)) {
    throw new WholesaleImportError(`Unexpected columns in ${name}. Use the unedited Formfacade export.`);
  }
  return data.slice(1).flatMap((row, i) => {
    if (row.every(v => v === "")) return [];
    const where = `${name} row ${i + 2}`;
    const values = row.map(v => String(v).trim());
    const legacyNumber = Number(values[1]);
    if (!/^[1-9]\d*$/.test(values[1]) || legacyNumber > 2_147_483_647) {
      throw new WholesaleImportError(`Invalid Response Id in ${where}.`);
    }
    const status = statuses.get(values[name === "Responses" ? 3 : 4].toLowerCase().replace(/\s+/g, " "));
    if (!status) throw new WholesaleImportError(`Unknown status in ${where}.`);
    // The export contains calendar dates, not instants. Noon UTC keeps the same LA calendar day.
    const date = typeof row[2] === "number"
      ? XLSX.SSF.parse_date_code(row[2], { date1904: book.Workbook?.WBProps?.date1904 }) : null;
    const iso = date ? [date.y, date.m, date.d].map(n => String(n).padStart(2, "0")).join("-") : values[2];
    const day = new Date(iso + "T12:00:00Z");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || !Number.isFinite(+day) || !day.toISOString().startsWith(iso)) {
      throw new WholesaleImportError(`Invalid date in ${where}.`);
    }
    return [{ values, legacyNumber, day, status, where }];
  });
}

export function parseWholesaleWorkbook(bytes: Buffer) {
  const book = XLSX.read(bytes, { type: "buffer", cellHTML: false, cellDates: false });
  const ids = new Set<string>();
  const byNumber = new Map<number, Event[]>();
  const applications = rows(book, "Responses", responseColumns).map(({ values, legacyNumber, day, status, where }) => {
    const [legacyId, , , , contactName, companyName, email, address1, address2, city, state, zip, phone, website,
      permitLabel, referral, supplierChallenges, productInterests] = values;
    if (!legacyId || ids.has(legacyId) || byNumber.has(legacyNumber)) {
      throw new WholesaleImportError(`Missing or duplicate identifier in ${where}.`);
    }
    ids.add(legacyId);
    const events: Event[] = [];
    byNumber.set(legacyNumber, events);
    return {
      record: {
        legacyId, legacyNumber, submittedAt: day, notification: "historical",
        status: status === "SUBMITTED" ? "PENDING_APPROVAL" : status,
        contactName, companyName, email, address1, address2, city, state, zip, phone, website,
        referral, supplierChallenges, productInterests,
      },
      // The permit column contains a linked filename. Never fetch or persist that URL.
      hasPermitReference: Boolean(permitLabel), events,
    };
  });
  if (!applications.length) throw new WholesaleImportError("No responses found.");
  for (const { values, legacyNumber, day, status, where } of rows(book, "Response Statuses", eventColumns)) {
    const events = byNumber.get(legacyNumber);
    if (!events) throw new WholesaleImportError(`Unknown Response Id in ${where}.`);
    events.push({ status, comment: values[5], createdAt: day });
  }
  if (applications.some(a => !a.events.length)) throw new WholesaleImportError("Some responses have no status history.");
  return applications;
}

type LocalPermit = { filename: string; sha256: string };

async function requireLocalPath(filename: string) {
  const resolved = path.resolve(filename);
  if (/^[/\\]{2}/.test(filename) || /^[/\\]{2}/.test(resolved)) {
    throw new WholesaleImportError("Use a local path, not a network share.");
  }
  for (let part = resolved; part !== path.dirname(part); part = path.dirname(part)) {
    if ((await lstat(part)).isSymbolicLink()) throw new WholesaleImportError("Symbolic links are not allowed.");
  }
  return resolved;
}

async function readLocalFile(filename: string, limit: number) {
  const resolved = await requireLocalPath(filename);
  const file = await open(resolved, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1 || !stat.size || stat.size > limit) {
      throw new WholesaleImportError("Expected a non-empty regular file within the size limit.");
    }
    return await file.readFile();
  } finally {
    await file.close();
  }
}

async function loadPermit(filename: string, number: number) {
  try {
    return readPermit(await readLocalFile(filename, MAX_PERMIT_BYTES), path.extname(filename).toLowerCase(), true);
  } catch {
    throw new WholesaleImportError(`Invalid permit for response #${number}. Check its size, type and file path.`);
  }
}

// Preflight *all* input before any writes. Keep only digests in memory for large archives.
export async function prepareWholesaleImport(file: string, permitsDir?: string) {
  if (!/\.xlsx$/i.test(file)) throw new WholesaleImportError("Expected a Formfacade .xlsx export.");
  const applications = parseWholesaleWorkbook(await readLocalFile(file, 20 * 1024 * 1024));
  const permits = new Map<number, LocalPermit>();
  const references = new Set(applications.filter(a => a.hasPermitReference).map(a => a.record.legacyNumber));
  if (permitsDir) {
    const dir = await requireLocalPath(permitsDir);
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const match = /^([1-9]\d*)\.[a-z0-9]+$/i.exec(entry.name);
      if (!entry.isFile() || !match) throw new WholesaleImportError("Only <Response Id>.<ext> permit files are allowed.");
      const number = Number(match[1]);
      if (!references.has(number) || permits.has(number)) {
        throw new WholesaleImportError(`Unknown, unreferenced or duplicate permit for response #${number}.`);
      }
      const filename = path.join(dir, entry.name);
      const { sha256 } = await loadPermit(filename, number);
      permits.set(number, { filename, sha256 });
    }
  }
  const summary = {
    responses: applications.length,
    historyEntries: applications.reduce((sum, a) => sum + a.events.length, 0),
    permitReferences: references.size,
    withoutPermitReference: applications.filter(a => !a.hasPermitReference).map(a => a.record.legacyNumber),
    verifiedLocalPermits: permits.size,
    missingPermitFiles: references.size - permits.size,
  };
  return { applications, permits, summary };
}

export async function applyWholesaleImport(db: PrismaClient, plan: Awaited<ReturnType<typeof prepareWholesaleImport>>) {
  const existing = await db.wholesaleApplication.findMany({
    where: { legacyNumber: { not: null } },
    select: { id: true, legacyNumber: true, legacyId: true, legacyFingerprint: true, permit: { select: { sha256: true } } },
  });
  const byNumber = new Map(existing.map(a => [a.legacyNumber, a]));
  const byId = new Map(existing.map(a => [a.legacyId, a]));
  const fingerprint = (app: typeof plan.applications[number]) => createHash("sha256")
    .update(JSON.stringify([app.record,app.events])).digest("hex");
  for (const app of plan.applications) {
    const { legacyNumber, legacyId } = app.record;
    const prior = byNumber.get(legacyNumber);
    const file = plan.permits.get(legacyNumber);
    if ((prior && prior.legacyFingerprint !== fingerprint(app)) || prior !== byId.get(legacyId) || (file && prior?.permit && prior.permit.sha256 !== file.sha256)) {
      throw new WholesaleImportError(`Existing record or file conflicts with response #${legacyNumber}. No changes made.`);
    }
  }
  let created = 0, attached = 0;
  // One atomic write per response. Re-running after interruption only fills missing records/files.
  for (const app of plan.applications) {
    const { record, events } = app;
    const prior = byNumber.get(record.legacyNumber);
    const file = plan.permits.get(record.legacyNumber);
    if (prior && (!file || prior.permit)) continue;
    const permit = file ? await loadPermit(file.filename, record.legacyNumber) : undefined;
    if (file && permit?.sha256 !== file.sha256) {
      throw new WholesaleImportError(`Permit changed during import for response #${record.legacyNumber}. Recheck files and rerun.`);
    }
    if (!prior) {
      await db.wholesaleApplication.create({
        data: { ...record, legacyFingerprint: fingerprint(app), events: { create: events.map(event => ({...event, imported:true})) }, permit: permit ? { create: permit } : undefined },
        select: { id: true },
      });
      created++;
    } else if (permit) {
      await db.wholesalePermit.create({ data: { applicationId: prior.id, ...permit }, select: { applicationId: true } });
    }
    if (permit) attached++;
  }
  return { created, skippedExisting: plan.applications.length - created, attached };
}
