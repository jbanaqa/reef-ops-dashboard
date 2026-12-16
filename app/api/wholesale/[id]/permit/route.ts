import { attachHistoricalPermit } from "@/lib/wholesale/attach";
import { prisma } from "@/lib/wholesale/db";
import { handle, json, privateHeaders } from "@/lib/wholesale/http";
import { permitExtension } from "@/lib/wholesale/permit";

type Context = { params: Promise<{ id: string }> };

export function POST(request: Request, { params }: Context) {
  return handle(request, async () => json(await attachHistoricalPermit(prisma, (await params).id, request)));
}

export function GET(request: Request, { params }: Context) {
  return handle(request, async () => {
    const permit = await prisma.wholesalePermit.findUnique({
      where: { applicationId: (await params).id },
      include: { application: {select: {number:true, legacyNumber:true}} },
    });
    if (!permit) return json({ error: "No permit on file." }, 404);
    const ref = permit.application.legacyNumber ?? "W-" + permit.application.number;
    return new Response(new Uint8Array(permit.bytes), {
      headers: {
        ...privateHeaders,
        "Content-Type": "application/octet-stream",
        "Content-Disposition": 'attachment; filename="permit-' + ref + '.' + permitExtension(permit.mime) + '"',
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  });
}
