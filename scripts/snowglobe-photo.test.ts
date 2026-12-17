import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { GET } from "../app/api/marketing/snowglobe-photo/route";
import { snowglobePhotoUrl } from "../lib/marketing/snowglobe-photo-url";

const base = "https://dashboard.example";
const source = "https://cdn.shopify.com/s/files/1/0443/0689/0912/files/coral.jpg?v=70&width=1000";

test("Snowglobe ornaments accept only Corals Anonymous photos and numeric discounts", async t => {
  const fetchPhoto = t.mock.method(globalThis, "fetch", async () => { throw new Error("unexpected fetch"); });
  const request = (image: string, discount: string) =>
    new Request(base + "/api/marketing/snowglobe-photo?" + new URLSearchParams({ image, discount }));
  for (const url of [source.replace("0443", "0666"), source.replace("https:", "http:"),
    source.replace("coral", "nested%2Ffile"), source.replace("cdn.shopify.com", "foreign.example")]) {
    assert.equal(snowglobePhotoUrl(base, url, 70, false, true), "");
    assert.equal((await GET(request(url, "70"))).status, 400);
  }
  for (const bad of ["-1", "5.5", "NaN", "101", "1%"]) {
    assert.equal(snowglobePhotoUrl(base, source, Number(bad), false, true), "");
    assert.equal((await GET(request(source, bad))).status, 400);
  }
  assert.equal(fetchPhoto.mock.callCount(), 0);
});

test("Snowglobe thumbnails mirror the ornament, keep the product upright and bake in the correct tag", async t => {
  const photo = await sharp(Buffer.from(`<svg width="640" height="640" xmlns="http://www.w3.org/2000/svg">
    <rect width="320" height="640" fill="red"/><rect x="320" width="320" height="640" fill="blue"/>
  </svg>`)).png().toBuffer();
  const fetchPhoto = t.mock.method(globalThis, "fetch", async () =>
    new Response(new Uint8Array(photo), { headers: { "Content-Type": "image/png" } }));
  for (const mobile of [true, false]) {
    for (const right of [true, false]) {
      const rendered = new Set<string>();
      for (const discount of [0, 5, 45, 70, 100]) {
        const url = snowglobePhotoUrl(base, source, discount, right, mobile);
        const res = await GET(new Request(url));
        assert.equal(res.status, 200);
        assert.equal(res.headers.get("Content-Type"), "image/jpeg");
        const bytes = Buffer.from(await res.arrayBuffer());
        const { data, info } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
        const { width, height } = info;
        assert.deepEqual([width, height, info.channels], mobile ? [390, 414, 3] : [680, 680, 3]);
        const rgb = (x: number, y: number) => {
          const index = (Math.floor(y) * width + Math.floor(x)) * 3;
          return data.subarray(index, index + 3);
        };
        assert.ok(rgb(width * .32, height / 2)[0] > 245);
        assert.ok(rgb(width * .68, height / 2)[2] > 245);
        assert.ok(rgb(4, 4)[0] > 235 && rgb(4, 4)[2] > 250);

        // Outside the circular photo, only a discounted card has gold foil and navy type.
        let gold = 0, navy = 0;
        for (let x = width * .13; x < width * .28; x++) {
          for (let y = height * .14; y < height * .22; y++) {
            const [r, g, b] = rgb(right ? width - x : x, y);
            if (r > 220 && g > 155 && b < 188) gold++;
            if (r < 40 && g < 75 && b < 115) navy++;
          }
        }
        assert.equal(gold > 100, discount > 0);
        assert.equal(navy > 40, discount > 0);
        rendered.add(bytes.toString("base64"));
      }
      assert.equal(rendered.size, 5);
    }
  }
  const requests = Array.from({ length: 3 }, () => GET(new Request(snowglobePhotoUrl(base, source, 45, true, true))));
  assert.ok((await Promise.all(requests)).every(response => response.ok));
  assert.equal(fetchPhoto.mock.callCount(), 20);
});

test("Snowglobe photo failures use the original Corals image with a normalized size", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 404 }));
  const response = await GET(new Request(snowglobePhotoUrl(base, source.replace("v=70", "v=71"), 50, true, false)));
  assert.equal(response.status, 307);
  assert.equal(response.headers.get("Location"), source.replace("v=70&width=1000", "v=71&width=640"));
  assert.equal(response.headers.get("Cache-Control"), "no-store");
});
