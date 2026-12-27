import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPickList } from "../lib/pick-list/model";
import {
  createPickListShopify,
  PICK_MERGE_CUSTOMER_HISTORY,
  PICK_MERGE_SEED_IDENTITIES,
  PICK_MORE_ORDER_LINES,
  PICK_MORE_PHOTOS,
  PICK_ORDER_ACCESS,
  PICK_ORDER_DETAILS,
  PICK_ORDER_HEADERS,
  PICK_ORDER_SEARCH,
  PICK_PHOTOS,
} from "../lib/pick-list/shopify";

const date = "2026-12-01";
const shopDomain = () => "corals-anonymous.myshopify.com";
const now = () => Date.parse("2026-11-30T00:00:00Z");
const orderId = (n: number) => `gid://shopify/Order/${n}`;
const productId = "gid://shopify/Product/8000";
const variantId = "gid://shopify/ProductVariant/9000";

const page = (nodes: unknown[], cursor: string | null = null) => ({
  nodes,
  pageInfo: { hasNextPage: cursor !== null, endCursor: cursor },
});

function order(n: number, overrides: Record<string, unknown> = {}) {
  return {
    id: orderId(n), name: `#${n}`, createdAt: "2026-11-28T03:00:00Z", cancelledAt: null,
    tags: ["December 1 2026"], app: { name: "Online Store" }, note: null,
    customAttributes: [], ...overrides,
  };
}

function line(n: number) {
  return {
    id: `gid://shopify/LineItem/${n}`, title: "Catalog label when purchased", variantTitle: "1 Fish", sku: "F-1",
    currentQuantity: 2, isGiftCard: false,
    product: { id: productId, title: "Fish", productType: "FISH" }, variant: { id: variantId },
  };
}

test("date tags, off-date successors, exact ancestry, and nested line pages are all used", async () => {
  const original = order(41001, { tags: ["December 1 2026", "COMBINED"] });
  const pickup = order(41002);
  const fuzzy = order(41003, { tags: ["December 1 2026 reminder"] });
  const ancestor = order(41004, { tags: ["December 2 2026", "COMBINED"], createdAt: "2026-11-26T04:00:00Z" });
  const merged = order(41005, {
    tags: ["December 2 2026", "COMBINED"], createdAt: "2026-11-29T04:00:00Z",
    app: { name: "TrioM: Order Merger" },
    note: "#41001: example text to drop\n#41004: text to drop\nOrdinary reference to #41003",
    customAttributes: [
      { key: "Delivery Date", value: "Dec  2, 2026" },
      { key: "Staff note", value: "should never leave the adapter" },
      { key: "Delivery Method", value: "arbitrary customer text to discard" },
    ],
  });
  const successor = order(41006, {
    tags: ["December 2 2026", "COMBINED"], createdAt: "2026-11-30T02:00:00Z",
    app: { name: "TrioM: Order Merger" }, note: "#41005: nested merge",
  });
  const unlinked = order(41007, {
    tags: ["December 1 2026", "COMBINED"], createdAt: "2026-11-29T06:00:00Z",
    app: { name: "TrioM: Order Merger" }, note: "#41999: unrelated merge",
  });
  let dateReads = 0;
  let combinedReads = 0;
  let lineReads = 0;
  const gateway = createPickListShopify({ shopDomain, now, graphql: async (document, variables) => {
    if (document === PICK_ORDER_SEARCH) {
      assert.match(document, /sortKey:\s*CREATED_AT\b/);
      assert.equal("sort" in variables, false);
      const search = String(variables.query);
      if (search.startsWith('tag:"COMBINED"')) {
        combinedReads++;
        if (search.includes("created_at:<")) return { data: { orders: page([ancestor]) } };
        return { data: { orders: page([successor, merged, unlinked]) } };
      }
      if (search.startsWith('name:')) {
        assert.equal(search, 'name:"#41004"');
        return { data: { orders: page([ancestor, fuzzy]) } };
      }
      assert.match(search, /tag:"December 1 2026"/);
      dateReads++;
      return { data: { orders: variables.after === null ? page([original, fuzzy], "date-next") : page([pickup]) } };
    }
    if (document === PICK_ORDER_DETAILS) {
      return { data: { nodes: (variables.ids as string[]).map((id) => ({
        id,
        lineItems: id === original.id ? page([line(1)], "line-next") : page([line(3)]),
        shippingLines: id === pickup.id ? page([{ title: "Local pickup", code: null }]) : page([{ title: "UPS Next Day Air", code: null }]),
      })) } };
    }
    if (document === PICK_MERGE_SEED_IDENTITIES) {
      // A note naming just one immediate source still needs merge evidence.
      assert.deepEqual(variables.ids, [successor.id]);
      return { data: { nodes: [null] } };
    }
    assert.equal(document, PICK_MORE_ORDER_LINES);
    assert.equal(variables.id, original.id);
    assert.equal(variables.after, "line-next");
    lineReads++;
    return { data: { order: { id: original.id, lineItems: page([line(2)]) } } };
  } });
  const result = await gateway.fetchPickListOrders(date);
  assert.deepEqual(result.map((o) => o.name).sort(), ["#41001", "#41002", "#41004", "#41005", "#41006"]);
  assert.deepEqual([dateReads, combinedReads, lineReads], [2, 2, 1]);
  assert.equal(result.find((o) => o.id === original.id)?.items.length, 2);
  assert.deepEqual(result.find((o) => o.id === pickup.id)?.deliveryMethods, ["pickup"]);
  const merger = result.find((o) => o.id === merged.id);
  assert.equal(merger?.note, "#41001:\n#41004:");
  assert.deepEqual(merger?.attributes, [{ key: "Delivery Date", value: "Dec 2, 2026" }]);
  assert.equal(merger?.items[0].title, "Fish");
});

