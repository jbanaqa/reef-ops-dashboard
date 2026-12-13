import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { GET as blackFridayPhoto } from "../app/api/marketing/black-friday-deal-photo/route";
import { GET as reefmasPhoto } from "../app/api/marketing/reefmas-deal-photo/route";
import { reefmasPhotoUrl } from "../lib/marketing/reefmas-photo-url";

const base = "https://dashboard.example";
const source = "https://cdn.shopify.com/s/files/1/0443/0689/0912/files/reef.png?v=123&width=1200";

test("Reefmas and Black Friday accept only Corals Anonymous CDN photos and bounded integers", async t => {
  const fetchPhoto = t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected fetch"); });
  const request = (image: string, discount: string) =>
    new Request(base + "/api/marketing/reefmas-deal-photo?" + new URLSearchParams({ image, discount }));
  for (const url of [
    source.replace("cdn.shopify.com", "cdn.shopify.com.example"),
    source.replace("0443", "1234"),
    source.replace("reef.png", "nested%2Freef.png"),
    source.replace("https:", "http:"),
  ]) {
    assert.equal(reefmasPhotoUrl(base, url, 70, true), "");
    assert.equal((await reefmasPhoto(request(url, "70"))).status, 400);
    assert.equal((await blackFridayPhoto(request(url, "70"))).status, 400);
  }
  for (const discount of ["-1", "101", "70% OFF", "2.5", ""]) {
    assert.equal((await reefmasPhoto(request(source, discount))).status, 400);
  }
  assert.equal((await blackFridayPhoto(request(source, "0"))).status, 400);
  assert.equal(fetchPhoto.mock.callCount(), 0);
});

test("Reefmas serves a centered 2x JPEG with red, green or no ribbon", async t => {
  const photo = await sharp({ create: { width: 512, height: 512, channels: 3, background: "#143954" } })
    .png().toBuffer();
  const fetchPhoto = t.mock.method(globalThis, "fetch", async () =>
    new Response(new Uint8Array(photo), { headers: { "Content-Type": "image/png" } }));
  for (const [discount, green] of [[70, false], [50, true], [0, true]] as const) {
    const url = reefmasPhotoUrl(base, source, discount, green);
    assert.equal(new URL(url).pathname, "/api/marketing/reefmas-deal-photo");
    const response = await reefmasPhoto(new Request(url));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Content-Type"), "image/jpeg");
    const { data, info } = await sharp(Buffer.from(await response.arrayBuffer())).raw().toBuffer({ resolveWithObject: true });
    assert.deepEqual([info.width, info.height, info.channels], [392, 335, 3]);
    const pixel = (x: number, y: number) => {
      const offset = (y * info.width + x) * 3;
      return [...data.subarray(offset, offset + 3)];
    };
    const [red, g, blue] = pixel(7, 46);
    if (!discount) {
      assert.ok(blue > g && g > red);
      continue;
    }
    assert.ok(green ? g > red && g > blue : red > 145 && g < 45);
    assert.ok(pixel(7, 20)[0] > 200 && pixel(7, 73)[0] > 200); // gold edges
    assert.ok(pixel(155, 47)[2] > 70); // visible photo in the notch
    assert.ok(Array.from({ length: 100 }, (_, x) => pixel(20 + x, 46)).some(([r, g, b]) => r > 220 && g > 220 && b > 175));
  }
  const [image, options] = fetchPhoto.mock.calls[0].arguments as unknown as [URL, RequestInit];
  assert.equal(image.href, source.replace("1200", "640"));
  assert.equal(options.redirect, "error");
});

test("Simultaneous opens share versioned Reefmas photos without mixing ribbons or versions", async t => {
  const photo = await sharp({ create: { width: 40, height: 40, channels: 3, background: "#345678" } }).png().toBuffer();
  const fetchPhoto = t.mock.method(globalThis, "fetch", async () =>
    new Response(new Uint8Array(photo), { headers: { "Content-Type": "image/png" } }));
  const get = (v: number, green = false) =>
    reefmasPhoto(new Request(reefmasPhotoUrl(base, source.replace("v=123", "v=" + v), 30, green)));
  const responses = await Promise.all([get(11), get(11), get(11, true), get(12)]);
  assert.ok(responses.every(r => r.status === 200));
  assert.equal(fetchPhoto.mock.callCount(), 3);
  assert.deepEqual(await responses[0].arrayBuffer(), await responses[1].arrayBuffer());
  await get(11);
  assert.equal(fetchPhoto.mock.callCount(), 3);
});

test("Failed or oversized Reefmas downloads redirect only to the normalized original", async t => {
  const request = new Request(reefmasPhotoUrl(base, source + "&foo=bar", 70, true));
  const smallPng = await sharp({ create: { width: 16, height: 16, channels: 3, background: "#143954" } }).png().toBuffer();
  const oversized = new Uint8Array(4 * 1024 * 1024 + 1);
  oversized.set(smallPng); // Valid photo if the streaming size guard is accidentally removed.
  const responses = [
    new Response("Not a photo", { headers: { "Content-Type": "text/plain" } }),
    new Response(oversized, { headers: { "Content-Type": "image/png" } }),
    new Response(new Uint8Array(smallPng), { headers: { "Content-Type": "image/png", "Content-Length": String(oversized.length) } }),
    new Response(null, { status: 503 }),
  ];
  const fetchPhoto = t.mock.method(globalThis, "fetch");
  for (const response of responses) {
    fetchPhoto.mock.mockImplementation(async () => response);
    const fallback = await reefmasPhoto(request);
    assert.equal(fallback.status, 307);
    assert.equal(fallback.headers.get("Location"), source.replace("1200", "640"));
    assert.equal(fallback.headers.get("Cache-Control"), "no-store");
  }
});
