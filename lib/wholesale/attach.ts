import { extname } from "node:path";
import type { PrismaClient } from "@/app/generated/prisma/client";
import { limitedBody, RequestError } from "./http";
import { MAX_PERMIT_BYTES, readPermit } from "./permit";
import { applicationDetail } from "./review";

async function parseAttachment(request: Request) {
  const type = request.headers.get("content-type") || "";
  if (!/^multipart\/form-data;/i.test(type)) throw new RequestError("Expected a permit upload.", 415);
  const body = await limitedBody(request, MAX_PERMIT_BYTES + 65536);
  let form: FormData;
  try {
    form = await new Response(body, { headers: { "content-type": type } }).formData();
  } catch {
    throw new RequestError("Unable to read this upload.");
  }

  const version = form.get("version");
  const file = form.get("permit");
  if (typeof version !== "string" || !/^[1-9]\d*$/.test(version) || Number(version) >= 2_147_483_647) {
    throw new RequestError("Reload the application before uploading.");
  }
  if (!file || typeof file === "string" || Array.from(form.keys()).length !== 2) {
    throw new RequestError("Choose one reseller permit.", 400, "permit");
  }
  if (file.size > MAX_PERMIT_BYTES) throw new RequestError("Choose a file up to 10 MB.", 413, "permit");
  try {
    const permit = readPermit(Buffer.from(await file.arrayBuffer()), extname(file.name), true);
    return { version: Number(version), permit };
  } catch {
    throw new RequestError("Choose a valid PDF, JPG, PNG, WebP, HEIC, DOCX, XLSX or RTF file.", 400, "permit");
  }
}

export async function attachHistoricalPermit(db: PrismaClient, id: string, request: Request) {
  const { version, permit } = await parseAttachment(request);
  try {
    return await db.$transaction(async tx => {
      const [application] = await tx.wholesaleApplication.updateManyAndReturn({
        where: {
          id, version, legacyNumber: { not: null }, notification: "historical", permit: null,
        },
        data: { version: { increment: 1 } },
        select: { status: true },
      });
      if (!application) throw new RequestError("Reload the application. Only missing permits on imported applications can be added.", 409);
      await tx.wholesalePermit.create({ data: { applicationId: id, ...permit }, select: { applicationId: true } });
      await tx.wholesaleEvent.create({
        data: { applicationId: id, status: application.status, comment: "Reseller permit attached by staff." },
      });
      return applicationDetail(tx, id);
    });
  } catch (error) {
    // A batch import can attach a file concurrently without changing the review version.
    if ((error as {code?: string}).code === "P2002") {
      throw new RequestError("A permit is already on file. Reload the application.", 409);
    }
    throw error;
  }
}