test("saved order IDs are fetched without relying on their date tags", async () => {
  const saved = order(41001, { tags: ["December 2 2026"] });
  const gateway = createPickListShopify({ shopDomain, now, graphql: async (document, variables) => {
    if (document === PICK_ORDER_SEARCH) return { data: { orders: page([]) } };
    assert.deepEqual(variables.ids, [saved.id]);
    if (document === PICK_ORDER_HEADERS) return { data: { nodes: [saved] } };
    assert.equal(document, PICK_ORDER_DETAILS);
    return { data: { nodes: [{ id: saved.id, lineItems: page([line(1)]), shippingLines: page([]) }] } };
  } });
  assert.deepEqual((await gateway.fetchPickListOrders(date, [saved.id])).map((o) => o.id), [saved.id]);
});

test("an untagged recent COMBINED original is checked, and manual lookup uses exact names", async () => {
  const merged = order(41383, {
    app: { name: "TrioM: Order Merger" }, createdAt: "2026-11-30T19:47:26Z",
    tags: ["December 1 2026", "COMBINED"], note: null,
  });
  const original = order(41382, { tags: ["COMBINED"], createdAt: "2026-11-30T19:47:10Z" });
  const unrelated = order(41380, { tags: ["COMBINED"], createdAt: "2026-11-30T19:40:00Z" });
  const gateway = createPickListShopify({ shopDomain, now, graphql: async (document, variables) => {
    if (document === PICK_MERGE_SEED_IDENTITIES) return { data: { nodes: [null] } };
    if (document === PICK_ORDER_SEARCH) {
      const search = String(variables.query);
      if (search.startsWith('name:')) {
        assert.equal(search, 'name:"#41382"');
        return { data: { orders: page([original, unrelated]) } };
      }
      if (search.startsWith('tag:"COMBINED"')) {
        assert.match(search, /created_at:>="2026-11-30T19:42:26\.000Z"/);
        return { data: { orders: page([unrelated, original, merged]) } };
      }
      return { data: { orders: page([merged]) } };
    }
    assert.equal(document, PICK_ORDER_DETAILS);
    return { data: { nodes: (variables.ids as string[]).map((id) => ({
      id, lineItems: page([line(1)]), shippingLines: page([]),
    })) } };
  } });
  assert.deepEqual(await gateway.lookupPickListOrderIds(["#41382"]), [{ id: original.id, name: original.name }]);
  await assert.rejects(gateway.lookupPickListOrderIds(['#41382" OR tag:"COMBINED']), /valid Shopify order numbers/);
  const loaded = await gateway.fetchPickListOrders(date);
  assert.deepEqual(loaded.map(({ name, tags }) => [name, tags]), [[merged.name, merged.tags], [original.name, original.tags]]);
});

