import { createHash } from "node:crypto";
import { extname } from "node:path";
import type { PrismaClient } from "@/app/generated/prisma/client";
import { MAX_PERMIT_BYTES, readPermit } from "./permit";
import { limitedBody, RequestError } from "./http";

const limits = {
  contactName: 200, companyName: 200, email: 254, address1: 200, address2: 200,
  city: 200, state: 200, zip: 24, phone: 40, website: 400,
  referral: 200, supplierChallenges: 4000, productInterests: 4000,
};

async function parseSubmission(request: Request) {
  const contentType = request.headers.get("content-type") || "";
  if (!/^multipart\/form-data;/i.test(contentType)) throw new RequestError("Expected a form and permit.", 415);
  const data = await limitedBody(request, MAX_PERMIT_BYTES + 65536);
  let form: FormData;
  try {
    form = await new Response(data, {headers: {"content-type":contentType}}).formData();
  } catch { throw new RequestError("Unable to read this form. Please try again."); }

  const submissionId = form.get("submissionId");
  if (form.get("fax") || typeof submissionId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(submissionId)) {
    throw new RequestError("Please refresh the page and try again.");
  }
  const fields = {} as Record<keyof typeof limits, string>;
  for (const name of Object.keys(limits) as (keyof typeof limits)[]) {
    const raw = form.get(name) ?? "";
    if (typeof raw !== "string" || raw.includes("\0") || raw.trim().length > limits[name] || form.getAll(name).length > 1) {
      throw new RequestError("Please check this field.", 400, name);
    }
    if (!raw.trim() && name !== "website" && name !== "address2") {
      throw new RequestError("Please complete this field.", 400, name);
    }
    fields[name] = raw.trim();
  }
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(fields.email)) {
    throw new RequestError("Enter a valid email address.", 400, "email");
  }
  if (fields.phone.replace(/\D/g, "").length < 7) throw new RequestError("Enter your cell number.", 400, "phone");
  const file = form.get("permit");
  if (!file || typeof file === "string" || form.getAll("permit").length !== 1 ||
      Array.from(form.values()).some(value => typeof value !== "string" && value !== file)) {
    throw new RequestError("Please attach one reseller permit.", 400, "permit");
  }
  if (file.size > MAX_PERMIT_BYTES) throw new RequestError("Please choose a file up to 10 MB.", 413, "permit");
  try {
    const permit = readPermit(Buffer.from(await file.arrayBuffer()), extname(file.name));
    return {submissionId, fields, permit};
  } catch {
    throw new RequestError("Please upload a valid PDF, JPG, PNG, WebP or HEIC file.", 400, "permit");
  }
}

// Store short-lived bucket hashes rather than raw addresses. An overall cap also
// bounds intake when forwarding headers are missing or cannot be trusted.
async function checkRate(db: PrismaClient, key: string, max: number) {
  const window = 15 * 60_000;
  const bucket = Math.floor(Date.now() / window);
  const digest = createHash("sha256").update(bucket + ":" + key).digest("hex");
  const row = await db.wholesaleLimit.upsert({
    where: {key: digest}, create: { key: digest, expiresAt: new Date((bucket+1)*window), attempts: 1 },
    update: {attempts:{increment:1}}, select: {attempts:true},
  });
  if (row.attempts > max) throw new RequestError("Too many attempts. Try again in 15 minutes.", 429);
}

export async function submitApplication(db: PrismaClient, request: Request) {
  const ip = request.headers.get("x-forwarded-for")?.split(",").pop()?.trim();
  await checkRate(db, "all", 100);
  if (ip) await checkRate(db, "network:" + ip, 15);
  const { submissionId, fields, permit } = await parseSubmission(request);
  const findDuplicate = async () => {
    const existing = await db.wholesaleApplication.findUnique({
      where: {submissionId}, include: {permit: {select: {sha256: true}}},
    });
    if (existing && (existing.permit?.sha256 !== permit.sha256 ||
        Object.entries(fields).some(([name, value]) => existing[name as keyof typeof fields] !== value))) {
      throw new RequestError("This form was already submitted. Refresh to start a new application.", 409);
    }
    return !!existing;
  };
  if (await findDuplicate()) return null;
  await checkRate(db, "email:" + fields.email.toLowerCase(), 4);
  try {
    const created = await db.wholesaleApplication.create({
      data: {
        submissionId, ...fields,
        events: { create: {status: "PENDING_APPROVAL"} },
        permit: { create: permit },
      },
      select: {id: true},
    });
    return created.id;
  } catch (error) {
    if ((error as {code?: string}).code === "P2002" && await findDuplicate()) return null;
    throw error;
  }
}
