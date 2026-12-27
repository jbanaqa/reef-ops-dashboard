import { createHmac, randomBytes } from "node:crypto";
import { getShopifyShopDomain, shopifyGraphql } from "../shopify";
import { ShopifyRequestNotExecutedError } from "../shopify-request-error";
import {
  hasExplicitMergeSourceNote,
  hasExplicitMergeTargetNote,
  isMergeOrder,
  mergeExplicitSourceOrderIds,
  mergeExplicitSourceOrderNumbers,
  mergeExplicitTargetOrderIds,
  mergeExplicitTargetOrderNumbers,
  MERGE_HISTORY_MAX_LOOKBACK_DAYS,
  mergeSourceOrderNumbers,
  orderHasScheduledDateTag,
  scheduledDateTags,
  type PickOrder,
  type PickPhotos,
  type PickSourceItem,
} from "./model";

const SHOP = "corals-anonymous.myshopify.com";
const ORDER_ID = /^gid:\/\/shopify\/Order\/\d+$/;
const CUSTOMER_ID = /^gid:\/\/shopify\/Customer\/([1-9]\d{0,23})$/;
const PRODUCT_ID = /^gid:\/\/shopify\/Product\/\d+$/;
const VARIANT_ID = /^gid:\/\/shopify\/ProductVariant\/\d+$/;
const ORDER_NAME = /^#\d{4,12}$/;
const ORDER_PAGE = 50;
const MAX_DATE_PAGES = 30;
const MAX_COMBINED_PAGES = 30;
const MAX_LINK_PASSES = 24;
const MAX_ORDERS = 1_500;
const MERGE_SUGGESTION_WINDOW = 5 * 60 * 1_000;
const MAX_SUGGESTIONS_PER_MERGE = 12;
const MAX_SUGGESTION_ORDERS = 80;
const DAY_MS = 86_400_000;
const MAX_HISTORY_CUSTOMERS = 12;
const MAX_HISTORY_PAGES = 12;
const MAX_HISTORY_PAGES_PER_CUSTOMER = 3;
const MAX_HISTORY_DETAIL_ORDERS = 60;
const LINE_BATCH = 8;
const LINE_PAGE = 25;
const SHIP_PAGE = 8;
const MAX_DETAIL_PAGES = 25;
const PHOTO_BATCH = 20;
const MEDIA_PAGE = 8;
const MAX_MEDIA_PAGES = 12;

const ORDER_HEADER = `
  fragment PickListOrderHeader on Order {
    id name createdAt cancelledAt tags
    app { name }
    note
    customAttributes { key value }
  }
`;

export const PICK_ORDER_SEARCH = `
  query PickListOrderSearch($query: String!, $first: Int!, $after: String) {
    orders(first: $first, after: $after, query: $query, sortKey: CREATED_AT) {
      pageInfo { hasNextPage endCursor }
      nodes { ...PickListOrderHeader }
    }
  }
  ${ORDER_HEADER}
`;

export const PICK_ORDER_HEADERS = `
  query PickListOrderHeaders($ids: [ID!]!) {
    nodes(ids: $ids) { ... on Order { ...PickListOrderHeader } }
  }
  ${ORDER_HEADER}
`;

// Customer identity and shipping address are optional merge evidence. Keeping
// these fields out of the main reads prevents access limits from breaking
// the existing date/notes workflow. Never request names, phones or emails.
const MERGE_IDENTITY_FIELDS = `
  fragment PickListMergeIdentity on Order {
    id
    customer { id }
    shippingAddress { address1 address2 city provinceCode zip countryCodeV2 }
  }
`;

export const PICK_MERGE_SEED_IDENTITIES = `
  query PickListMergeSeedIdentities($ids: [ID!]!) {
    nodes(ids: $ids) { ... on Order { ...PickListMergeIdentity } }
  }
  ${MERGE_IDENTITY_FIELDS}
`;

export const PICK_MERGE_CUSTOMER_HISTORY = `
  query PickListMergeCustomerHistory($query: String!, $first: Int!, $after: String) {
    orders(first: $first, after: $after, query: $query, sortKey: CREATED_AT) {
      pageInfo { hasNextPage endCursor }
      nodes { ...PickListOrderHeader ...PickListMergeIdentity }
    }
  }
  ${ORDER_HEADER}
  ${MERGE_IDENTITY_FIELDS}
`;

const ORDER_LINES = `
  fragment PickListOrderLine on LineItem {
    id title variantTitle sku quantity currentQuantity isGiftCard
    product { id title productType }
    variant { id }
  }
`;

