import { blackFridayShopifyPhoto } from "./black-friday-badged-photo-url";
import badgeFont from "./black-friday-badge-glyphs.json";

const photoLimit = 4 * 1024 * 1024;
const photoType = /^image\/(?:avif|gif|jpe?g|png|webp)(?:;|$)/i;

async function readPhoto(response: Response) {
  const length = Number(response.headers.get("Content-Length"));
  if (!response.ok || !photoType.test(response.headers.get("Content-Type") || "") || length > photoLimit || !response.body) {
    await response.body?.cancel();
    throw new Error("Product image is unavailable");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks, size);
    size += value.byteLength;
    if (size > photoLimit) {
      await reader.cancel();
      throw new Error("Product image is too large");
    }
    chunks.push(value);
  }
}

/** Outline the bundled SIL-OFL Barlow Black Italic glyphs identically on every server. */
export function discountGlyphs(discount: number, tracking = 0) {
  let advance = 0;
  const paths = Array.from(`${discount}% OFF`, character => {
    const glyph = badgeFont.glyphs[character as keyof typeof badgeFont.glyphs];
    const path = glyph.path ? `<path d="${glyph.path}" transform="translate(${advance} 0)"/>` : "";
    advance += glyph.advance + tracking;
    return path;
  }).join("");
  return { paths, width: advance - tracking, unitsPerEm: badgeFont.unitsPerEm };
}

// A campaign can generate many requests for the same six thumbnails at once.
// Only retain small, versioned, successfully rendered JPEGs in process memory.
const thumbnails = new Map<string, Promise<Buffer>>();
async function thumbnail(key: string, render: () => Promise<Buffer>) {
  const existing = thumbnails.get(key);
  if (existing) return existing;
  if (thumbnails.size >= 48) thumbnails.delete(thumbnails.keys().next().value!);
  const pending = render();
  thumbnails.set(key, pending);
  try {
    return await pending;
  } catch (error) {
    if (thumbnails.get(key) === pending) thumbnails.delete(key);
    throw error;
  }
}

/** Keep origin restrictions, response limits, and the original-photo fallback identical across designs. */
export async function serveDealPhoto(request: Request, options: {
  render: (source: Buffer, discount: number, params: URLSearchParams) => Promise<Buffer>;
  storePhoto?: (source: string) => URL | undefined;
  squareSize?: number;
  maxDiscount?: number;
  allowZero?: boolean;
  cacheVariant?: (params: URLSearchParams) => string;
}) {
  const params = new URL(request.url).searchParams;
  const image = (options.storePhoto ?? blackFridayShopifyPhoto)(params.get("image") || "");
  const discount = params.get("discount") || "";
  if (!image || Number(discount) > (options.maxDiscount ?? 100) ||
      !(/^(?:[1-9][0-9]?|100)$/.test(discount) || (options.allowZero && discount === "0")))
    return new Response(null, { status: 400, headers: { "Cache-Control": "no-store" } });

  image.searchParams.set("width", String(options.squareSize ?? 640));
  if (options.squareSize) {
    image.searchParams.set("height", String(options.squareSize));
    image.searchParams.set("crop", "center");
  }
  try {
    const render = async () => {
      const photo = await readPhoto(await fetch(image, { redirect: "error", signal: AbortSignal.timeout(5000) }));
      return options.render(photo, Number(discount), params);
    };
    const bytes = options.cacheVariant && image.searchParams.has("v")
      ? await thumbnail(`${options.cacheVariant(params)}:${discount}:${image.href}`, render)
      : await render();
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "public, max-age=86400",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    // A temporary thumbnail failure can still display the original product photo.
    return new Response(null, {
      status: 307,
      headers: { Location: image.href, "Cache-Control": "no-store" },
    });
  }
}
