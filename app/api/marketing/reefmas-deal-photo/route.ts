import { serveDealPhoto } from "@/lib/marketing/deal-photo";
import { renderReefmasPhoto } from "@/lib/marketing/reefmas-photo";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return serveDealPhoto(request, {
    allowZero: true,
    cacheVariant: params => params.get("green") === "1" ? "reefmas-green" : "reefmas-red",
    render: (source, discount, params) => renderReefmasPhoto(source, discount, params.get("green") === "1"),
  });
}
