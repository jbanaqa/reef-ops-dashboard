import { prisma } from "@/lib/wholesale/db";
import { handle, json } from "@/lib/wholesale/http";
import { applicationDetail, updateReview } from "@/lib/wholesale/review";

type Context = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Context) {
  return handle(request, async () => json(await applicationDetail(prisma, (await params).id)));
}

export function POST(request: Request, { params }: Context) {
  return handle(request, async () => json(await updateReview(prisma, (await params).id, request)));
}
