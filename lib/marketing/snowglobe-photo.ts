import { readFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { discountGlyphs } from "./deal-photo";

// The two transparent frames are the full image half of the approved design at 2×.
// The tag and its lettering are part of the JPEG, so inboxes need no SVG or positioning.
function giftTag(discount: number, right: boolean, mobile: boolean) {
  const { paths, width, unitsPerEm } = discountGlyphs(discount, -14);
  const scale = Math.min(32 / unitsPerEm, 124 / width);
  const position = mobile ? "translate(12.5 25.4) scale(.879)" : "translate(74.8 37.3) scale(1.36)";
  const outline = "M6 34Q6 26 14 26H141Q146 26 150 29L176 50Q183 56 176 62L150 83Q146 86 141 86H14Q6 86 6 78Z";
  // Mirror the tag's position without reversing the type or product photograph.
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${mobile ? 390 : 680}" height="${mobile ? 414 : 680}">
    <defs>
      <linearGradient id="foil" x1="0" y1="0" x2=".92" y2=".33">
        <stop stop-color="#ffe099"/><stop offset=".27" stop-color="#ffedaf"/>
        <stop offset=".58" stop-color="#ffd06b"/><stop offset=".93" stop-color="#ffdb82"/><stop offset="1" stop-color="#f7b33f"/>
      </linearGradient>
    </defs>
    <g transform="${right ? "translate(" + (mobile ? 390 : 680) + " 0) scale(-1 1)" : ""} ${position}">
      <g transform="rotate(-13 153 56)">
        <path d="${outline}" transform="translate(0 4)" fill="#152b52" opacity=".2"/>
        <path d="${outline}" fill="url(#foil)" stroke="#ad6a14" stroke-width="1.8"/>
        <path d="M10 34Q10 30 15 30H141Q144 30 147 32L174 54Q176 56 174 58L147 80Q144 82 141 82H15Q10 82 10 78Z" stroke="#fff3c4" stroke-width="2.6" fill="none"/>
        <circle cx="155" cy="56" r="8.8" fill="#fff6cd" stroke="#c2842b" stroke-width="1.8"/>
        <circle cx="155" cy="56" r="5.8" fill="#542e0d"/>
        <g fill="#041e4a" transform="translate(77 68) scale(${right ? -scale : scale} ${-scale}) translate(${-width / 2} 0)">${paths}</g>
      </g>
      <path d="M155 55C161 29 183 9 209 13" stroke="#975711" stroke-width="4.5" fill="none" stroke-linecap="round"/>
      <path d="M155 55C161 29 183 9 209 13" stroke="#ffdc8a" stroke-width="2.1" fill="none" stroke-linecap="round"/>
    </g>
  </svg>`);
}

export async function renderSnowglobePhoto(source: Buffer, discount: number, right: boolean, mobile: boolean, crop = false) {
  const frame = mobile
    ? await readFile(join(process.cwd(), "lib/marketing/snowglobe/mobile-v1.png"))
    : await readFile(join(process.cwd(), "lib/marketing/snowglobe/desktop-v1.png"));
  const { width, height, centerX, centerY, diameter } = mobile
    ? { width: 390, height: 414, centerX: 197, centerY: 220, diameter: 312 }
    : { width: 680, height: 680, centerX: 360, centerY: 363, diameter: 514 };
  const size = crop ? Math.round(diameter * 1.16) : diameter;
  const left = Math.round((right ? width - centerX : centerX) - diameter / 2 - (size - diameter) * .28);
  const top = Math.round(centerY - diameter / 2 - (size - diameter) * .32);
  const photo = await sharp(source, { limitInputPixels: 16_000_000 }).autoOrient()
    .resize(size, size, { fit: "cover", position: "centre" }).ensureAlpha().raw().toBuffer();
  return sharp({ create: { width, height, channels: 3, background: "#f1f7ff" } })
    .composite([
      { input: photo, raw: { width: size, height: size, channels: 4 }, left, top },
      { input: right ? await sharp(frame).flop().png().toBuffer() : frame, left: 0, top: 0 },
      ...(discount ? [{ input: giftTag(discount, right, mobile), left: 0, top: 0 }] : []),
    ]).jpeg({ quality: 91, chromaSubsampling: "4:4:4" }).toBuffer();
}
