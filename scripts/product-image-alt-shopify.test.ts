import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createShopifyAltGateway,
  PRODUCT_IMAGE_ALT_MEDIA_PAGE,
  PRODUCT_IMAGE_ALT_PRODUCTS_PAGE,
  PRODUCT_IMAGE_ALT_UPDATE,
} from "../lib/product-image-alt/shopify";

const shopDomain = () => "corals-anonymous.myshopify.com";
const photo = "gid://shopify/MediaImage/37126396248290";
const productId = "gid://shopify/Product/9062175867106";

test("Shopify gateway refuses another shop before calling its API", async () => {
  const gateway = createShopifyAltGateway({
    shopDomain: () => "macroalgae-farms.myshopify.com",
    graphql: async () => assert.fail("wrong shop called"),
  });
  await assert.rejects(gateway.productsPage(null), /Corals Anonymous only/);
  await assert.rejects(gateway.writeAlts([{ id: photo, alt: "Aiptasia Eating Filefish" }]), /Corals Anonymous only/);
});

test("the Shopify mutation sends only the photo ID and alt text", async () => {
  const change = { id: photo, alt: "Aiptasia Eating Filefish", originalSource: "must not pass through" };
  const gateway = createShopifyAltGateway({ shopDomain, graphql: async (query, variables) => {
    assert.equal(query, PRODUCT_IMAGE_ALT_UPDATE);
    assert.deepEqual(variables, { files: [{ id: photo, alt: change.alt }] });
    return { data: { fileUpdate: { files: [{ id: photo, alt: change.alt }], userErrors: [] } } };
  } });
  assert.deepEqual(await gateway.writeAlts([change]), { updatedIds: [photo], errors: [] });
});

test("paginated catalog scan checks all media before advancing even for an archived owner", async () => {
  const calls: string[] = [];
  const gateway = createShopifyAltGateway({ shopDomain, graphql: async (query, variables) => {
    if (query === PRODUCT_IMAGE_ALT_PRODUCTS_PAGE) {
      calls.push("products");
      assert.equal(variables.after, null);
      return { data: { products: { pageInfo: { hasNextPage: true, endCursor: "next-product" }, nodes: [{
        id: productId, title: "Filefish 🪸", status: "ARCHIVED", onlineStoreUrl: null,
        media: {
          pageInfo: { hasNextPage: true, endCursor: "next-media" },
          nodes: [{ id: "gid://shopify/Video/10", __typename: "Video" }],
        },
      }] } } };
    }
    calls.push("media");
    assert.equal(query, PRODUCT_IMAGE_ALT_MEDIA_PAGE);
    assert.deepEqual(variables, { id: productId, after: "next-media" });
    return { data: { product: { id: productId, media: {
      pageInfo: { hasNextPage: false, endCursor: "last" },
      nodes: [{ id: photo, __typename: "MediaImage", alt: null, fileStatus: "READY" }],
    } } } };
  } });
  assert.deepEqual(await gateway.productsPage(null), { next: "next-product", rows: [
    { id: productId, title: "Filefish 🪸", status: "ARCHIVED", onlineStoreUrl: null },
    { id: "gid://shopify/Video/10", __typename: "Video", __parentId: productId },
    { id: photo, __typename: "MediaImage", __parentId: productId, alt: null, fileStatus: "READY" },
  ] });
  assert.deepEqual(calls, ["products", "media"]);
});

test("malformed pagination cannot silently drop product media", async () => {
  const gateway = createShopifyAltGateway({ shopDomain, graphql: async () => ({ data: {
    products: { pageInfo: { hasNextPage: true, endCursor: null }, nodes: [] },
  } }) });
  await assert.rejects(gateway.productsPage("previous"), /unexpected product-image audit response/);
});
