import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { GET } from "../app/api/marketing/last-call-photo/route";
import { lastCallPhotoUrl } from "../lib/marketing/last-call-photo-url";
import { lastCallCampaignTemplate } from "../lib/marketing/reefmas";

const base = "https://dashboard.example";
const product = lastCallCampaignTemplate.content.reefmas.products[1];
const request = (image: string, discount: string, shape: string) =>
  new Request(base + "/api/marketing/last-call-photo?" + new URLSearchParams({ image, discount, shape }));

test("Last Call accepts only the store's Shopify photos, valid card shapes and whole percentages", async t => {
  const fetchPhoto = t.mock.method(globalThis, "fetch", async () => { throw new Error("unexpected fetch"); });
  const source = product.image!;
  for (const image of [source.replace("0443", "0666"), source.replace("https:", "http:"), source.replace("cdn.shopify.com", "foreign.example")]) {
    assert.equal(lastCallPhotoUrl(base, { ...product, image }, false), "");
    assert.equal((await GET(request(image, "25", "grid"))).status, 400);
  }
  for (const discount of ["", "-1", "1.5", "25%", "100"])
    assert.equal((await GET(request(source, discount, "square"))).status, 400);
  for (const shape of ["", "other"])
    assert.equal((await GET(request(source, "25", shape))).status, 400);
  assert.equal(fetchPhoto.mock.callCount(), 0);
});

test("Last Call embeds a visible percent tag inside either crop only when the selected variant is discounted", async t => {
  const photo = await sharp({ create: { width: 640, height: 640, channels: 3, background: "#008860" } }).png().toBuffer();
  const fetchPhoto = t.mock.method(globalThis, "fetch", async () =>
    new Response(new Uint8Array(photo), { headers: { "Content-Type": "image/png" } }));
  for (const square of [false, true]) {
    const height = square ? 616 : 460;
    const images = new Set<string>();
    for (const discount of [0, 5, 25, 50, 99]) {
      const pick = { ...product, salePrice: "$" + (100 - discount), compareAtPrice: "$100" };
      const url = new URL(lastCallPhotoUrl(base, pick, square));
      assert.equal(url.searchParams.get("discount"), String(discount));
      const response = await GET(new Request(url));
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("Content-Type"), "image/jpeg");
      const bytes = Buffer.from(await response.arrayBuffer());
      const { info, data } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
      assert.deepEqual([info.width, info.height, info.channels], [616, height, 3]);
      // Green in every corner, with a cranberry field and white lettering inset at bottom left.
      for (const [x, y] of [[5, 5], [610, 5], [5, height - 5], [610, height - 5]])
        assert.ok(data[(y * info.width + x) * 3] < 20);
      let red = 0, white = 0;
      for (let y = height - 100; y < height - 10; y++) {
        for (let x = 10; x < 280; x++) {
          const i = (y * info.width + x) * 3;
          if (data[i] > 140 && data[i + 1] < 60 && data[i + 2] < 75) red++;
          if (Math.min(data[i], data[i + 1], data[i + 2]) > 220) white++;
        }
      }
      assert.equal(red > 5000 && white > 1000, discount > 0);
      if (!discount) assert.equal(red + white, 0);
      images.add(bytes.toString("base64"));
    }
    assert.equal(images.size, 5);
    assert.ok((await GET(new Request(lastCallPhotoUrl(base, product, square)))).ok);
  }
  assert.equal(fetchPhoto.mock.callCount(), 10);
});

test("Last Call uses a matching Shopify crop if a card image cannot be loaded", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 404 }));
  const pick = { ...product, image: product.image!.split("?")[0] + "?v=91&width=1024" };
  for (const square of [false, true]) {
    const response = await GET(new Request(lastCallPhotoUrl(base, pick, square)));
    assert.equal(response.status, 307);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.equal(response.headers.get("Location"), pick.image.replace("width=1024", "width=616&height=" + (square ? 616 : 460) + "&crop=center"));
  }
});
