import { serveDealPhoto } from "@/lib/marketing/deal-photo";
import { holidayPhotoSize, renderMacroHolidayPhoto } from "@/lib/marketing/macro-holiday-photo";
import { macroHolidayShopifyPhoto } from "@/lib/marketing/macro-holiday-photo-url";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return serveDealPhoto(request, {
    storePhoto: macroHolidayShopifyPhoto,
    maxDiscount: 99,
    squareSize: holidayPhotoSize,
    cacheVariant: () => "macro-holiday",
    render: renderMacroHolidayPhoto,
  });
}
