import type { PrismaClient } from "@/app/generated/prisma/client";
import { applicationFilters } from "./filters";
import { limitedBody, privateHeaders, RequestError } from "./http";

function csvRow(values: string[]) {
  return values.map(value => {
    // Quoting alone does not stop formulas in spreadsheet programs.
    const text = /^(?:[\t\r\n]|[\s\p{Cf}]*[=+@＝＋－＠-])/u.test(value) ? "'" + value : value;
    return '"' + text.replaceAll('"', '""') + '"';
  }).join(",");
}

// Imported dates have no time of day. Don't export a fake noon timestamp.
function timestamp(date: Date, imported: boolean) {
  return imported ? date.toISOString().slice(0, 10) : date.toISOString();
}

function label(status: string) {
  return status === "PENDING_APPROVAL" ? "Pending for approval" : status[0] + status.slice(1).toLowerCase();
}

export async function exportApplications(db: PrismaClient, request: Request) {
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    throw new RequestError("Expected application filters.", 415);
  }
  const bytes = await limitedBody(request, 2048);
  let input;
  try { input = JSON.parse(bytes.toString("utf8")); } catch { throw new RequestError("Invalid export options."); }
  const { status, q = "" } = input ?? {};
  if (typeof status !== "string" || typeof q !== "string") throw new RequestError("Invalid export options.");
  const { where } = applicationFilters(status, q);
  const applications = await db.wholesaleApplication.findMany({
    where, orderBy: [{submittedAt:"desc"}, {number:"desc"}],
    select: {
      number:true, legacyNumber:true, submittedAt:true, status:true, setupPending:true, setupCompletedAt:true,
      companyName:true, contactName:true, email:true, phone:true, website:true, address1:true, address2:true,
      city:true, state:true, zip:true, referral:true, supplierChallenges:true, productInterests:true,
      permit: {select: {applicationId:true}},
      events: {
        select: {createdAt:true, imported:true, status:true, comment:true},
        orderBy: [{createdAt:"asc"}, {id:"asc"}],
      },
    },
  });
  const rows = [csvRow([
    "Reference", "Submitted (UTC)", "Status", "Account setup", "Permit on file", "Company", "Contact",
    "Email", "Phone", "Website", "Shipping address 1", "Shipping address 2", "City", "State", "Zip code",
    "How they found us", "Supplier challenges", "Products requested", "History and staff notes (UTC)",
  ])];
  for (const item of applications) {
    const reference = item.legacyNumber == null ? "W-" + item.number : "#" + item.legacyNumber;
    const setup = item.status !== "APPROVED" ? "" : item.setupPending ? "Pending" :
      item.setupCompletedAt ? "Completed " + item.setupCompletedAt.toISOString() : "Not recorded";
    const history = item.events.map(event =>
      timestamp(event.createdAt, event.imported) + " " + label(event.status) + (event.comment ? ": " + event.comment : "")
    ).join("\n");
    rows.push(csvRow([
      reference, timestamp(item.submittedAt, item.legacyNumber != null), label(item.status), setup,
      item.permit ? "Yes" : "No", item.companyName, item.contactName, item.email, item.phone, item.website,
      item.address1, item.address2, item.city, item.state, item.zip, item.referral, item.supplierChallenges,
      item.productInterests, history,
    ]));
  }
  const filename = "wholesale-applications-" + new Date().toISOString().slice(0, 10) + ".csv";
  return new Response("\ufeff" + rows.join("\r\n") + "\r\n", {
    headers: {
      ...privateHeaders,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="' + filename + '"',
    },
  });
}
