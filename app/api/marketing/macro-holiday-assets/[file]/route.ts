import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { macroNewYearFiles } from "@/lib/marketing/macro-new-year";

// Keep these versioned names available to previously delivered messages.
// Inbox image proxies and web fonts need anonymous access to just these files.
const types = new Map([
  ["hero-desktop-v1.jpg", "image/jpeg"],
  ["hero-mobile-v1.jpg", "image/jpeg"],
  ["offer-desktop-v1.jpg", "image/jpeg"],
  ["offer-mobile-v1.jpg", "image/jpeg"],
  ["fern-desktop-v1.jpg", "image/jpeg"],
  ["fern-mobile-v1.jpg", "image/jpeg"],
  ["closing-desktop-v1.png", "image/png"],
  ["closing-mobile-v1.png", "image/png"],
  ["pine-v1.jpg", "image/jpeg"],
  ["heading-favorites-v1.png", "image/png"],
  ["heading-aquascape-v1.png", "image/png"],
  ["shop-desktop-v1.png", "image/png"],
  ["shop-mobile-v1.png", "image/png"],
  ["cormorant-v1.woff2", "font/woff2"],
  ["jost-v1.woff2", "font/woff2"],
]);
for (const file of macroNewYearFiles) types.set(file, file.endsWith(".png") ? "image/png" : "image/jpeg");

export async function GET(_request: Request, context: { params: Promise<{ file: string }> }) {
  const { file } = await context.params;
  const type = types.get(file);
  if (!type) return new Response(null, { status: 404 });
  const bytes = await readFile(join(process.cwd(), "public", "macro-holiday", file));
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": type,
      "Cache-Control": "public, max-age=31536000, immutable",
      "Access-Control-Allow-Origin": "*",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
