import type { CollectionProduct } from "./collection-rotation";
import { shopifyGraphql } from "./shopify";

export type Availability = "AVAILABLE" | "ARCHIVED" | "UNPUBLISHED" | "SOLD_OUT";
export type RotationProduct = CollectionProduct & {
  availability: Availability;
  onlineQuantity: number;
  // Only Deal Busters requests variant prices. null means incomplete price evidence.
  minimumDiscount?: number | null;
};

// Use the store and immutable Shopify ID, never a reused title or URL handle.
export function isDealBusters(shop: string, collectionId: string) {
  return shop === "corals-anonymous.myshopify.com" &&
    collectionId === "gid://shopify/Collection/265437184160";
}

type Variant = {
  id: string;
  availableForSale: boolean;
  sellableOnlineQuantity: number;
  inventoryPolicy: "DENY" | "CONTINUE";
  inventoryItem: { tracked: boolean };
  price?: string;
  compareAtPrice?: string | null;
};
type ProductPage = {
  id: string;
  variants: {
    nodes: Variant[];
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
};

const fields = (prices: boolean) => `
  nodes { id availableForSale sellableOnlineQuantity inventoryPolicy inventoryItem { tracked }${prices ? " price compareAtPrice" : ""} }
  pageInfo { hasNextPage endCursor }
`;
const firstVariants = (prices: boolean) => `query RotationAvailability($ids: [ID!]!) {
  nodes(ids: $ids) { ... on Product { id variants(first: 10) { ${fields(prices)} } } }
}`;
const moreVariants = (prices: boolean) => `query RotationMoreVariants($id: ID!, $after: String!) {
  product(id: $id) { id variants(first: 100, after: $after) { ${fields(prices)} } }
}`;

// Retry only read traffic. A missing page must not be mistaken for zero stock.
export async function rotationRead<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await shopifyGraphql<T>(query, variables);
    } catch (error) {
      if (attempt >= 3 || !(error instanceof Error) || !/THROTTLED|HTTP 429/.test(error.message)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt));
    }
  }
}

function incomplete(): never {
  throw new Error("Incomplete Shopify availability. Retry after the catalog has finished updating.");
}

function displayedDiscount(v: Variant): number | null {
  const money = (value: unknown): value is string =>
    typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value));
  if (!money(v.price) || (v.compareAtPrice !== null && !money(v.compareAtPrice))) return null;
  const price = Number(v.price), compare = Number(v.compareAtPrice);
  return compare > price ? Math.round(100 * (1 - price / compare)) : 0;
}

async function inspectVariants(id: string, first: ProductPage | null, prices: boolean) {
  const seen = new Set<string>();
  const cursors = new Set<string>();
  let onlineQuantity = 0;
  let sellable = false;
  let minimumDiscount: number | null = 100;
  let page = first;
  while (true) {
    if (page?.id !== id || !page.variants?.nodes?.length) incomplete();
    for (const v of page.variants.nodes) {
      if (!v?.id || seen.has(v.id) || typeof v.availableForSale !== "boolean" ||
          !Number.isInteger(v.sellableOnlineQuantity) || typeof v.inventoryItem?.tracked !== "boolean" ||
          !["DENY", "CONTINUE"].includes(v.inventoryPolicy)) incomplete();
      seen.add(v.id);
      if (!v.availableForSale) continue;
      // One purchasable variant suffices. Negative quantities at other locations
      // or on a sibling variant must never cancel it out.
      onlineQuantity += Math.max(0, v.sellableOnlineQuantity);
      if (!v.inventoryItem.tracked || v.inventoryPolicy === "CONTINUE" || v.sellableOnlineQuantity > 0) {
        sellable = true;
        if (prices && minimumDiscount !== null) {
          const percent = displayedDiscount(v);
          minimumDiscount = percent === null ? null : Math.min(minimumDiscount, percent);
        }
      }
    }
    const info: ProductPage["variants"]["pageInfo"] = page.variants.pageInfo;
    if (typeof info?.hasNextPage !== "boolean") incomplete();
    if (!info.hasNextPage) break;
    if (!info.endCursor || cursors.has(info.endCursor)) incomplete();
    cursors.add(info.endCursor);
    const next = await rotationRead<{ data: { product: ProductPage | null } }>(
      moreVariants(prices), { id, after: info.endCursor }
    );
    page = next.data.product;
  }
  return { onlineQuantity, availability: sellable ? "AVAILABLE" as const : "SOLD_OUT" as const,
    ...(prices && sellable ? { minimumDiscount } : {}) };
}

export async function hydrateRotationAvailability(products: CollectionProduct[], prices = false): Promise<RotationProduct[]> {
  const online: CollectionProduct[] = [];
  const results = new Map<string, RotationProduct>();
  for (const product of products) {
    if (!product.status || (product.status === "ACTIVE" && product.onlineStoreUrl === undefined)) incomplete();
    if (product.status !== "ACTIVE" || !product.onlineStoreUrl) {
      results.set(product.id, { ...product, onlineQuantity: 0,
        availability: product.status === "ACTIVE" ? "UNPUBLISHED" : "ARCHIVED" });
    } else {
      online.push(product);
    }
  }
  // Avoid variant reads for thousands of archived WYSIWYGs.
  for (let i = 0; i < online.length; i += 35) {
    const batch = online.slice(i, i + 35);
    const response = await rotationRead<{data: {nodes: (ProductPage | null)[]}}>(
      firstVariants(prices), { ids: batch.map((p) => p.id) }
    );
    if (response.data?.nodes?.length !== batch.length) incomplete();
    for (const [index, product] of batch.entries()) {
      const stock = await inspectVariants(product.id, response.data.nodes[index], prices);
      results.set(product.id, { ...product, ...stock });
    }
  }
  if (results.size !== products.length) incomplete();
  return products.map((p) => results.get(p.id)!);
}
