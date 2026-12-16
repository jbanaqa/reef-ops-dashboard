import { mkdir, readFile, rename, writeFile, rm } from "node:fs/promises";
import { randomUUID, createHash } from "node:crypto";
import { join } from "node:path";
import type { SearchProduct } from "./types";

export const shop = "coralsanonymous.com";
// Local snapshots must never be traced into the Next server build.
export const folder = join(/* turbopackIgnore: true */ process.cwd(), ".reef-search");
export type RetailSnapshot = { shop: typeof shop; capturedAt: string; products: SearchProduct[] };
export function fingerprint(snapshot: RetailSnapshot) {
  return createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
}
export async function readSnapshot<T>(file: string): Promise<T> {
  return JSON.parse((await readFile(/* turbopackIgnore: true */ folder + "/" + file, "utf8")).replace(/^\uFEFF/, ""));
}
export async function saveSnapshot(name: string, data: unknown) {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const temp = join(folder, randomUUID() + ".tmp");
  try {
    await writeFile(temp, JSON.stringify(data), { mode: 0o600, flag: "wx" });
    await rename(temp, join(folder, name));
  } finally {
    await rm(temp, { force: true });
  }
}
export function cents(raw: string) {
  if (typeof raw !== "string" || !/^\d{1,9}(?:\.\d{1,2})?$/.test(raw)) throw new Error("Invalid USD amount");
  const [units, decimal = ""] = raw.split(".");
  return Number(units) * 100 + Number(decimal.padEnd(2, "0"));
}
function identifier(value: number) {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error("Unsafe Shopify identifier");
  return String(value);
}
type StoreProduct = {
  id: number;
  title: string;
  handle: string;
  product_type: string;
  tags: string[];
  published_at: string | null;
  images: { src: string }[];
  variants: { id: number; title: string; sku: string | null; price: string; available: boolean }[];
};
export function eligibleListing(p: SearchProduct) {
  return Boolean(p.type.trim() || p.variants.some((v) => v.available || v.price > 0));
}
export function normalize(source: StoreProduct, crew: Set<string>): SearchProduct | null {
  if (
    !source.published_at ||
    /^warranty$/i.test(source.product_type) ||
    /^shipping-(?:protection|box-charge)\b/i.test(source.handle) ||
    /^shipping (?:protection|box charge)\b/i.test(source.title)
  )
    return null;
  const id = identifier(source.id);
  if (!source.title?.trim() || !source.handle || !source.variants?.length)
    throw new Error("Incomplete storefront product");
  const image = source.images[0]?.src;
  const tags = source.tags.filter((t) =>
    /^(?:wysiwyg|cuc|clean[- ]up[- ]crew|sps|lps|soft coral|beginner coral)$/i.test(t),
  );
  if (crew.has(id)) tags.push("clean-up-crew");
  return {
    id,
    handle: source.handle,
    title: source.title,
    type: source.product_type || "",
    tags,
    image: image && /^https:\/\/cdn\.shopify\.com\//i.test(image) ? image : null,
    variants: source.variants.map((v) => ({
      id: identifier(v.id),
      title: v.title,
      sku: v.sku ?? "",
      available: v.available === true,
      price: cents(v.price),
    })),
  };
}
export async function collect(path: "products" | "collections/clean-up-crew/products", request = fetch) {
  const products: StoreProduct[] = [];
  const seen = new Set<string>();
  for (let page = 1; page <= 100; page++) {
    const response = await request("https://" + shop + "/" + path + ".json?limit=250&page=" + page, {
      signal: AbortSignal.timeout(20000),
      redirect: "error",
      cache: "no-store",
    });
    if (!response.ok) throw new Error("Storefront catalog request failed: " + response.status);
    const body = (await response.json()) as { products: StoreProduct[] };
    if (!Array.isArray(body.products) || body.products.length > 250) throw new Error("Invalid catalog page");
    for (const p of body.products) {
      const id = identifier(p.id);
      if (seen.has(id))
        throw new Error("Catalog order changed during scan. Retry without replacing the previous index.");
      seen.add(id);
      products.push(p);
    }
    if (body.products.length < 250) return products;
  }
  throw new Error("Catalog scan exceeded safety limit");
}
export async function retailSnapshot(request = fetch): Promise<RetailSnapshot> {
  const crew = new Set(
    (await collect("collections/clean-up-crew/products", request)).map((p) => identifier(p.id)),
  );
  const rows = await collect("products", request);
  const products = rows
    .map((p) => normalize(p, crew))
    .filter((p): p is SearchProduct => p !== null && eligibleListing(p));
  const variants = products.flatMap((p) => p.variants.map((v) => v.id));
  if (
    !products.length ||
    new Set(variants).size !== variants.length ||
    new Set(products.map((p) => p.handle)).size !== products.length
  )
    throw new Error("Catalog is empty or has duplicate handles or variants");
  return { shop, capturedAt: new Date().toISOString(), products };
}
