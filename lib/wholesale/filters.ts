import type { Prisma } from "@/app/generated/prisma/client";
import { RequestError } from "./http";
import { inboxStatuses, statuses } from "./types";

// Use the same search for the visible inbox, its counts and the full CSV download.
export function applicationFilters(status: string, searchTerm = "") {
  const q = searchTerm.trim();
  if (!["INBOX", "SETUP", "ALL", ...statuses].includes(status) || q.length > 100 || q.includes("\0")) {
    throw new RequestError("Invalid application filter.");
  }
  const contains = q.replace(/[\\%_]/g, "\\$&");
  const search = { contains, mode: "insensitive" as const };
  const n = Number(q.replace(/^(?:#|W-)/i, ""));
  const references: Prisma.WholesaleApplicationWhereInput[] =
    Number.isInteger(n) && n > 0 && n <= 2147483647
      ? [...(/^W-/i.test(q) ? [] : [{legacyNumber:n}]), ...(q.startsWith("#") ? [] : [{number:n,legacyNumber:null}])] : [];
  const filter: Prisma.WholesaleApplicationWhereInput = q ? {
    OR: [{ companyName: search }, { email: search }, { contactName: search }, { phone: search }, ...references],
  } : {};
  const setup = {status: "APPROVED", setupPending: true};
  const view: Prisma.WholesaleApplicationWhereInput =
    status === "INBOX" ? { OR: [{status: {in: inboxStatuses}}, setup] } :
    status === "SETUP" ? setup :
    status === "ALL" ? {status: {not: "TRASH"}} : {status};
  return {filter, where: q ? {AND: [filter, view]} : view};
}
