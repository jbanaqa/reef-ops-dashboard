import sharp from "sharp";
import { discountGlyphs } from "./deal-photo";

export const holidayPhotoSize = 480;

// Keep the cranberry label, gold rule and upright lettering in the JPEG.
// Email readers that remove positioned elements then show the same badge.
function holidayBadge(discount: number) {
  const { paths, width, unitsPerEm } = discountGlyphs(discount, 38);
  const horizontal = 45 / unitsPerEm;
  const badgeWidth = Math.round(width * horizontal + 38);
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${badgeWidth}" height="72">
    <rect width="100%" height="72" fill="#dfbd75"/>
    <rect width="100%" height="66" fill="#982537"/>
    <g fill="#fffaf0" transform="translate(19 47.5) skewX(8) scale(${horizontal} ${-41 / unitsPerEm})">${paths}</g>
  </svg>`);
}

export function renderMacroHolidayPhoto(source: Buffer, discount: number) {
  return sharp(source, { limitInputPixels: 16_000_000 })
    .autoOrient()
    .resize(holidayPhotoSize, holidayPhotoSize, { fit: "cover", position: "centre" })
    .flatten({ background: "#fffaf0" })
    .composite([{ input: holidayBadge(discount), left: 0, top: 24 }])
    .jpeg({ quality: 90, chromaSubsampling: "4:4:4" })
    .toBuffer();
}