export const PICK_ORDER_DETAILS = `
  query PickListOrderDetails($ids: [ID!]!, $lineFirst: Int!, $shippingFirst: Int!) {
    nodes(ids: $ids) {
      ... on Order {
        id
        lineItems(first: $lineFirst) {
          pageInfo { hasNextPage endCursor }
          nodes { ...PickListOrderLine }
        }
        shippingLines(first: $shippingFirst) {
          pageInfo { hasNextPage endCursor }
          nodes { title code }
        }
      }
    }
  }
  ${ORDER_LINES}
`;

export const PICK_MORE_ORDER_LINES = `
  query PickListMoreOrderLines($id: ID!, $first: Int!, $after: String!) {
    order(id: $id) {
      id
      lineItems(first: $first, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { ...PickListOrderLine }
      }
    }
  }
  ${ORDER_LINES}
`;

export const PICK_MORE_SHIPPING_LINES = `
  query PickListMoreShippingLines($id: ID!, $first: Int!, $after: String!) {
    order(id: $id) {
      id
      shippingLines(first: $first, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { title code }
      }
    }
  }
`;

const MEDIA_PHOTO = `
  fragment PickListPhoto on Media {
    __typename
    ... on MediaImage {
      id status
      image { url(transform: { maxWidth: 264, maxHeight: 264 }) }
    }
  }
`;

export const PICK_PHOTOS = `
  query PickListPhotos($ids: [ID!]!, $first: Int!) {
    nodes(ids: $ids) {
      ... on Product {
        id
        featuredMedia { ...PickListPhoto }
        media(first: $first) {
          pageInfo { hasNextPage endCursor }
          nodes { ...PickListPhoto }
        }
      }
      ... on ProductVariant {
        id
        media(first: $first) {
          pageInfo { hasNextPage endCursor }
          nodes { ...PickListPhoto }
        }
      }
    }
  }
  ${MEDIA_PHOTO}
`;

export const PICK_MORE_PHOTOS = `
  query PickListMorePhotos($id: ID!, $first: Int!, $after: String!) {
    node(id: $id) {
      ... on Product { id media(first: $first, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { ...PickListPhoto }
      } }
      ... on ProductVariant { id media(first: $first, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { ...PickListPhoto }
      } }
    }
  }
  ${MEDIA_PHOTO}
`;

export const PICK_ORDER_ACCESS = `
  query PickListOrderAccess { currentAppInstallation { accessScopes { handle } } }
`;

type JsonRecord = Record<string, unknown>;
type Query = (query: string, variables: Record<string, unknown>) => Promise<unknown>;
type Dependencies = { graphql?: Query; shopDomain?: () => string; now?: () => number };
type Photo = NonNullable<PickPhotos["products"][string]>;
type Budget = { left: number; action: string };
type MergeIdentity = { customerId: string | null; shippingAddressKey: string | null };

function malformed(): never {
  throw new Error("Shopify returned an incomplete pick-list response. Try generating it again.");
}

function asRecord(value: unknown): JsonRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) return malformed();
  return value as JsonRecord;
}

function asList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : malformed();
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : malformed();
}

function optionalString(value: unknown): string | null {
  return value === null ? null : asString(value);
}

function readPage(value: unknown, cursor: string | null, limit: number) {
  const connection = asRecord(value);
  const nodes = asList(connection.nodes).map(asRecord);
  const info = asRecord(connection.pageInfo);
  const end = optionalString(info.endCursor);
  if (typeof info.hasNextPage !== "boolean" || nodes.length > limit) return malformed();
  if (info.hasNextPage && (!nodes.length || !end || cursor === end)) return malformed();
  return { nodes, next: info.hasNextPage ? end : null };
}

function batches<T>(values: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(values.length / size) }, (_, index) => values.slice(index * size, (index + 1) * size));
}

function searchValue(value: string) {
  return `"${value.replace(/[\\"]/g, "\\$&")}"`;
}

function isoTimestamp(value: unknown): string {
  const string = asString(value);
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(string)) return malformed();
  const time = Date.parse(string);
  return Number.isFinite(time) ? new Date(time).toISOString() : malformed();
}

function hasCombinedTag(order: PickOrder) {
  return order.tags.some((tag) => tag.trim().toLowerCase() === "combined");
}

function mergeNoteReferences(order: PickOrder) {
  return {
    sourceIds: mergeExplicitSourceOrderIds(order),
    sourceNames: [...new Set([...mergeExplicitSourceOrderNumbers(order), ...mergeSourceOrderNumbers(order)])],
    targetIds: mergeExplicitTargetOrderIds(order),
    targetNames: mergeExplicitTargetOrderNumbers(order),
  };
}

