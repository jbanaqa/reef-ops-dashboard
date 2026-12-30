import type { CollectionProduct } from "./collection-rotation";
import { shopifyGraphql } from "./shopify";

export type Availability = "AVAILABLE" | "ARCHIVED" | "UNPUBLISHED" | "SOLD_OUT";
export type RotationProduct = CollectionProduct & {
  availability: Availability;
  onlineQuantity: number;
};

type Variant = {
  id: string;
  availableForSale: boolean;
  sellableOnlineQuantity: number;
  inventoryPolicy: "DENY" | "CONTINUE";
  inventoryItem: { tracked: boolean };
};
type ProductPage = {
  id: string;
  variants: {
    nodes: Variant[];
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
};

const fields = `
  nodes { id availableForSale sellableOnlineQuantity inventoryPolicy inventoryItem { tracked } }
  pageInfo { hasNextPage endCursor }
`;
const firstVariants = `query RotationAvailability($ids: [ID!]!) {
  nodes(ids: $ids) { ... on Product { id variants(first: 10) { ${fields} } } }
}`;
const moreVariants = `query RotationMoreVariants($id: ID!, $after: String!) {
  product(id: $id) { id variants(first: 100, after: $after) { ${fields} } }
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

async function inspectVariants(id: string, first: ProductPage | null) {
  const seen = new Set<string>();
  const cursors = new Set<string>();
  let onlineQuantity = 0;
  let sellable = false;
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
      if (!v.inventoryItem.tracked || v.inventoryPolicy === "CONTINUE" || v.sellableOnlineQuantity > 0) sellable = true;
    }
    const info: ProductPage["variants"]["pageInfo"] = page.variants.pageInfo;
    if (typeof info?.hasNextPage !== "boolean") incomplete();
    if (!info.hasNextPage) break;
    if (!info.endCursor || cursors.has(info.endCursor)) incomplete();
    cursors.add(info.endCursor);
    const next = await rotationRead<{ data: { product: ProductPage | null } }>(
      moreVariants, { id, after: info.endCursor }
    );
    page = next.data.product;
  }
  return { onlineQuantity, availability: sellable ? "AVAILABLE" as const : "SOLD_OUT" as const };
}

export async function hydrateRotationAvailability(products: CollectionProduct[]): Promise<RotationProduct[]> {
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
      firstVariants, { ids: batch.map((p) => p.id) }
    );
    if (response.data?.nodes?.length !== batch.length) incomplete();
    for (const [index, product] of batch.entries()) {
      const stock = await inspectVariants(product.id, response.data.nodes[index]);
      results.set(product.id, { ...product, ...stock });
    }
  }
  if (results.size !== products.length) incomplete();
  return products.map((p) => results.get(p.id)!);
}
