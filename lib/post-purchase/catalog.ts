type Money = { amount: string; currencyCode: string };
type ProductImage = { url: string; alt?: string };
type SelectedOption = { name: string; value: string };

export type CatalogVariantOption = {
  variantId: number;
  variantTitle?: string;
  imageUrl?: string;
  imageAlt?: string;
  price?: Money;
  compareAtPrice?: Money;
  selectedOptions?: SelectedOption[];
};

export type CatalogProduct = {
  productId: number;
  productTitle: string;
  imageUrl?: string;
  imageAlt?: string;
  images?: ProductImage[];
  variants: CatalogVariantOption[];
};

type ShopifyImage = { url: string; altText: string | null } | null;

type VariantNode = {
  id: string;
  title: string;
  availableForSale: boolean;
  currentlyNotInStock: boolean;
  requiresComponents: boolean;
  image: ShopifyImage;
  price?: Money | null;
  compareAtPrice?: Money | null;
  selectedOptions?: SelectedOption[];
};

type VariantPage = {
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
  nodes: VariantNode[];
};

type ProductNode = {
  id: string;
  title: string;
  onlineStoreUrl: string | null;
  requiresSellingPlan: boolean;
  isGiftCard: boolean;
  featuredImage: ShopifyImage;
  images?: { nodes: ShopifyImage[] };
  variants: VariantPage;
};

const PRODUCT_GID = "gid://shopify/Product/";
const VARIANT_GID = "gid://shopify/ProductVariant/";
// Tokenless Storefront requests have a 1,000 point complexity limit. Keep the
// two nested connections small in the parallel batched request.
const PRODUCT_BATCH_SIZE = 8;
const INITIAL_VARIANT_PAGE_SIZE = 16;
const VARIANT_PAGE_SIZE = 100;
const MAX_PRODUCT_IMAGES = 8;

const IMAGE_FIELDS = "url(transform: { maxWidth: 480 }) altText";
const VARIANT_FIELDS = `
  id title availableForSale currentlyNotInStock requiresComponents
  image { ${IMAGE_FIELDS} }
  price { amount currencyCode }
  compareAtPrice { amount currencyCode }
  selectedOptions { name value }
`;
const VARIANT_PAGE_FIELDS = `
  pageInfo { hasNextPage endCursor }
  nodes { ${VARIANT_FIELDS} }
`;

const PRODUCT_CATALOG_QUERY = `
  query PostPurchaseProducts($ids: [ID!]!, $pageSize: Int!, $country: CountryCode) @inContext(country: $country) {
    nodes(ids: $ids) {
      ... on Product {
        id title onlineStoreUrl requiresSellingPlan isGiftCard
        featuredImage { ${IMAGE_FIELDS} }
        images(first: ${MAX_PRODUCT_IMAGES}) { nodes { ${IMAGE_FIELDS} } }
        variants(first: $pageSize) { ${VARIANT_PAGE_FIELDS} }
      }
    }
  }
`;

const PRODUCT_VARIANTS_QUERY = `
  query PostPurchaseProductVariants($id: ID!, $after: String!, $pageSize: Int!, $country: CountryCode) @inContext(country: $country) {
    node(id: $id) {
      ... on Product {
        variants(first: $pageSize, after: $after) { ${VARIANT_PAGE_FIELDS} }
      }
    }
  }
`;

function validShopDomain(shopDomain: string) {
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/i.test(shopDomain);
}

function catalogIds(ids: readonly number[], prefix: string) {
  return [...new Set(ids)]
    .filter((id) => Number.isSafeInteger(id) && id > 0)
    .map((id) => `${prefix}${id}`);
}

async function requestCatalog<T>(
  shopDomain: string,
  query: string,
  variables: Record<string, unknown>,
  signal: AbortSignal,
): Promise<T | undefined> {
  try {
    const response = await fetch(`https://${shopDomain}/api/2026-07/graphql.json`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
      cache: "no-store",
      redirect: "error",
      signal,
    });
    if (!response.ok) return;
    const body: { data?: T; errors?: unknown[] } = await response.json();
    if (!body?.errors?.length) return body?.data;
  } catch {
    // A temporary catalog failure skips offers for the affected products.
  }
}