test("structured merge notes pull the final and originals by ID despite different date tags", async () => {
  const source = order(41323, {
    createdAt: "2026-11-28T20:55:23Z", tags: ["December 8 2026", "COMBINED"],
    note: "TrioM merged into: 41324\nPlease don't copy this note to the review",
  });
  const earlier = order(41156, {
    createdAt: "2026-11-23T03:36:00Z", tags: ["December 4 2026", "COMBINED"],
    note: "TrioM merged into: gid://shopify/Order/41324",
  });
  const final = order(41324, {
    createdAt: "2026-11-28T20:55:40Z", tags: ["December 4 2026"],
    app: { name: "TrioM: Order Merger" },
    note: "TrioM merged from: [gid://shopify/Order/41323, 41156]\nA staff name is not merge evidence",
  });
  const headerReads: unknown[] = [];
  const gateway = createPickListShopify({ shopDomain, now, graphql: async (document, variables) => {
    if (document === PICK_ORDER_SEARCH) {
      return { data: { orders: page(String(variables.query).startsWith('tag:"COMBINED"') ? [] : [source]) } };
    }
    if (document === PICK_ORDER_HEADERS) {
      headerReads.push(variables.ids);
      return { data: { nodes: (variables.ids as string[]).map((id) => [final, earlier].find((o) => o.id === id) ?? null) } };
    }
    assert.equal(document, PICK_ORDER_DETAILS);
    return { data: { nodes: (variables.ids as string[]).map((id, i) => ({ id, lineItems: page([line(i + 1)]), shippingLines: page([]) })) } };
  } });
  const loaded = await gateway.fetchPickListOrders("2026-12-08");
  assert.deepEqual(loaded.map(({ name }) => name), [source.name, final.name, earlier.name]);
  assert.deepEqual(headerReads, [[final.id], [earlier.id]]);
  assert.match(loaded[0].note ?? "", /TrioM merged into: 41324/);
  assert.match(loaded[1].note ?? "", /TrioM merged from:/);
  assert.doesNotMatch(JSON.stringify(loaded), /copy this|staff name/);
  const report = buildPickList({ date: "2026-12-08", orders: loaded });
  assert.deepEqual(report.conflicts.map(({ orderNumber, dates, reason }) => [orderNumber, dates, reason]), [
    [final.name, ["2026-12-04", "2026-12-08"], null],
  ]);
});

test("dash-separated TrioM pairs accept only exact references and retain original quantities for review", async () => {
  const a = 10000000000001, b = a + 1, c = a + 2;
  const tags = ["COMBINED"];
  const from = [order(a, { tags, note: `TrioM merged into: ${c}` }), order(b, { tags, note: `TrioM merged into: ${c}` })];
  const load = async (tail: string) => {
    const final = order(c, { app: { name: "TrioM: Order Merger" }, createdAt: "2026-11-29T03:00:00Z",
      note: `A private note\nTrioM merged from: ${a}-${b}${tail}` });
    return createPickListShopify({ shopDomain, now, graphql: async (document, variables) => {
      if (document === PICK_ORDER_SEARCH) {
        return { data: { orders: page(String(variables.query).startsWith('tag:"COMBINED"') ? [] : [final]) } };
      }
      const ids = variables.ids as string[];
      if (document === PICK_ORDER_HEADERS) return { data: { nodes: ids.map(id => from.find(o => o.id === id)) } };
      assert.equal(document, PICK_ORDER_DETAILS);
      return { data: { nodes: ids.map((id, i) => ({
        id, lineItems: page([{ ...line(i + 1), currentQuantity: id === final.id ? 4 : 2, quantity: id === final.id ? 4 : 2 }]),
        shippingLines: page([]),
      })) } };
    } }).fetchPickListOrders(date);
  };
  for (const suffix of ["", " RL"]) {
    const orders = await load(suffix);
    assert.equal(orders.length, 3);
    assert.equal(orders[0].items[0].originalQuantity, 4);
    assert.equal(orders[0].note, `TrioM merged from: ${a}, ${b}`);
    const report = buildPickList({ date, orders });
    assert.deepEqual([report.orderCount, report.unitCount, report.conflicts.length], [1, 4, 0]);
    const missing = orders.map(o => o.id === orderId(b) ? { ...o, note: null } : o);
    assert.equal(buildPickList({ date, orders: missing }).orderCount, 0);
  }
  const malformed = await load(" RL and more");
  assert.equal(malformed[0].note, "TrioM merged from:");
  assert.equal(buildPickList({ date, orders: malformed }).orderCount, 0);
});

