import sharp from "sharp";
import { discountGlyphs } from "./deal-photo";

// Render at 2× the 196px desktop card width. The notched ribbon stays attached
// to the image in mail clients that do not support positioned HTML or clip-path.
function reefmasRibbon(discount: number, green: boolean) {
  const { paths, width, unitsPerEm } = discountGlyphs(discount, 24);
  const scale = 25.2 / unitsPerEm;
  // Undo the bundled italic slant and give the bold capitals the wider spacing of the template.
  const horizontal = scale * 1.14;
  const ribbonWidth = Math.round(17 + width * horizontal + 34);
  const notch = ribbonWidth - 15;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${ribbonWidth}" height="54">
    <path fill="#ebc076" d="M0 0H${ribbonWidth}L${notch} 27L${ribbonWidth} 54H0Z"/>
    <path fill="${green ? "#014c34" : "#a91027"}" d="M0 2H${ribbonWidth - 1}L${notch} 27L${ribbonWidth - 1} 52H0Z"/>
    <g fill="#fff6d5" transform="translate(17 36) skewX(8) scale(${horizontal} ${-scale})">${paths}</g>
  </svg>`);
}

export function renderReefmasPhoto(source: Buffer, discount: number, green: boolean): Promise<Buffer> {
  const photo = sharp(source, { limitInputPixels: 16_000_000 })
    .autoOrient()
    .resize(392, 335, { fit: "cover", position: "centre" })
    .flatten({ background: "#164329" });
  if (discount) photo.composite([{ input: reefmasRibbon(discount, green), left: 0, top: 20 }]);
  return photo.jpeg({ quality: 88, chromaSubsampling: "4:4:4" }).toBuffer();
}
