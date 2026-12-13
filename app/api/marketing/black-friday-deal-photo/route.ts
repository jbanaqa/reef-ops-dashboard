import { renderBlackFridayBadgedPhoto } from "@/lib/marketing/black-friday-badged-photo";
import { serveDealPhoto } from "@/lib/marketing/deal-photo";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return serveDealPhoto(request, { render: renderBlackFridayBadgedPhoto });
}
