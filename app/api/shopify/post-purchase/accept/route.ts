import { handlePostPurchase, preflight } from "@/lib/post-purchase/route";

export const runtime = "nodejs";
export const OPTIONS = preflight;

export function POST(request: Request) {
  return handlePostPurchase(request, "accept");
}
