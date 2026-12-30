import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, beforeEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { NextRequest } from "next/server";

const shop = "rotation-test.myshopify.com";
const collectionId = "gid://shopify/Collection/1";
const url = new URL("/api/collection-rotation/control", "https://reef.test");
url.searchParams.set("collectionId", collectionId);

const product = (id: number, title: string, status = "ACTIVE") => ({
  id: `gid://shopify/Product/${id}`,
  legacyResourceId: String(id),
  title,
  handle: `product-${id}`,
  status,
  onlineStoreUrl: status === "ACTIVE" ? `https://reef.test/products/product-${id}` : null,
  featuredImage: null,
});
const clownfish = product(1, "Ocellaris Clownfish");
const keptTop = product(2, "Still in the collection", "DRAFT");
const keptBottom = product(3, "Kept bottom pin");
const oldTop = product(4, "Previous sale pin");
const oldBottom = product(5, "Previous bottom pin");
const extra = product(6, "Unpinned product");
const unpublished = { ...product(7, "Hidden from the online store"), onlineStoreUrl: null };

const originalFetch = globalThis.fetch;
const envVars = ["DATABASE_URL", "SHOPIFY_SHOP_DOMAIN", "SHOPIFY_CLIENT_ID", "SHOPIFY_CLIENT_SECRET"];
const originalEnv = new Map(envVars.map((name) => [name, process.env[name]]));
const fixturePages = [[clownfish, extra], [keptTop, keptBottom, unpublished]];
let pages = fixturePages;
let db: PGlite;
let socket: PGLiteSocketServer;
let prisma: typeof import("../lib/prisma").prisma;
let routes: typeof import("../app/api/collection-rotation/control/route");

before(async () => {
  db = await PGlite.create();
  for (const migration of [
    "20260714170009_add_collection_rotation",
    "20260714172531_add_collection_rotation_stars",
    "20260714180348_add_controlled_collection_products",
    "20260727160000_add_weighted_collection_rotation",
    "20260730120000_add_controlled_bottom_positions",
  ]) {
    await db.exec(await readFile(`prisma/migrations/${migration}/migration.sql`, "utf8"));
  }
  socket = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0, maxConnections: 1 });
  await socket.start();
  process.env.DATABASE_URL = `postgresql://postgres:postgres@${socket.getServerConn()}/postgres`;
  process.env.SHOPIFY_SHOP_DOMAIN = shop;
  process.env.SHOPIFY_CLIENT_ID = "test-client";
  process.env.SHOPIFY_CLIENT_SECRET = "test-secret";
  globalThis.fetch = async (input, init) => {
    const request = new URL(String(input));
    assert.equal(request.hostname, shop);
    if (request.pathname === "/admin/oauth/access_token") {
      return Response.json({ access_token: "fixture-token", expires_in: 3600 });
    }
    assert.match(request.pathname, /\/graphql\.json$/);
    const { query, variables } = JSON.parse(String(init?.body));
    if (/^\s*query RotationAvailability\b/.test(query)) {
      const nodes = variables.ids.map((id: string) => {
        assert.ok(pages.flat().some((item) => item.id === id && item.onlineStoreUrl));
        const available = id !== keptBottom.id;
        return {
          id,
          variants: {
            nodes: [{
              id: id.replace("Product/", "ProductVariant/"),
              availableForSale: available,
              sellableOnlineQuantity: available ? 3 : 0,
              inventoryPolicy: "DENY", inventoryItem: { tracked: true },
            }],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        };
      });
      return Response.json({ data: { nodes } });
    }
    assert.match(query, /^\s*query CollectionProducts\b/);
    assert.equal(variables.id, collectionId);
    const index = variables.after ? 1 : 0;
    return Response.json({ data: { collection: {
      id: collectionId,
      legacyResourceId: "1",
      title: "New sale",
      handle: "sale",
      sortOrder: "MANUAL",
      productsCount: { count: pages.flat().length },
      products: {
        nodes: pages[index],
        pageInfo: { hasNextPage: index === 0, endCursor: index === 0 ? "page-2" : null },
      },
    } } });
  };
  ({ prisma } = await import("../lib/prisma"));
  routes = await import("../app/api/collection-rotation/control/route");
});

beforeEach(async () => {
  pages = fixturePages;
  await prisma.collectionRotation.deleteMany({ where: { shop, shopifyCollectionId: collectionId } });
  const pin = (zone: string, position: number, item: ReturnType<typeof product>) => ({
    zone, position, shopifyProductId: item.id, productTitle: item.title, productHandle: item.handle,
  });
  await prisma.collectionRotation.create({ data: {
    shop, shopifyCollectionId: collectionId, collectionTitle: "Old sale", collectionHandle: "sale",
    controlledTopCount: 2, controlledBottomCount: 2,
    controlledProducts: { create: [
      pin("TOP", 1, oldTop), pin("TOP", 2, keptTop),
      pin("BOTTOM", 1, oldBottom), pin("BOTTOM", 2, keptBottom),
    ] },
  } });
});

after(async () => {
  await prisma?.$disconnect();
  await socket?.stop();
  await db?.close();
  globalThis.fetch = originalFetch;
  for (const [name, value] of originalEnv) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

function save(body: Record<string, unknown>) {
  return routes.POST(new NextRequest(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ collectionId, ...body }),
  }));
}

function savedPins() {
  return prisma.collectionControlledProduct.findMany({
    orderBy: [{ zone: "desc" }, { position: "asc" }],
    select: { zone: true, position: true, shopifyProductId: true },
  });
}

