import { prisma } from "@/lib/wholesale/db";
import { exportApplications } from "@/lib/wholesale/export";
import { handle } from "@/lib/wholesale/http";

// POST keeps email addresses and search terms out of URLs and request logs.
export function POST(request: Request) {
  return handle(request, () => exportApplications(prisma, request));
}