function structuredMergeNoteLines(order: PickOrder) {
  const lines = (order.note ?? "").split(/\r\n?|\n/).flatMap((line) => {
    const marker = /^[ \t]*(TrioM merged (?:from|into)):[ \t]*(.*)$/i.exec(line);
    if (!marker) return [];
    const value = marker[2].trim();
    // TrioM also emits two decimal Shopify IDs separated by a dash. Flow
    // sometimes appends a literal RL. Never strip arbitrary trailing text.
    const pair = /^([1-9]\d{11,19})-([1-9]\d{11,19})(?:[ \t]+RL)?$/.exec(value);
    if (pair && /^TrioM merged from$/i.test(marker[1]) && isMergeOrder(order)) {
      order.trioMPair = true;
      return [`TrioM merged from: ${pair[1]}, ${pair[2]}`];
    }
    // Preserve the marker on malformed input so the model won't fall back
    // to guessing; remove anything other than order references/separators.
    const separators = value.replace(/gid:\/\/shopify\/Order\/\d+/gi, "0");
    const valid = value.length <= 2_000 && /^[#0-9,;_|[\]()" \t]*$/.test(separators);
    return [valid ? `${marker[1]}: ${value}`.trimEnd() : `${marker[1]}:`];
  });
  return lines.length <= 40 ? lines : ["TrioM merged from:", "TrioM merged into:"];
}

function normalizedAddressPart(value: unknown) {
  return typeof value === "string" ? value.normalize("NFKC").trim().replace(/\s+/g, " ").toUpperCase() : "";
}

function mergeIdentity(row: JsonRecord, salt: Buffer): MergeIdentity {
  const customer = row.customer && typeof row.customer === "object" && !Array.isArray(row.customer)
    ? (row.customer as JsonRecord).id : null;
  const customerId = typeof customer === "string" && CUSTOMER_ID.test(customer) ? customer : null;
  const rawAddress = row.shippingAddress;
  if (!customerId || !rawAddress || typeof rawAddress !== "object" || Array.isArray(rawAddress)) {
    return { customerId, shippingAddressKey: null };
  }
  const address = rawAddress as JsonRecord;
  const street = normalizedAddressPart(address.address1);
  const unit = normalizedAddressPart(address.address2);
  const city = normalizedAddressPart(address.city);
  const region = normalizedAddressPart(address.provinceCode);
  const zip = normalizedAddressPart(address.zip).replace(/[ -]/g, "");
  const country = normalizedAddressPart(address.countryCodeV2);
  if (!street || !city || !zip || !/^[A-Z]{2}$/.test(country) ||
    ((country === "US" || country === "CA") && !region)) {
    return { customerId, shippingAddressKey: null };
  }
  // Request-local comparison only; never store or return an address or this hash
  // in the staff report. Preserve street/unit punctuation to avoid false matches.
  const shippingAddressKey = createHmac("sha256", salt)
    .update(JSON.stringify([street, unit, city, region, zip, country])).digest("hex");
  return { customerId, shippingAddressKey };
}

function mergeHeaderSignature(order: PickOrder) {
  return JSON.stringify([order.name, order.createdAt, order.cancelledAt, order.appName,
    [...order.tags].sort(), order.note,
    order.attributes.map(({ key, value }) => JSON.stringify([key, value])).sort()]);
}

function orderHeader(row: JsonRecord): PickOrder {
  const id = asString(row.id);
  if (!ORDER_ID.test(id)) return malformed();
  const order: PickOrder = {
    id,
    name: asString(row.name),
    createdAt: isoTimestamp(row.createdAt),
    cancelledAt: optionalString(row.cancelledAt),
    appName: row.app === null ? null : asString(asRecord(row.app).name),
    tags: asList(row.tags).map(asString),
    note: optionalString(row.note),
    attributes: asList(row.customAttributes).flatMap((raw) => {
      const item = asRecord(raw);
      const key = asString(item.key);
      const label = key.trim().toLowerCase().replace(/[\s_-]+/g, "");
      if (!/^(?:delivery|shipping|ship|pickup|localpickup)(?:date|method)$|^deliveryoption$/.test(label)) return [];
      const value = optionalString(item.value)?.trim().replace(/\s+/g, " ") ?? null;
      // Do not retain notes, addresses, or other arbitrary custom-attribute values.
      if (value === null) return [];
      if (label.endsWith("date")) {
        const ymd = /^(\d{4}-\d\d-\d\d)(?:T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?)?$/.exec(value);
        if (ymd) return [{ key, value: ymd[1] }];
        if (!/^(?:\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4}|[A-Za-z]{3,9} \d{1,2}(?:,? \d{4})?)$/.test(value)) return [];
      } else if (!/^(?:(?:local |in[ -]?store )?pick[ _-]?up|shipping|ship|delivery|local delivery)$/i.test(value)) return [];
      return [{ key, value }];
    }),
    deliveryMethods: [],
    items: [],
  };
  // Preserve only merge-note markers/references. Raw notes can contain PII.
  order.note = [
    ...structuredMergeNoteLines(order),
    ...mergeSourceOrderNumbers(order).map((name) => `${name}:`),
  ].join("\n") || null;
  return order;
}