async function openEditor() {
  const response = await routes.GET(new NextRequest(url));
  assert.equal(response.status, 200);
  const editor = await response.json();
  assert.equal(typeof editor.controlRevision, "string");
  assert.ok(editor.controlRevision.length);
  return editor;
}

test("opening and saving preserves missing, archived and sold-out pins with their original slots", async () => {
  const original = await savedPins();
  const editor = await openEditor();
  assert.equal(editor.collection.productCount, fixturePages.flat().length);
  assert.equal(editor.controlledTopCount, 2);
  assert.equal(editor.controlledBottomCount, 2);
  assert.deepEqual(editor.assignments, [
    { position: 1, productId: oldTop.id }, { position: 2, productId: keptTop.id },
  ]);
  assert.deepEqual(editor.bottomAssignments, [
    { position: 1, productId: oldBottom.id }, { position: 2, productId: keptBottom.id },
  ]);
  const productAt = (id: string) => editor.products.find((item: { id: string }) => item.id === id);
  assert.equal(productAt(clownfish.id).availability, "AVAILABLE");
  assert.equal(productAt(keptTop.id).availability, "ARCHIVED");
  assert.equal(productAt(keptBottom.id).availability, "SOLD_OUT");
  assert.equal(productAt(unpublished.id).availability, "UNPUBLISHED");
  for (const item of [oldTop, oldBottom]) {
    assert.equal(productAt(item.id).availability, "MISSING");
    assert.equal(productAt(item.id).title, item.title);
  }
  assert.deepEqual(await savedPins(), original, "opening the editor never changes saved pins");
  assert.equal((await save(editor)).status, 200);
  assert.deepEqual(await savedPins(), original);
});

test("an explicit replacement and removal leaves the other unavailable pins intact", async () => {
  const editor = await openEditor();
  const saved = await save({
    ...editor,
    assignments: [{ position: 1, productId: clownfish.id }, editor.assignments[1]],
    bottomAssignments: [editor.bottomAssignments[1]],
  });
  assert.equal(saved.status, 200);
  assert.deepEqual(await savedPins(), [
    { zone: "TOP", position: 1, shopifyProductId: clownfish.id },
    { zone: "TOP", position: 2, shopifyProductId: keptTop.id },
    { zone: "BOTTOM", position: 2, shopifyProductId: keptBottom.id },
  ]);
});

test("a returning product replaces its missing placeholder without creating a second pin", async () => {
  const original = await savedPins();
  pages = [[clownfish, extra, { ...oldTop, title: "Current sale pin" }], fixturePages[1]];
  const editor = await openEditor();
  const matches = editor.products.filter((item: { id: string }) => item.id === oldTop.id);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].availability, "AVAILABLE");
  assert.equal(matches[0].title, "Current sale pin");
  assert.equal((await save(editor)).status, 200);
  assert.deepEqual(await savedPins(), original);
});

test("shrinking a collection preserves existing slot capacity without allowing a larger one", async () => {
  const original = await savedPins();
  pages = [[clownfish], [keptBottom]];
  const editor = await openEditor();
  assert.equal(editor.collection.productCount, 2);
  assert.equal(editor.controlledTopCount, 2);
  assert.equal(editor.controlledBottomCount, 2);
  assert.equal((await save(editor)).status, 200);
  assert.deepEqual(await savedPins(), original);
  const expanded = await save({ ...editor, controlledBottomCount: 3 });
  assert.equal(expanded.status, 400);
  assert.deepEqual(await savedPins(), original);
});

test("missing pins cannot be reassigned to a different position or zone", async () => {
  const editor = await openEditor();
  const original = await savedPins();
  for (const override of [
    { assignments: [{ position: 2, productId: oldTop.id }] },
    { assignments: [], bottomAssignments: [{ position: 1, productId: oldTop.id }] },
    { bottomAssignments: [{ position: 2, productId: oldBottom.id }] },
  ]) {
    assert.equal((await save({ ...editor, ...override })).status, 409);
    assert.deepEqual(await savedPins(), original);
  }
});

test("a missing or stale revision cannot overwrite another editor's changes", async () => {
  const editor = await openEditor();
  const stale = await openEditor();
  const original = await savedPins();
  const missing = await save({ ...editor, controlRevision: undefined, assignments: [] });
  assert.equal(missing.status, 409);
  assert.deepEqual(await savedPins(), original);
  const result = await save({
    ...editor, assignments: [{ position: 1, productId: clownfish.id }, editor.assignments[1]],
  });
  assert.equal(result.status, 200);
  const updated = await savedPins();
  const revision = (await result.json()).controlRevision;
  assert.notEqual(revision, stale.controlRevision);
  assert.equal((await openEditor()).controlRevision, revision);
  const conflict = await save({
    ...stale, assignments: [{ position: 1, productId: extra.id }, stale.assignments[1]],
  });
  assert.equal(conflict.status, 409);
  assert.deepEqual(await savedPins(), updated);
});

test("if membership changes after opening, saving identifies the affected slot without writing", async () => {
  const editor = await openEditor();
  assert.ok(editor.products.some((item: { id: string }) => item.id === extra.id));
  const original = await savedPins();
  pages = [[clownfish, product(8, "Another product")], [keptTop, keptBottom, unpublished]];
  const result = await save({
    ...editor,
    assignments: [{ position: 1, productId: extra.id }, editor.assignments[1]],
  });
  assert.equal(result.status, 409);
  assert.match((await result.json()).error, /top position 1.*Reopen Fixed product positions/);
  assert.deepEqual(await savedPins(), original);
});
