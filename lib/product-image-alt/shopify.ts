import { getShopifyShopDomain, shopifyGraphql } from "../shopify";
import { ShopifyRequestNotExecutedError } from "../shopify-request-error";

export const PRODUCT_IMAGE_ALT_SHOP = "corals-anonymous.myshopify.com";

export const PRODUCT_IMAGE_ALT_PRODUCTS_PAGE = `
  query ProductImageAltProductsPage($first: Int!, $after: String) {
    products(first: $first, after: $after, sortKey: ID, query: "status:active,draft,archived,unlisted") {
      pageInfo { hasNextPage endCursor }
      nodes {
        id
        title
        status
        onlineStoreUrl
        media(first: 5) {
          pageInfo { hasNextPage endCursor }
          nodes {
            __typename
            id
            ... on MediaImage { alt fileStatus }
          }
        }
      }
    }
  }
`;

export const PRODUCT_IMAGE_ALT_MEDIA_PAGE = `
  query ProductImageAltMediaPage($id: ID!, $after: String!) {
    product(id: $id) {
      id
      media(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          __typename
          id
          ... on MediaImage { alt fileStatus }
        }
      }
    }
  }
`;

export const PRODUCT_IMAGE_ALT_CURRENT_IMAGES = `
  query CurrentProductImagesForAlt($ids: [ID!]!) {
    nodes(ids: $ids) {
      __typename
      id
      ... on MediaImage { alt fileStatus }
    }
  }
`;

export const PRODUCT_IMAGE_ALT_CURRENT_PRODUCTS = `
  query CurrentProductsForImageAlt($ids: [ID!]!) {
    nodes(ids: $ids) {
      __typename
      id
      ... on Product {
        title
        status
        onlineStoreUrl
        media(first: 50) { nodes { id } }
      }
    }
  }
`;

export const PRODUCT_IMAGE_ALT_UPDATE = `
  mutation UpdateProductImageAlts($files: [FileUpdateInput!]!) {
    fileUpdate(files: $files) {
      files { id alt }
      userErrors { field message }
    }
  }
`;

const PRODUCT_ID = /^gid:\/\/shopify\/Product\/\d+$/;
const MEDIA_IMAGE_ID = /^gid:\/\/shopify\/MediaImage\/\d+$/;
const MEDIA_ID = /^gid:\/\/shopify\/[A-Za-z][A-Za-z0-9]*\/\d+$/;
const MAX_BATCH = 50;
const MAX_PRODUCT_BATCH = 10;
const PRODUCT_PAGE_SIZE = 100;
const INITIAL_MEDIA_PAGE_SIZE = 5;
const MEDIA_PAGE_SIZE = 100;
const MAX_MEDIA_PAGES = 5;

export type ShopifyAltUserError = { field?: string[] | null; message: string };
type LookupImage = { id: string; alt: string | null; fileStatus: string };
type LookupProduct = { id: string; title: string; status: string; onlineStoreUrl: string | null; mediaIds: string[] };

type GatewayDependencies = {
  graphql?: (query: string, variables: Record<string, unknown>) => Promise<unknown>;
  shopDomain?: () => string;
};

function malformed(): never {
  throw new Error("Shopify returned an unexpected product-image audit response.");
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return malformed();
  return value as Record<string, unknown>;
}

function string(value: unknown): string {
  if (typeof value !== "string") return malformed();
  return value;
}

function optionalString(value: unknown): string | null {
  return value === null ? null : string(value);
}

function userErrors(value: unknown): ShopifyAltUserError[] {
  if (!Array.isArray(value)) return malformed();
  return value.map((error: unknown) => {
    const fields = record(error);
    if (fields.field != null && (!Array.isArray(fields.field) || !fields.field.every((entry: unknown) => typeof entry === "string"))) {
      return malformed();
    }
    return { field: fields.field as string[] | null | undefined, message: string(fields.message) };
  });
}

