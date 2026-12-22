import sharp from "sharp";
import { discountGlyphs } from "./deal-photo";

export const lastCallPhotoWidth = 616;
export const lastCallGridHeight = 460;
const inset = 16;
const badgeHeight = 76;

// Draw the label into the JPEG so it survives clients that strip styles
// or recolor text. The embedded glyph paths do not require server fonts.
function badge(discount: number) {
  const { paths, width, unitsPerEm } = discountGlyphs(discount, 18);
  const scale = 53 / unitsPerEm;
  const textWidth = width * scale;
  const badgeWidth = Math.ceil(textWidth + 42);
  const baseline = (badgeHeight + 700 * scale) / 2;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${badgeWidth}" height="${badgeHeight}">
    <rect x="1.5" y="1.5" width="${badgeWidth - 3}" height="${badgeHeight - 3}" rx="16" fill="#b40319" stroke="#ffda84" stroke-width="3"/>
    <g fill="#fff" transform="translate(${(badgeWidth - textWidth) / 2} ${baseline}) scale(${scale} ${-scale})">${paths}</g>
  </svg>`);
}

export function renderLastCallPhoto(source: Buffer, discount: number, square: boolean) {
  const height = square ? lastCallPhotoWidth : lastCallGridHeight;
  const photo = sharp(source, { limitInputPixels: 16_000_000 })
    .autoOrient()
    .resize(lastCallPhotoWidth, height, { fit: "cover", position: "centre" })
    .flatten({ background: "#fff5df" });
  if (discount > 0) {
    photo.composite([{ input: badge(discount), left: inset, top: height - inset - badgeHeight }]);
  }
  return photo.jpeg({ quality: 90, chromaSubsampling: "4:4:4" }).toBuffer();
}