const historyDate = "2026-12-08";
const historyCustomer = "gid://shopify/Customer/52413";
const historyIdentity = {
  customer: { id: historyCustomer },
  shippingAddress: {
    address1: "1 Aquarium Lane", address2: "Unit 2", city: "Los Angeles", provinceCode: "CA", zip: "90001", countryCodeV2: "US",
  },
};
const rawSource = order(41323, {
  createdAt: "2026-11-28T20:55:23Z", tags: ["December 8 2026", "COMBINED"], ...historyIdentity,
});
const rawEarlier = order(41156, {
  createdAt: "2026-11-23T03:36:00Z", tags: ["December 4 2026", "COMBINED"], ...historyIdentity,
  shippingAddress: { ...historyIdentity.shippingAddress, address1: " 1   aquarium lane  ", city: "los angeles", address2: " unit 2 " },
});
const rawFinal = order(41324, {
  createdAt: "2026-11-28T20:55:40Z", tags: ["December 4 2026"],
  app: { name: "TrioM: Order Merger" }, ...historyIdentity,
});
const unitsById: Record<string, number> = {
  [rawSource.id]: 1,
  [rawEarlier.id]: 3,
  [rawFinal.id]: 4,
};

function historyDetails(ids: unknown) {
  return { data: { nodes: (ids as string[]).map((id, index) => ({
    id, lineItems: page([{ ...line(index + 1), currentQuantity: unitsById[id] ?? 1 }]), shippingLines: page([]),
  })) } };
}

test("customer history discovers an off-date final and an original placed five days earlier without exposing identity", async () => {
  const regular = order(41400, { ...historyIdentity, tags: ["December 5 2026"], customAttributes: [{ key: "Delivery Date", value: "2026-12-08" }] });
  const unrelated = order(41401, {
    ...historyIdentity, tags: ["December 5 2026", "COMBINED"],
    shippingAddress: { ...historyIdentity.shippingAddress, address2: "Unit 3" },
    customAttributes: [{ key: "Delivery Date", value: "2026-12-08" }],
  });
  let pages = 0;
  const gateway = createPickListShopify({ shopDomain, now, graphql: async (document, variables) => {
    if (document === PICK_ORDER_SEARCH) {
      return { data: { orders: page(String(variables.query).startsWith('tag:"COMBINED"') ? [] : [rawSource]) } };
    }
    if (document === PICK_MERGE_SEED_IDENTITIES) {
      assert.deepEqual(variables.ids, [rawSource.id]);
      return { data: { nodes: [rawSource] } };
    }
    if (document === PICK_MERGE_CUSTOMER_HISTORY) {
      pages++;
      assert.match(String(variables.query), /^customer_id:52413 created_at:>="2026-11-07T20:55:23\.000Z" created_at:<"2026-11-30T00:00:00\.001Z"$/);
      return { data: { orders: variables.after === null
        ? page([rawEarlier, rawSource], "history-two")
        : page([rawFinal, regular, unrelated]) } };
    }
    assert.equal(document, PICK_ORDER_DETAILS);
    assert.ok(!(variables.ids as string[]).includes(regular.id));
    return historyDetails(variables.ids);
  } });
  const loaded = await gateway.fetchPickListOrders(historyDate);
  assert.equal(pages, 2);
  assert.deepEqual(loaded.map(({ name }) => name).sort(), [rawEarlier.name, rawSource.name, rawFinal.name, unrelated.name].sort());
  const source = loaded.find(({ id }) => id === rawSource.id);
  const earlier = loaded.find(({ id }) => id === rawEarlier.id);
  const final = loaded.find(({ id }) => id === rawFinal.id);
  const different = loaded.find(({ id }) => id === unrelated.id);
  assert.equal(final?.customerId, historyCustomer);
  assert.equal(final?.mergeHistoryComplete, true);
  assert.equal(final?.mergeHistoryOnly, true);
  assert.equal(earlier?.mergeHistoryOnly, true);
  assert.equal(earlier?.mergeHistoryComplete, false, "an older candidate's complete backward window was not covered");
  assert.equal(source?.mergeHistoryOnly, false);
  assert.equal(earlier?.shippingAddressKey, final?.shippingAddressKey);
  assert.notEqual(different?.shippingAddressKey, final?.shippingAddressKey);
  assert.doesNotMatch(JSON.stringify(loaded), /Aquarium Lane|Los Angeles|Unit 2/i);

  const report = buildPickList({ date: historyDate, orders: loaded });
  assert.deepEqual(report.conflicts.map(({ orderNumber, dates, reason, unitCount }) => [orderNumber, dates, reason, unitCount]), [
    [rawFinal.name, ["2026-12-04", "2026-12-08"], null, 4],
  ]);
  assert.doesNotMatch(JSON.stringify(report), /52413|shippingAddressKey|customerId/);
});

