import { prisma } from "@/lib/wholesale/db";
import { handle, limitedBody, RequestError } from "@/lib/wholesale/http";
import { listApplications } from "@/lib/wholesale/review";

// Keep search terms such as email addresses out of request URLs and logs.
export function POST(request: Request) {
  return handle(request, async () => {
    const bytes = await limitedBody(request, 2048);
    let query;
    try { query = JSON.parse(bytes.toString("utf8"))?.q; } catch { /* handled below */ }
    if (typeof query !== "string") throw new RequestError("Enter a valid search.");
    return listApplications(prisma, new URL(request.url), query);
  });
}

export function GET(request: Request) {
  return handle(request, () => listApplications(prisma, new URL(request.url)));
}
