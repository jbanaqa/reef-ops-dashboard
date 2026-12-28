import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { GET } from "../app/api/marketing/macro-holiday-assets/[file]/route";
import { runWithMarketingBrand } from "../lib/marketing/context";
import { emailBody } from "../lib/marketing/delivery";
import { macroNewYearCampaignTemplate as preset, macroNewYearFiles } from "../lib/marketing/macro-new-year";
import { content, withBranding } from "../lib/marketing/rules";

const origin = "https://dashboard.example";
const unsubscribe = "https://unsubscribe.example/u?id=example&token=recipient";
const address = "123 Ocean Avenue";
const draft = () => structuredClone(preset.content);

test("New Year artwork accepts every card exactly once with its original price, thumbnail and variant", () => {
  for (const field of ["id", "title", "salePrice", "compareAtPrice", "variantLabel", "image", "url"] as const) {
    const source = draft();
    source.macroNewYear.products[0][field] = "changed";
    assert.throws(() => content(source), /three New Year Sale products/);
  }
  const source = draft();
  const products = source.macroNewYear.products;
  products[2] = products[1];
  assert.throws(() => content(source), /three New Year Sale products/);
  products.pop();
  assert.throws(() => content(source), /three New Year Sale products/);
});

test("Macro New Year email delivery has stable links, a text alternative and recipient-specific unsubscribe", t => {
  const previous = process.env.MACROALGAE_APP_BASE_URL;
  process.env.MACROALGAE_APP_BASE_URL = origin;
  t.after(() => {
    if (previous === undefined) delete process.env.MACROALGAE_APP_BASE_URL;
    else process.env.MACROALGAE_APP_BASE_URL = previous;
  });
  const source = draft();
  source.preview = "This & that <script>alert(1)</script>";
  const branding = { footerConfigured: true, showPostalAddress: true, logo: "data:image/png;base64,YQ==" };
  const body = () => emailBody({ id: "test", to: "staff@example.com", channel: "EMAIL", subject: "Test",
    content: source, unsubscribe, branding }, address, "Macroalgae Farms");
  assert.throws(body, /Macroalgae Farms/);
  assert.deepEqual(withBranding(source, branding), source);
  runWithMarketingBrand("macroalgae-farms", () => {
    for (const postal of [false, true]) {
      source.macroNewYear.showPostalAddress = postal;
      const { html, text, attachments } = body();
      assert.equal(attachments, undefined);
      assert.ok(Buffer.byteLength(html) < 30000);
      assert.doesNotMatch(html, /<script>|data:image|#unsubscribe|coralsanonymous/i);
      assert.ok(html.includes("&lt;script&gt;"));
      assert.equal(html.includes(address), postal);
      assert.equal(text.includes(address), postal);
      const doc = new JSDOM(html).window.document;
      for (const img of doc.images) {
        assert.ok(img.src.startsWith(origin + "/api/marketing/macro-holiday-assets/maf-ny27-v1-mobile-"));
        assert.ok(img.alt && text.includes(img.alt));
      }
      const links = Array.from(doc.links, a => a.href);
      assert.equal(links.filter(href => href === unsubscribe).length, 1);
      for (const href of links) {
        assert.ok(href === unsubscribe || new URL(href).hostname === "www.macroalgaefarms.com");
        assert.ok(text.includes(href));
      }
      for (const detail of ["55%", "$33.24", "5% off", "$73.79", "10% off", "$13.79", "40% off", "Shipping & policies"])
        assert.ok(text.includes(detail));
      assert.deepEqual(links.filter(url => url.includes("/products/")), source.macroNewYear.products.map(p => p.url));
    }
  });
});

test("New Year panels have immutable public URLs with no arbitrary file access", async () => {
  const read = (file: string) => GET(new Request(origin), { params: Promise.resolve({ file }) });
  for (const file of macroNewYearFiles) {
    const response = await read(file);
    assert.equal(response.status, 200, file);
    assert.equal(response.headers.get("Content-Type"), file.endsWith(".png") ? "image/png" : "image/jpeg");
    assert.match(response.headers.get("Cache-Control") || "", /immutable/);
  }
  assert.equal((await read("../" + macroNewYearFiles[0])).status, 404);
  assert.equal((await read("maf-ny27-v1-mobile-private.jpg")).status, 404);
});