test("truncated or denied customer history leaves the original date order in manual review", async () => {
  for (const blocked of [false, true]) {
    let historyReads = 0;
    const gateway = createPickListShopify({ shopDomain, now, graphql: async (document, variables) => {
      if (document === PICK_ORDER_SEARCH) {
        return { data: { orders: page(String(variables.query).startsWith('tag:"COMBINED"') ? [] : [rawSource]) } };
      }
      if (document === PICK_MERGE_SEED_IDENTITIES) {
        if (blocked) throw new Error("Access denied on protected customer data");
        return { data: { nodes: [rawSource] } };
      }
      if (document === PICK_MERGE_CUSTOMER_HISTORY) {
        const rows = [rawSource, rawEarlier, rawFinal];
        return { data: { orders: page([rows[historyReads++]], `page-${historyReads}`) } };
      }
      assert.equal(document, PICK_ORDER_DETAILS);
      assert.deepEqual(variables.ids, [rawSource.id]);
      return historyDetails(variables.ids);
    } });
    const loaded = await gateway.fetchPickListOrders(historyDate);
    assert.deepEqual(loaded.map(({ id }) => id), [rawSource.id]);
    assert.equal(loaded[0].mergeHistoryComplete, undefined);
    assert.equal(loaded[0].customerId, undefined);
    assert.equal(historyReads, blocked ? 0 : 3);
  }
});

test("incomplete order pages and inaccessible historical dates do not print partial results", async () => {
  const incomplete = createPickListShopify({ shopDomain, now, graphql: async (document) => {
    assert.equal(document, PICK_ORDER_SEARCH);
    return { data: { orders: page([order(41001)], "same-cursor") } };
  } });
  await assert.rejects(incomplete.fetchPickListOrders(date), /incomplete pick-list response/);

  const old = createPickListShopify({ shopDomain, now, graphql: async (document) => {
    assert.equal(document, PICK_ORDER_ACCESS);
    return { data: { currentAppInstallation: { accessScopes: [{ handle: "read_orders" }] } } };
  } });
  await assert.rejects(old.fetchPickListOrders("2026-08-01"), /last 60 days/);
});

test("product photos fall back past videos and variant photos require explicit Shopify assignment", async () => {
  const secondVariant = "gid://shopify/ProductVariant/9001";
  const unknownVariant = "gid://shopify/ProductVariant/9002";
  const photo = (id: number, domain = "cdn.shopify.com") => ({
    __typename: "MediaImage", id: `gid://shopify/MediaImage/${id}`, status: "READY", image: { url: `https://${domain}/s/files/1/photo-${id}.jpg?width=264` },
  });
  const gateway = createPickListShopify({ shopDomain, now, graphql: async (document, variables) => {
    if (document === PICK_PHOTOS) {
      assert.deepEqual(variables.ids, [productId, variantId, secondVariant, unknownVariant]);
      const video = { __typename: "Video" };
      return { data: { nodes: [
        { id: productId, featuredMedia: video, media: page([video], "next-media") },
        { id: variantId, media: page([]) },
        { id: secondVariant, media: page([photo(5, "cdn.shopify.com.example.test"), photo(6)]) },
        null,
      ] } };
    }
    assert.equal(document, PICK_MORE_PHOTOS);
    assert.equal(variables.id, productId);
    return { data: { node: { id: productId, media: page([photo(1)]) } } };
  } });
  const result = await gateway.fetchPickListPhotos({ productIds: [productId, productId], variantIds: [variantId, secondVariant, unknownVariant] });
  assert.equal(result.products[productId]?.id, "gid://shopify/MediaImage/1");
  assert.equal(result.variants[variantId], null);
  assert.equal(result.variants[unknownVariant], null);
  assert.equal(result.variants[secondVariant]?.id, "gid://shopify/MediaImage/6");
});

test("never calls the alternate Reef Ops store", async () => {
  const gateway = createPickListShopify({ now, shopDomain: () => "macroalgae-farms.myshopify.com", graphql: async () => assert.fail("wrong store read") });
  await assert.rejects(gateway.fetchPickListOrders(date), /Corals Anonymous only/);
});