function toVariantOption(node: VariantNode): CatalogVariantOption | undefined {
  if (node.availableForSale !== true || node.currentlyNotInStock !== false ||
      node.requiresComponents !== false || !node.id.startsWith(VARIANT_GID)) return;

  const variantId = Number(node.id.slice(VARIANT_GID.length));
  if (!Number.isSafeInteger(variantId) || variantId <= 0) return;
  const isDefault = node.title === "Default Title";
  return {
    variantId,
    variantTitle: isDefault ? undefined : node.title,
    imageUrl: node.image?.url,
    imageAlt: node.image?.altText ?? undefined,
    ...(node.price ? { price: node.price } : {}),
    ...(node.compareAtPrice ? { compareAtPrice: node.compareAtPrice } : {}),
    ...(!isDefault && node.selectedOptions?.length ? { selectedOptions: node.selectedOptions } : {}),
  };
}

function productGallery(node: ProductNode) {
  const images = new Map<string, ProductImage>();
  for (const image of [node.featuredImage, ...(node.images?.nodes ?? [])]) {
    if (!image?.url.startsWith("https://") || images.has(image.url)) continue;
    images.set(image.url, { url: image.url, ...(image.altText ? { alt: image.altText } : {}) });
    if (images.size === MAX_PRODUCT_IMAGES) break;
  }
  return [...images.values()];
}

async function collectProduct(shopDomain: string, node: ProductNode, signal: AbortSignal, country?: string) {
  if (!node.onlineStoreUrl || node.requiresSellingPlan || node.isGiftCard) return;
  const variants: CatalogVariantOption[] = [];
  let page = node.variants;
  const seenVariants = new Set<number>();
  const seenCursors = new Set<string>();
  while (true) {
    for (const variantNode of page.nodes) {
      const variant = toVariantOption(variantNode);
      if (variant && !seenVariants.has(variant.variantId)) {
        variants.push(variant);
        seenVariants.add(variant.variantId);
      }
    }

    if (!page.pageInfo.hasNextPage) break;
    const after = page.pageInfo.endCursor;
    if (!after || seenCursors.has(after) || signal.aborted) return;
    seenCursors.add(after);
    const data = await requestCatalog<{ node: { variants: VariantPage } | null }>(
      shopDomain, PRODUCT_VARIANTS_QUERY, { id: node.id, after, pageSize: VARIANT_PAGE_SIZE, country }, signal,
    );
    if (!data?.node?.variants) return;
    page = data.node.variants;
  }
  if (!variants.length) return;

  const images = productGallery(node);
  return {
    productId: Number(node.id.slice(PRODUCT_GID.length)),
    productTitle: node.title,
    imageUrl: node.featuredImage?.url,
    imageAlt: node.featuredImage?.altText ?? undefined,
    ...(images.length ? { images } : {}),
    variants,
  };
}

export async function loadApprovedProducts(
  shopDomain: string,
  productIds: readonly number[],
  country?: string,
): Promise<CatalogProduct[]> {
  if (!validShopDomain(shopDomain)) return [];
  const ids = catalogIds(productIds, PRODUCT_GID);
  if (!ids.length || ids.length > 250) return [];

  const signal = AbortSignal.timeout(1500);
  const batches: string[][] = [];
  for (let i = 0; i < ids.length; i += PRODUCT_BATCH_SIZE) {
    batches.push(ids.slice(i, i + PRODUCT_BATCH_SIZE));
  }
  const products = await Promise.all(batches.map(async (batch) => {
    const data = await requestCatalog<{ nodes: (ProductNode | null)[] }>(
      shopDomain, PRODUCT_CATALOG_QUERY, { ids: batch, pageSize: INITIAL_VARIANT_PAGE_SIZE, country }, signal,
    );
    if (!Array.isArray(data?.nodes)) return [];
    const nodesById = new Map(data.nodes.flatMap((node) => node ? [[node.id, node]] : []));
    return Promise.all(batch.map((id) => {
      const node = nodesById.get(id);
      return node ? collectProduct(shopDomain, node, signal, country) : undefined;
    }));
  }));

  return products.flat().filter((product) => product !== undefined);
}
