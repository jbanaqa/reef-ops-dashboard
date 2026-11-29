export const ALT_BATCH_SIZE = 10;
const ALT_MAX_LENGTH = 125;

export type AltProduct = {
  id: string;
  title: string;
  status: string;
  onlineStoreUrl: string | null;
};
export type AltImage = { id: string; alt: string | null; fileStatus: string };
export type AltCandidate = { id: string; alt: string; productId: string };
export type AltChange = Omit<AltCandidate, "productId">;
export type AltWriteGateway = {
  currentProducts(ids: string[]): Promise<((AltProduct & { mediaIds: string[] }) | null)[]>;
  currentImages(ids: string[]): Promise<(AltImage | null)[]>;
  writeAlts(changes: AltChange[]): Promise<{
    updatedIds: string[];
    errors: { field?: string[] | null; message: string }[];
  }>;
};

export function isProductId(id: unknown): id is string {
  return typeof id === "string" && /^gid:\/\/shopify\/Product\/[1-9]\d*$/.test(id);
}

export function isImageId(id: unknown): id is string {
  return typeof id === "string" && /^gid:\/\/shopify\/MediaImage\/[1-9]\d*$/.test(id);
}

function productAlt(title: string) {
  const alt = title.replace(/\s+/gu, " ").trim();
  return alt && Array.from(alt).length <= ALT_MAX_LENGTH ? alt : null;
}

function isPublicProduct(product: AltProduct | undefined | null): product is AltProduct {
  return !!product && product.status === "ACTIVE" && !!product.onlineStoreUrl;
}

function rowObject(row: unknown): Record<string, unknown> {
  if (!row || typeof row !== "object" || Array.isArray(row)) {
    throw new Error("Unexpected product image audit row.");
  }
  return row as Record<string, unknown>;
}

/** Build a complete ownership index before proposing any changes. */
export async function buildAltPlan(rows: AsyncIterable<unknown>) {
  const products = new Map<string, AltProduct>();
  const images = new Map<string, AltImage & { owner: string; shared: boolean }>();
  const referencedProducts = new Set<string>();

  for await (const input of rows) {
    const row = rowObject(input);
    if (!("__parentId" in row)) {
      if (!isProductId(row.id) || typeof row.title !== "string" || typeof row.status !== "string" ||
          (row.onlineStoreUrl !== null && typeof row.onlineStoreUrl !== "string") || products.has(row.id)) {
        throw new Error("Unexpected product in image audit.");
      }
      products.set(row.id, { id: row.id, title: row.title, status: row.status, onlineStoreUrl: row.onlineStoreUrl });
      continue;
    }

    if (!isProductId(row.__parentId) || typeof row.id !== "string" ||
        !/^gid:\/\/shopify\/(MediaImage|Video|ExternalVideo|Model3d)\/[1-9]\d*$/.test(row.id) ||
        (row.__typename !== undefined && !row.id.startsWith(`gid://shopify/${row.__typename}/`))) {
      throw new Error("Unexpected media relationship in product image audit.");
    }
    referencedProducts.add(row.__parentId);
    if (!isImageId(row.id)) continue;
    if ((row.alt !== null && typeof row.alt !== "string") || typeof row.fileStatus !== "string") {
      throw new Error("Incomplete photo data in product image audit.");
    }
    const previous = images.get(row.id);
    if (!previous) {
      images.set(row.id, { id: row.id, alt: row.alt, fileStatus: row.fileStatus, owner: row.__parentId, shared: false });
    } else if (row.__parentId !== previous.owner) {
      previous.shared = true;
    } else if (row.alt !== previous.alt || row.fileStatus !== previous.fileStatus) {
      throw new Error("Conflicting photo data in product image audit.");
    }
  }

  for (const parent of referencedProducts) {
    if (!products.has(parent)) throw new Error("Missing parent product in image audit.");
  }

  const candidates: AltCandidate[] = [];
  let shared = 0;
  let explicitlyEmpty = 0;
  for (const image of images.values()) {
    if (image.shared) shared++;
    const product = products.get(image.owner);
    if (!isPublicProduct(product)) continue;
    if (image.alt !== null && !image.alt.trim()) explicitlyEmpty++;
    if (image.shared || image.alt !== null || image.fileStatus !== "READY") continue;
    const alt = productAlt(product.title);
    if (alt !== null) candidates.push({ id: image.id, productId: product.id, alt });
  }

  return { products: products.size, images: images.size, shared, explicitlyEmpty, candidates };
}

export function parseAltCandidates(input: unknown): AltCandidate[] {
  if (!Array.isArray(input)) throw new Error("Invalid product image candidate list.");
  const seen = new Set<string>();
  return input.map((item) => {
    const row = rowObject(item);
    if (!isImageId(row.id) || !isProductId(row.productId) || typeof row.alt !== "string" ||
        productAlt(row.alt) !== row.alt || seen.has(row.id)) {
      throw new Error("Invalid product image candidate.");
    }
    seen.add(row.id);
    return { id: row.id, alt: row.alt, productId: row.productId };
  });
}

function validateRead<T extends { id: string }>(ids: string[], rows: (T | null)[]) {
  if (rows.length !== ids.length || rows.some((row, index) => row !== null && row?.id !== ids[index])) {
    throw new Error("Shopify did not confirm the expected image audit records.");
  }
  return new Map(rows.flatMap((row) => row === null ? [] : [[row.id, row] as const]));
}

export async function applyAltBatch(gateway: AltWriteGateway, candidates: AltCandidate[]) {
  if (candidates.length > ALT_BATCH_SIZE) throw new Error("Too many product image changes in one batch.");
  const batch = parseAltCandidates(candidates);
  if (!batch.length) return { updated: 0, skipped: 0, rejected: 0 };

  const productIds = [...new Set(batch.map(({ productId }) => productId))];
  const products = validateRead(productIds, await gateway.currentProducts(productIds));
  const eligible = batch.filter(({ id, alt, productId }) => {
    const product = products.get(productId);
    return product && isPublicProduct(product) && productAlt(product.title) === alt && product.mediaIds.includes(id);
  });
  if (!eligible.length) return { updated: 0, skipped: batch.length, rejected: 0 };

  // Last read before writing: if a human or another system added text since
  // discovery, leave it alone. Shopify fileUpdate has no conditional write.
  const imageIds = eligible.map(({ id }) => id);
  const images = validateRead(imageIds, await gateway.currentImages(imageIds));
  const changes = eligible.flatMap(({ id, alt }) => {
    const image = images.get(id);
    return image?.alt === null && image.fileStatus === "READY" ? [{ id, alt }] : [];
  });
  if (!changes.length) return { updated: 0, skipped: batch.length, rejected: 0 };

  const result = await gateway.writeAlts(changes);
  const requested = new Set(changes.map(({ id }) => id));
  const updated = new Set(result.updatedIds);
  if (updated.size !== result.updatedIds.length || [...updated].some((id) => !requested.has(id)) ||
      (!result.errors.length && updated.size !== changes.length)) {
    throw new Error("Shopify did not confirm the outcome of the alt text update.");
  }
  return { updated: updated.size, skipped: batch.length - changes.length, rejected: changes.length - updated.size };
}