function orderLine(row: JsonRecord): PickSourceItem {
  const product = row.product === null ? null : asRecord(row.product);
  const variant = row.variant === null ? null : asRecord(row.variant);
  const currentQuantity = row.currentQuantity;
  if (typeof currentQuantity !== "number" || !Number.isSafeInteger(currentQuantity) || currentQuantity < 0 || typeof row.isGiftCard !== "boolean") return malformed();
  return {
    id: asString(row.id),
    title: product ? asString(product.title) : asString(row.title),
    variantTitle: optionalString(row.variantTitle),
    sku: optionalString(row.sku),
    originalQuantity: typeof row.quantity === "number" && Number.isSafeInteger(row.quantity) ? row.quantity : undefined,
    currentQuantity,
    productId: product ? asString(product.id) : null,
    variantId: variant ? asString(variant.id) : null,
    productType: product ? asString(product.productType).trim() || null : null,
    isGiftCard: row.isGiftCard,
  };
}

function shippingMethod(row: JsonRecord): string | null {
  const label = `${asString(row.title)} ${optionalString(row.code) || ""}`.replace(/[_-]/g, " ");
  if (/\bpick\s*up\b/i.test(label)) return "pickup";
  if (/\b(?:ups|fed\s*ex|usps|dhl|shipping|ship|overnight)\b/i.test(label)) return "shipping";
  return null;
}

function usablePhoto(row: JsonRecord): Photo | null {
  if (row.__typename !== "MediaImage" || row.status !== "READY" || !row.image) return null;
  const { url } = asRecord(row.image);
  if (typeof url !== "string") return null;
  try {
    const parsed = new URL(url);
    // Only public Shopify image URLs, never a signed original-source URL or merchant redirect.
    if (parsed.protocol !== "https:" || parsed.hostname !== "cdn.shopify.com" || parsed.port || parsed.username || parsed.password || parsed.hash) return null;
    return { id: asString(row.id), url: parsed.href };
  } catch {
    return null;
  }
}

