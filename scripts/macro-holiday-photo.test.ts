import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { GET as blackFridayPhoto } from "../app/api/marketing/black-friday-deal-photo/route";
import { GET as holidayPhoto } from "../app/api/marketing/macro-holiday-deal-photo/route";
import { GET as reefmasPhoto } from "../app/api/marketing/reefmas-deal-photo/route";
import { macroHolidayPhotoUrl } from "../lib/marketing/macro-holiday-photo-url";

const base = "https://dashboard.example";
const path = "/api/marketing/macro-holiday-deal-photo";
const source = "https://cdn.shopify.com/s/files/1/0667/7151/7699/files/fern.jpg";
const request = (image: string, discount: string) =>
  new Request(base + path + "?" + new URLSearchParams({ image, discount }));
const photo = sharp({ create: { width: 610, height: 490, channels: 3, background: "#134569" } }).png().toBuffer();
const download = async () => new Response(new Uint8Array(await photo), { headers: { "Content-Type": "image/png" } });

test("Holiday Sale photo links enforce the Macroalgae Farms store and positive discounts below 100%", async t => {
  const fetchPhoto = t.mock.method(globalThis, "fetch", download);
  for (const other of [
    source.replace("0667/7151/7699", "0443/0689/0912"),
    source.replace("7699", "76990"),
    source.replace("cdn.shopify.com", "cdn.shopify.com.example"),
    source.replace("cdn.shopify.com", "user@cdn.shopify.com"),
    source.replace("fern.jpg", "folder%2Ffern.jpg"),
    source.replace("fern.jpg", "fern.svg"),
    source.replace("https:", "http:"),
  ]) {
    assert.equal(macroHolidayPhotoUrl(base, other, 40), "");
    assert.equal((await holidayPhoto(request(other, "40"))).status, 400);
  }
  for (const discount of ["", "0", "040", "100", "-3", "2.5", "40% OFF"]) {
    assert.equal((await holidayPhoto(request(source, discount))).status, 400);
  }
  for (const discount of [0, 2.5, 100, NaN]) assert.equal(macroHolidayPhotoUrl(base, source, discount), "");
  assert.equal((await reefmasPhoto(request(source, "40"))).status, 400);
  assert.equal((await blackFridayPhoto(request(source, "40"))).status, 400);
  assert.equal(fetchPhoto.mock.callCount(), 0);
});

test("A square Holiday Sale JPEG contains the cranberry badge, cream type and gold rule at top left", async t => {
  const fetchPhoto = t.mock.method(globalThis, "fetch", download);
  const url = new URL(macroHolidayPhotoUrl(base + "/", source + "?v=456&width=1500&crop=top", 40));
  assert.equal(url.pathname, path);
  assert.equal(url.searchParams.get("image"), source + "?v=456");
  assert.equal(url.searchParams.get("discount"), "40");
  const response = await holidayPhoto(new Request(url));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Type"), "image/jpeg");
  assert.equal(response.headers.get("Cache-Control"), "public, max-age=86400");
  const [image, options] = fetchPhoto.mock.calls[0].arguments as unknown as [URL, RequestInit];
  assert.equal(image.href, source + "?v=456&width=480&height=480&crop=center");
  assert.equal(options.redirect, "error");
  const { data, info } = await sharp(Buffer.from(await response.arrayBuffer())).raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height, info.channels], [480, 480, 3]);
  const pixel = (x: number, y: number) => {
    const offset = (y * info.width + x) * 3;
    return [...data.subarray(offset, offset + 3)];
  };
  const near = (actual: number[], expected: number[]) => actual.every((c, i) => Math.abs(c - expected[i]) < 12);
  assert.ok(near(pixel(0, 50), [152, 37, 55]));
  assert.ok(near(pixel(215, 50), [152, 37, 55]));
  assert.ok(near(pixel(80, 93), [223, 189, 117]));
  assert.ok(Array.from({ length: 190 }, (_, x) => pixel(x + 15, 58)).some(rgb => near(rgb, [255, 250, 240])));
  for (const [x, y] of [[8, 14], [235, 50], [60, 110], [120, 455]]) assert.ok(near(pixel(x, y), [19, 69, 105]));
});

test("Concurrent opens share one versioned holiday thumbnail per photo and discount", async t => {
  const fetchPhoto = t.mock.method(globalThis, "fetch", download);
  const get = (version: string, discount = 40) =>
    holidayPhoto(new Request(macroHolidayPhotoUrl(base, source + "?v=" + version, discount)));
  const results = await Promise.all([get("73"), get("73"), get("74"), get("73", 1), get("73", 99)]);
  assert.ok(results.every(r => r.status === 200));
  assert.equal(fetchPhoto.mock.callCount(), 4);
  const [first, second, , small, large] = await Promise.all(results.map(r => r.arrayBuffer()));
  assert.deepEqual(first, second);
  assert.notDeepEqual(first, small);
  assert.notDeepEqual(first, large);
  await get("73");
  assert.equal(fetchPhoto.mock.callCount(), 4);
});

test("An unavailable source redirects to the square Shopify photo without caching the failure", async t => {
  const fetchPhoto = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const req = request(source + "?v=812&width=250&crop=bottom", "40");
  const fallback = await holidayPhoto(req);
  assert.equal(fallback.status, 307);
  assert.equal(fallback.headers.get("Location"), source + "?v=812&width=480&height=480&crop=center");
  assert.equal(fallback.headers.get("Cache-Control"), "no-store");
  fetchPhoto.mock.mockImplementation(download);
  assert.equal((await holidayPhoto(req)).status, 200);
});
