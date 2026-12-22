import { serveDealPhoto } from "@/lib/marketing/deal-photo";
import { lastCallGridHeight, lastCallPhotoWidth, renderLastCallPhoto } from "@/lib/marketing/last-call-photo";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const shape = new URL(request.url).searchParams.get("shape");
  if (shape !== "grid" && shape !== "square") {
    return new Response(null, { status: 400, headers: { "Cache-Control": "no-store" } });
  }
  const square = shape === "square";
  const response = await serveDealPhoto(request, {
    allowZero: true,
    maxDiscount: 99,
    squareSize: lastCallPhotoWidth,
    cacheVariant: () => "last-call-v1-" + shape,
    render: (source, discount) => renderLastCallPhoto(source, discount, square),
  });
  // Match the adjacent card if Shopify has to serve the original directly.
  if (!square && response.status === 307) {
    const fallback = new URL(response.headers.get("Location")!);
    fallback.searchParams.set("height", String(lastCallGridHeight));
    response.headers.set("Location", fallback.href);
  }
  return response;
}
