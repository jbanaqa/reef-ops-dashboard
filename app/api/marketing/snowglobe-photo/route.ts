import { serveDealPhoto } from "@/lib/marketing/deal-photo";
import { renderSnowglobePhoto } from "@/lib/marketing/snowglobe-photo";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return serveDealPhoto(request, {
    allowZero: true,
    cacheVariant: params => [
      "snowglobe-v1",
      params.get("right") === "1" ? "right" : "left",
      params.get("mobile") === "1" ? "mobile" : "desktop",
    ].join("-"),
    render: (source, discount, params) => {
      // The two original coral closeups have a tighter crop. Preserve it if
      // reordered but use the full square for every other photo.
      const crop = /-(40477136224482|40801376534754)\.jpg$/.test(new URL(params.get("image")!).pathname);
      return renderSnowglobePhoto(source, discount, params.get("right") === "1", params.get("mobile") === "1", crop);
    },
  });
}