export function createPickListShopify(dependencies: Dependencies = {}) {
  const graphql = dependencies.graphql ?? shopifyGraphql;
  const shopDomain = dependencies.shopDomain ?? getShopifyShopDomain;
  const now = dependencies.now ?? Date.now;

  async function query(document: string, vars: Record<string, unknown>) {
    if (typeof window !== "undefined") throw new Error("The Shopify pick-list connection is server-only.");
    if (shopDomain().trim().toLowerCase() !== SHOP) throw new Error("The pick list is configured for Corals Anonymous only.");
    for (let attempt = 0; ; attempt++) {
      try {
        return asRecord(asRecord(await graphql(document, vars)).data);
      } catch (error) {
        if (attempt >= 2 || !(error instanceof ShopifyRequestNotExecutedError) || !error.message.includes("(THROTTLED)")) throw error;
        await new Promise((resolve) => setTimeout(resolve, (attempt + 1) * 650));
      }
    }
  }

  async function byId(document: string, ids: string[], variables: Record<string, unknown> = {}) {
    const nodes = asList((await query(document, { ids, ...variables })).nodes);
    if (nodes.length !== ids.length) return malformed();
    return nodes.map((value, index) => {
      if (value === null) return null;
      const node = asRecord(value);
      if (node.id !== ids[index]) return malformed();
      return node;
    });
  }

  async function searchOrders(search: string, budget: Budget) {
    const orders: PickOrder[] = [];
    const visitedCursors = new Set<string>();
    let after: string | null = null;
    do {
      if (budget.left-- < 1) throw new Error(`Shopify returned too many pages while ${budget.action}. No partial pick list was generated.`);
      const page = readPage((await query(PICK_ORDER_SEARCH, { query: search, first: ORDER_PAGE, after })).orders, after, ORDER_PAGE);
      orders.push(...page.nodes.map(orderHeader));
      after = page.next;
      if (after !== null && visitedCursors.has(after)) return malformed();
      if (after !== null) visitedCursors.add(after);
    } while (after !== null);
    return orders;
  }

  async function lookupPickListOrderIds(orderNames: string[]): Promise<{ id: string; name: string }[]> {
    if (!orderNames.length || orderNames.length > 21 || !orderNames.every((name) => ORDER_NAME.test(name))) {
      throw new Error("Enter valid Shopify order numbers.");
    }
    const matches = new Map<string, string>();
    const expected = new Set(orderNames);
    const orders = await searchOrders([...expected].map((name) => `name:${searchValue(name)}`).join(" OR "), {
      left: 5, action: "looking up order numbers for review",
    });
    for (const order of orders) {
      if (!expected.has(order.name)) continue;
      const earlier = matches.get(order.name);
      if (earlier && earlier !== order.id) throw new Error("Shopify returned more than one order with the same order number.");
      matches.set(order.name, order.id);
    }
    return [...matches].map(([name, id]) => ({ id, name }));
  }

  async function readAllDetails(order: PickOrder, first: JsonRecord) {
    const read = async (field: "lineItems" | "shippingLines", firstSize: number, nextQuery: string) => {
      let page = readPage(first[field], null, firstSize);
      const nodes = [...page.nodes];
      const visitedCursors = new Set<string>();
      for (let pages = 1; page.next !== null; pages++) {
        if (pages >= MAX_DETAIL_PAGES) throw new Error("Shopify returned too many order-item pages. No partial pick list was generated.");
        const after = page.next;
        if (visitedCursors.has(after)) return malformed();
        visitedCursors.add(after);
        const current = asRecord((await query(nextQuery, { id: order.id, first: firstSize, after })).order);
        if (current.id !== order.id) return malformed();
        page = readPage(current[field], after, firstSize);
        nodes.push(...page.nodes);
      }
      return nodes;
    };

    const lines = await read("lineItems", LINE_PAGE, PICK_MORE_ORDER_LINES);
    const shipping = await read("shippingLines", SHIP_PAGE, PICK_MORE_SHIPPING_LINES);
    const items = lines.map(orderLine);
    if (new Set(items.map((item) => item.id)).size !== items.length) return malformed();
    return {
      ...order, items,
      deliveryMethods: [...new Set(shipping.map(shippingMethod).filter((value): value is string => Boolean(value)))],
    };
  }

  async function orderDetails(orders: PickOrder[]) {
    const result: PickOrder[] = [];
    for (const batch of batches(orders, LINE_BATCH)) {
      const details = await byId(PICK_ORDER_DETAILS, batch.map((order) => order.id), { lineFirst: LINE_PAGE, shippingFirst: SHIP_PAGE });
      for (const [index, order] of batch.entries()) {
        const detail = details[index];
        if (!detail) return malformed();
        result.push(await readAllDetails(order, detail));
      }
    }
    return result;
  }

  async function readMergeHistory(
    result: Map<string, PickOrder>, relevant: ReadonlyMap<string, PickOrder>, canReadAllOrders: boolean,
  ) {
    const byName = new Map([...relevant.values()].map((order) => [order.name, order]));
    const verifiedSources = new Set<string>();
    const verifiedFinals = new Set<string>();
    for (const final of relevant.values()) {
      if (!isMergeOrder(final) || final.cancelledAt) continue;
      const { sourceIds, sourceNames } = mergeNoteReferences(final);
      const references = [...sourceIds.map((id) => relevant.get(id)), ...sourceNames.map((name) => byName.get(name))];
      if (references.some((order) => !order || order.id === final.id || order.createdAt > final.createdAt)) continue;
      const linked = new Set(references.flatMap((order) => order ? [order.id] : []));
      if (linked.size < 2) continue;
      verifiedFinals.add(final.id);
      for (const id of linked) verifiedSources.add(id);
    }
    const seeds = [...relevant.values()].filter((order) =>
      !order.cancelledAt && (isMergeOrder(order)
        ? !verifiedFinals.has(order.id) && !hasExplicitMergeSourceNote(order)
        : hasCombinedTag(order) && !verifiedSources.has(order.id) && !hasExplicitMergeTargetNote(order)),
    ).slice(0, MAX_HISTORY_DETAIL_ORDERS);
    if (!seeds.length) return;

    const salt = randomBytes(32);
    const anchors = new Map<string, { order: PickOrder; addressKey: string }[]>();
    try {
      for (const batch of batches(seeds, 30)) {
        const nodes = await byId(PICK_MERGE_SEED_IDENTITIES, batch.map(({ id }) => id));
        for (const [index, row] of nodes.entries()) {
          if (!row) continue;
          const { customerId, shippingAddressKey } = mergeIdentity(row, salt);
          if (!customerId || !shippingAddressKey) continue;
          if (!anchors.has(customerId)) {
            if (anchors.size === MAX_HISTORY_CUSTOMERS) continue;
            anchors.set(customerId, []);
          }
          anchors.get(customerId)!.push({ order: batch[index], addressKey: shippingAddressKey });
        }
      }
    } catch {
      // An older Shop app may not be allowed to read protected customer fields.
      console.warn("[pick-list] Customer identity could not be verified for merge fallback.");
      return;
    }

    const windowMs = MERGE_HISTORY_MAX_LOOKBACK_DAYS * DAY_MS;
    const asOf = now();
    let pagesLeft = MAX_HISTORY_PAGES;
    let detailsLeft = MAX_HISTORY_DETAIL_ORDERS;
    for (const [customerId, members] of anchors) {
      if (!pagesLeft || !detailsLeft) break;
      const id = CUSTOMER_ID.exec(customerId)?.[1];
      if (!id) continue;
      const memberTimes = members.map(({ order }) => Date.parse(order.createdAt));
      const earliest = Math.min(...memberTimes) - windowMs;
      const latest = Math.min(asOf + 1, Math.max(...memberTimes) + windowMs + 1);
      // An access-truncated window isn't proof of a unique merge.
      if ((!canReadAllOrders && earliest < asOf - 60 * DAY_MS) || latest <= Math.max(...memberTimes)) continue;
      const start = new Date(earliest).toISOString();
      const end = new Date(latest).toISOString();
      const search = `customer_id:${id} created_at:>=${searchValue(start)} created_at:<${searchValue(end)}`;
      const history = new Map<string, PickOrder>();
      const visited = new Set<string>();
      let after: string | null = null;
      let complete = false;
      try {
        for (let pageNum = 0; pageNum < MAX_HISTORY_PAGES_PER_CUSTOMER && pagesLeft > 0; pageNum++) {
          pagesLeft--;
          const page = readPage((await query(PICK_MERGE_CUSTOMER_HISTORY, { query: search, first: ORDER_PAGE, after })).orders, after, ORDER_PAGE);
          for (const row of page.nodes) {
            const order = orderHeader(row);
            const identity = mergeIdentity(row, salt);
            // Don't trust a partial, duplicated, out-of-range or loosely filtered search.
            if (identity.customerId !== customerId || order.createdAt < start || order.createdAt >= end || history.has(order.id)) return malformed();
            history.set(order.id, { ...order, ...identity });
          }
          after = page.next;
          if (after === null) { complete = true; break; }
          if (visited.has(after)) break;
          visited.add(after);
        }
        if (!complete || members.some(({ order, addressKey }) => {
          const found = history.get(order.id);
          return !found || mergeHeaderSignature(found) !== mergeHeaderSignature(order) || found.shippingAddressKey !== addressKey;
        })) continue;

        const candidates = [...history.values()].filter((order) =>
          result.has(order.id) || isMergeOrder(order) || hasCombinedTag(order) || hasExplicitMergeTargetNote(order),
        );
        if (candidates.some((order) => {
          const before = result.get(order.id);
          // Do not auto-adjudicate a history with competing orders whose shipping
          // destination is unavailable, or one that changed while being loaded.
          return ((!order.shippingAddressKey && (hasCombinedTag(order) || isMergeOrder(order))) ||
            (before && mergeHeaderSignature(before) !== mergeHeaderSignature(order)));
        })) continue;
        const missing = candidates.filter((order) => !result.has(order.id));
        if (missing.length > detailsLeft || result.size + missing.length > MAX_ORDERS) continue;
        detailsLeft -= missing.length;
        const loaded = new Map((await orderDetails(missing)).map((order) => [order.id, order]));
        // Commit the whole history only once all pages/details were verified.
        for (const order of candidates) {
          const before = result.get(order.id);
          const detail = before ?? loaded.get(order.id);
          if (!detail) continue;
          result.set(order.id, {
            ...detail,
            customerId: order.customerId,
            shippingAddressKey: order.shippingAddressKey,
            mergeHistoryComplete: Date.parse(order.createdAt) - windowMs >= earliest,
            mergeHistoryOnly: !relevant.has(order.id),
          });
        }
      } catch {
        console.warn("[pick-list] Customer merge history could not be read completely.");
        // The date/exact-reference report is still valid and remains reviewable.
      }
    }
  }

  async function fetchPickListOrders(date: string, extraOrderIds: string[] = []): Promise<PickOrder[]> {
    const tags = scheduledDateTags(date);
    if (!tags.length) throw new Error("Choose a valid delivery date.");
    if (extraOrderIds.length > MAX_ORDERS || !extraOrderIds.every((id) => ORDER_ID.test(id))) throw new Error("A saved pick-list order reference is invalid.");
    let canReadAllOrders = false;
    if (Date.parse(`${date}T23:59:59Z`) < now() - 60 * DAY_MS) {
      const installation = asRecord((await query(PICK_ORDER_ACCESS, {})).currentAppInstallation);
      const scopes = asList(installation.accessScopes).map((scope) => asString(asRecord(scope).handle));
      if (!scopes.includes("read_all_orders")) throw new Error("Shopify limits this connection to orders from the last 60 days. This delivery date needs access to older orders.");
      canReadAllOrders = true;
    }
    const dateOrders = await searchOrders(tags.map((tag) => `tag:${searchValue(tag)}`).join(" OR "), {
      left: MAX_DATE_PAGES, action: "reading the selected delivery date",
    });
    const relevant = new Map<string, PickOrder>();
    const names = new Map<string, string>();

    function add(order: PickOrder) {
      if (relevant.has(order.id)) return false;
      if (relevant.size >= MAX_ORDERS) throw new Error("Too many related Shopify orders. No partial pick list was generated.");
      const previous = names.get(order.name);
      if (previous && previous !== order.id) throw new Error("Shopify returned more than one order with the same order number. No partial pick list was generated.");
      relevant.set(order.id, order);
      names.set(order.name, order.id);
      return true;
    }

    dateOrders.filter((order) => orderHasScheduledDateTag(order, date)).forEach(add);
    for (const ids of batches([...new Set(extraOrderIds)].filter((id) => !relevant.has(id)), 30)) {
      const saved = await byId(PICK_ORDER_HEADERS, ids);
      if (saved.some((row) => row === null)) throw new Error("A Shopify order in a saved pick-list decision is no longer accessible. Review the decision and try again.");
      saved.forEach((row) => { if (row) add(orderHeader(row)); });
    }
    if (!relevant.size) return [];

    const candidateMerges = new Map<string, PickOrder>();
    const candidateOriginals = new Map<string, PickOrder>();
    const lookedUpNames = new Set<string>();
    const lookedUpIds = new Set<string>();
    const combinedBudget = { left: MAX_COMBINED_PAGES, action: "checking for merged orders" };
    const ancestryBudget = { left: MAX_COMBINED_PAGES, action: "reading source orders for merged shipments" };
    let scannedFrom: string | null = null;
    let complete = false;

    for (let pass = 0; pass < MAX_LINK_PASSES; pass++) {
      let changed = false;
      const references = [...relevant.values()].map(mergeNoteReferences);
      const linkedIds = [...new Set(references.flatMap(({ sourceIds, targetIds }) => [...sourceIds, ...targetIds]))]
        .filter((id) => ORDER_ID.test(id) && !relevant.has(id) && !lookedUpIds.has(id));
      for (const batch of batches(linkedIds, 30)) {
        if (ancestryBudget.left-- < 1) throw new Error("Shopify returned too many linked merge orders. No partial pick list was generated.");
        batch.forEach((id) => lookedUpIds.add(id));
        for (const node of await byId(PICK_ORDER_HEADERS, batch)) {
          if (node) changed = add(orderHeader(node)) || changed;
        }
      }
      const linkedNames = [...new Set(references.flatMap(({ sourceNames, targetNames }) => [...sourceNames, ...targetNames]))].filter((name) =>
        ORDER_NAME.test(name) && !names.has(name) && !lookedUpNames.has(name));
      for (const batch of batches(linkedNames, 20)) {
        const expected = new Set(batch);
        batch.forEach((name) => lookedUpNames.add(name));
        const sources = await searchOrders(batch.map((name) => `name:${searchValue(name)}`).join(" OR "), ancestryBudget);
        // Shopify search can return similar order numbers. Only actual exact names are links.
        for (const source of sources) if (expected.has(source.name)) changed = add(source) || changed;
      }

      const earliestOrder = [...relevant.values()].map((order) => order.createdAt).sort()[0];
      const earliest = new Date(Date.parse(earliestOrder) - MERGE_SUGGESTION_WINDOW).toISOString();
      if (scannedFrom === null || earliest < scannedFrom) {
        const range = `tag:${searchValue("COMBINED")} created_at:>=${searchValue(earliest)}` +
          (scannedFrom === null ? "" : ` created_at:<${searchValue(scannedFrom)}`);
        const combined = await searchOrders(range, combinedBudget);
        for (const order of combined) {
          if (order.createdAt < earliest || (scannedFrom !== null && order.createdAt >= scannedFrom)) continue;
          if (!hasCombinedTag(order)) continue;
          const { sourceIds, sourceNames } = mergeNoteReferences(order);
          if (sourceNames.length || sourceIds.length) candidateMerges.set(order.id, order);
          else if (!order.cancelledAt && !isMergeOrder(order)) candidateOriginals.set(order.id, order);
        }
        scannedFrom = earliest;
      }

      for (const merge of candidateMerges.values()) {
        const { sourceIds, sourceNames } = mergeNoteReferences(merge);
        if (sourceIds.some((source) => relevant.has(source)) || sourceNames.some((source) => names.has(source))) changed = add(merge) || changed;
      }
      if (!changed) { complete = true; break; }
    }
    if (!complete) throw new Error("Shopify returned too many linked merge orders. No partial pick list was generated.");

    // Near a known merge, an untagged COMBINED original may fill in a missing Shopify note.
    // These rows do not establish a merge link and do not bypass the model's date filter.
    const suggestions = new Map<string, PickOrder>();
    const optionalOriginals = [...candidateOriginals.values()].filter((order) => !relevant.has(order.id));
    for (const merge of relevant.values()) {
      if (!isMergeOrder(merge) || merge.cancelledAt) continue;
      const prior = optionalOriginals.filter((original) => {
        const elapsed = Date.parse(merge.createdAt) - Date.parse(original.createdAt);
        return elapsed >= 0 && elapsed <= MERGE_SUGGESTION_WINDOW;
      }).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, MAX_SUGGESTIONS_PER_MERGE);
      for (const candidate of prior) {
        if (suggestions.size >= MAX_SUGGESTION_ORDERS || relevant.size + suggestions.size >= MAX_ORDERS) break;
        suggestions.set(candidate.id, candidate);
      }
    }

    const result = new Map((await orderDetails([...relevant.values(), ...suggestions.values()])).map((order) => [order.id, order]));
    await readMergeHistory(result, relevant, canReadAllOrders);
    return [...result.values()];
  }

  async function fetchPickListPhotos({ productIds, variantIds }: { productIds: string[]; variantIds: string[] }): Promise<PickPhotos> {
    const products = [...new Set(productIds)];
    const variants = [...new Set(variantIds)];
    if (!products.every((id) => PRODUCT_ID.test(id)) || !variants.every((id) => VARIANT_ID.test(id))) throw new Error("An invalid Shopify product or variant was returned for the pick list.");
    const photos: PickPhotos = { products: {}, variants: {} };
    for (const batch of batches([...products, ...variants], PHOTO_BATCH)) {
      const nodes = await byId(PICK_PHOTOS, batch, { first: MEDIA_PAGE });
      for (const [index, id] of batch.entries()) {
        const configured = PRODUCT_ID.test(id) ? photos.products : photos.variants;
        const row = nodes[index];
        const featured = row?.featuredMedia ? usablePhoto(asRecord(row.featuredMedia)) : null;
        configured[id] = featured;
        if (!row || featured) continue;
        let page = readPage(row.media, null, MEDIA_PAGE);
        const visitedCursors = new Set<string>();
        for (let count = 1; ; count++) {
          const firstPhoto = page.nodes.map(usablePhoto).find((photo) => photo !== null);
          if (firstPhoto) { configured[id] = firstPhoto; break; }
          if (page.next === null) break;
          if (count >= MAX_MEDIA_PAGES) throw new Error("Shopify returned too many product-media pages to verify the pick-list photos.");
          const after = page.next;
          if (visitedCursors.has(after)) return malformed();
          visitedCursors.add(after);
          const next = asRecord((await query(PICK_MORE_PHOTOS, { id, first: MEDIA_PAGE, after })).node);
          if (next.id !== id) return malformed();
          page = readPage(next.media, after, MEDIA_PAGE);
        }
      }
    }
    return photos;
  }

  return { fetchPickListOrders, fetchPickListPhotos, lookupPickListOrderIds };
}

export const { fetchPickListOrders, fetchPickListPhotos, lookupPickListOrderIds } = createPickListShopify();
