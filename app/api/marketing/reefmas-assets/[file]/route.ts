import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { newYearFiles } from "@/lib/marketing/new-year-2027";

const mediaTypes = {
  "last-call-hero-v1.jpg": "image/jpeg",
  "last-call-hero-v2.jpg": "image/jpeg",
  "last-call-steals-v1.png": "image/png",
  "last-call-picks-v1.png": "image/png",
  "last-call-more-v1.png": "image/png",
  "last-call-torch-v1.gif": "image/gif",
  "snow-hero-desktop-v1.jpg": "image/jpeg",
  "snow-rewards-mobile-v1.jpg": "image/jpeg",
  "snow-rewards-desktop-v1.jpg": "image/jpeg",
  "snow-code-mobile-v1.png": "image/png",
  "snow-code-desktop-v1.png": "image/png",
  "snow-heading-mobile-v1.png": "image/png",
  "snow-heading-desktop-v1.png": "image/png",
  "snow-shop-mobile-v1.png": "image/png",
  "snow-shop-desktop-v1.png": "image/png",
  "reward-50-v1.jpg": "image/jpeg",
  "reward-100-v1.jpg": "image/jpeg",
  "reward-copy-v1.png": "image/png",
  "hero-desktop-v1.jpg": "image/jpeg",
  "hero-mobile-v1.jpg": "image/jpeg",
  "rewards-desktop-v1.gif": "image/gif",
  "rewards-mobile-v1.gif": "image/gif",
  "bundle-desktop-v1.jpg": "image/jpeg",
  "bundle-mobile-v1.jpg": "image/jpeg",
  "picks-heading-desktop-v1.png": "image/png",
  "picks-heading-mobile-v1.png": "image/png",
  "shop-desktop-v1.png": "image/png",
  "shop-mobile-v1.png": "image/png",
  "fraunces-v1.woff2": "font/woff2",
  "dm-sans-v1.woff2": "font/woff2",
} as const;

// Email clients need the original animated GIFs and artwork without dashboard login.
export async function GET(_request: Request, context: { params: Promise<{ file: string }> }) {
  const { file } = await context.params;
  if (!Object.hasOwn(mediaTypes, file) && !newYearFiles.has(file)) return new Response(null, { status: 404 });
  const bytes = await readFile(join(process.cwd(), "public", "reefmas", file));
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": mediaTypes[file as keyof typeof mediaTypes] ?? "image/jpeg",
      "Cache-Control": "public, max-age=31536000, immutable",
      "Access-Control-Allow-Origin": "*",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