function assertIds(ids: string[], pattern: RegExp) {
  if (ids.length > MAX_BATCH || !ids.every((id) => typeof id === "string" && pattern.test(id))) {
    throw new Error("Invalid Shopify product-image batch.");
  }
}

function connectionPage(value: unknown, previous: string | null, limit: number) {
  const connection = record(value);
  const pageInfo = record(connection.pageInfo);
  const cursor = optionalString(pageInfo.endCursor);
  if (!Array.isArray(connection.nodes) || connection.nodes.length > limit || typeof pageInfo.hasNextPage !== "boolean") return malformed();
  if (pageInfo.hasNextPage && (!cursor || cursor === previous || connection.nodes.length === 0)) return malformed();
  return {
    nodes: connection.nodes.map(record),
    next: pageInfo.hasNextPage ? cursor : null,
  };
}

export function createShopifyAltGateway(dependencies: GatewayDependencies = {}) {
  const graphql = dependencies.graphql ?? shopifyGraphql;
  const shopDomain = dependencies.shopDomain ?? getShopifyShopDomain;

  function assertShop() {
    if (shopDomain().toLowerCase() !== PRODUCT_IMAGE_ALT_SHOP) {
      throw new Error("Product-image alt maintenance is configured for Corals Anonymous only.");
    }
  }

  async function query(queryText: string, variables: Record<string, unknown>) {
    assertShop();
    return record(record(await graphql(queryText, variables)).data);
  }

  async function auditQuery(queryText: string, variables: Record<string, unknown>) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await query(queryText, variables);
      } catch (error) {
        if (attempt === 2 || !(error instanceof ShopifyRequestNotExecutedError) || !error.message.includes("(THROTTLED)")) throw error;
        await new Promise((resolve) => setTimeout(resolve, 1_000 * (attempt + 1)));
      }
    }
  }

  async function lookupNodes(queryText: string, ids: string[], idPattern: RegExp) {
    assertIds(ids, idPattern);
    if (ids.length === 0) return [];
    const { nodes } = await query(queryText, { ids });
    if (!Array.isArray(nodes) || nodes.length !== ids.length) return malformed();
    return nodes.map((value: unknown, index: number) => {
      if (value === null) return null;
      const node = record(value);
      if (node.id !== ids[index]) return malformed();
      return node;
    });
  }

  async function initialProductPage(after: string | null) {
    for (let first = PRODUCT_PAGE_SIZE; ; first = Math.floor(first / 2)) {
      try {
        return connectionPage((await auditQuery(PRODUCT_IMAGE_ALT_PRODUCTS_PAGE, { first, after })).products, after, first);
      } catch (error) {
        if (first <= 12 || !(error instanceof ShopifyRequestNotExecutedError) || !error.message.includes("(MAX_COST_EXCEEDED)")) throw error;
      }
    }
  }

  return {
    async productsPage(after: string | null): Promise<{ rows: unknown[]; next: string | null }> {
      if (after !== null && (typeof after !== "string" || !after || after.length > 2_048)) return malformed();
      const page = await initialProductPage(after);
      const rows: unknown[] = [];
      const productIds = new Set<string>();

      for (const product of page.nodes) {
        const id = string(product.id);
        if (!PRODUCT_ID.test(id) || productIds.has(id)) return malformed();
        productIds.add(id);
        rows.push({ id, title: string(product.title), status: string(product.status), onlineStoreUrl: optionalString(product.onlineStoreUrl) });

        let mediaPage = connectionPage(product.media, null, INITIAL_MEDIA_PAGE_SIZE);
        const mediaIds = new Set<string>();
        const mediaCursors = new Set<string>();
        for (;;) {
          for (const media of mediaPage.nodes) {
            const mediaId = string(media.id);
            const type = string(media.__typename);
            if (!MEDIA_ID.test(mediaId) || !mediaId.startsWith(`gid://shopify/${type}/`) || mediaIds.has(mediaId)) return malformed();
            mediaIds.add(mediaId);
            const row = { id: mediaId, __typename: type, __parentId: id };
            rows.push(type === "MediaImage" ? { ...row, alt: optionalString(media.alt), fileStatus: string(media.fileStatus) } : row);
          }
          const mediaAfter = mediaPage.next;
          if (mediaAfter === null) break;
          if (mediaCursors.has(mediaAfter) || mediaCursors.size >= MAX_MEDIA_PAGES) return malformed();
          mediaCursors.add(mediaAfter);
          const continuedProduct = record((await auditQuery(PRODUCT_IMAGE_ALT_MEDIA_PAGE, { id, after: mediaAfter })).product);
          if (continuedProduct.id !== id) return malformed();
          mediaPage = connectionPage(continuedProduct.media, mediaAfter, MEDIA_PAGE_SIZE);
        }
      }
      return { rows, next: page.next };
    },

    async currentImages(ids: string[]): Promise<(LookupImage | null)[]> {
      const nodes = await lookupNodes(PRODUCT_IMAGE_ALT_CURRENT_IMAGES, ids, MEDIA_IMAGE_ID);
      return nodes.map((node) => {
        if (!node || string(node.__typename) !== "MediaImage") return null;
        return { id: string(node.id), alt: optionalString(node.alt), fileStatus: string(node.fileStatus) };
      });
    },

    async currentProducts(ids: string[]): Promise<(LookupProduct | null)[]> {
      if (ids.length > MAX_PRODUCT_BATCH) throw new Error("Invalid Shopify product-image batch.");
      const nodes = await lookupNodes(PRODUCT_IMAGE_ALT_CURRENT_PRODUCTS, ids, PRODUCT_ID);
      return nodes.map((node) => {
        if (!node || string(node.__typename) !== "Product") return null;
        const mediaNodes = record(node.media).nodes;
        if (!Array.isArray(mediaNodes) || mediaNodes.length > 50) return malformed();
        const mediaIds = mediaNodes.map((entry: unknown) => string(record(entry).id));
        if (mediaIds.some((id) => !MEDIA_ID.test(id)) || new Set(mediaIds).size !== mediaIds.length) return malformed();
        return { id: string(node.id), title: string(node.title), status: string(node.status), onlineStoreUrl: optionalString(node.onlineStoreUrl), mediaIds };
      });
    },

    async writeAlts(changes: { id: string; alt: string }[]): Promise<{ updatedIds: string[]; errors: ShopifyAltUserError[] }> {
      assertIds(changes.map(({ id }) => id), MEDIA_IMAGE_ID);
      if (changes.length === 0) return { updatedIds: [], errors: [] };
      const expected = new Map(changes.map(({ id, alt }) => [id, alt]));
      if (expected.size !== changes.length || changes.some(({ alt }) => typeof alt !== "string" || !alt.trim() || [...alt].length > 125)) {
        throw new Error("Invalid Shopify product-image alt text batch.");
      }
      // Never pass through input objects: these are the only two fields this workflow may change.
      const files = changes.map(({ id, alt }) => ({ id, alt }));
      const data = await query(PRODUCT_IMAGE_ALT_UPDATE, { files });
      const payload = record(data.fileUpdate);
      const errors = userErrors(payload.userErrors);
      if (payload.files === null && errors.length !== 0) return { updatedIds: [], errors };
      if (!Array.isArray(payload.files)) return malformed();
      const updatedIds = new Set<string>();
      for (const result of payload.files) {
        const file = record(result);
        const id = string(file.id);
        if (updatedIds.has(id) || !expected.has(id) || optionalString(file.alt) !== expected.get(id)) return malformed();
        updatedIds.add(id);
      }
      if (updatedIds.size !== expected.size && errors.length === 0) return malformed();
      return { updatedIds: [...updatedIds], errors };
    },
  };
}
