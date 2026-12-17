import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { GET as artwork } from "../app/api/marketing/reefmas-assets/[file]/route";
import { runWithMarketingBrand } from "../lib/marketing/context";
import { emailBody } from "../lib/marketing/delivery";
import { content, render, type Content } from "../lib/marketing/rules";
import { reefmasCampaignTemplate, snowglobeCampaignTemplate } from "../lib/marketing/reefmas";

const draft = () => structuredClone(snowglobeCampaignTemplate.content);
const unsubscribe = "https://example.com/unsubscribe/recipient?token=unique&source=campaign";

test("Best Sellers has its own stable three-slot design with no implicit conversion of old drafts", () => {
  const source = draft();
  const products = source.reefmas.products;
  products.reverse();
  products[2].title = '<b>Renamed</b> & new';
  products[2].compareAtPrice = products[2].salePrice;
  const saved = content(source);
  assert.deepEqual(saved.reefmas, source.reefmas);
  assert.deepEqual(content(saved), saved);
  const document = new JSDOM(render(saved, unsubscribe, "")).window.document;
  assert.equal(document.querySelectorAll(".sg-item").length, 3);
  const row = document.querySelectorAll(".sg-item")[2];
  assert.equal(row.querySelector(".sg-product")?.textContent, products[2].title);
  assert.ok(row.querySelector("img")?.src.includes("discount=0"));
  assert.equal(row.querySelector("s"), null);
  assert.equal(content(reefmasCampaignTemplate.content).reefmas?.products.length, 6);
  delete source.reefmas.edition;
  assert.throws(() => content(source), /six different/);
  source.reefmas.edition = "snowglobe";
  products[1] = { ...products[0], url: products[0].url.split("?")[0] + "?variant=123" };
  assert.throws(() => content(source), /three different/);
  const bad = draft();
  bad.reefmas.products[0].image = "https://other.example/photo.png";
  assert.throws(() => content(bad), /Shopify photo/);
});

test("Best Sellers sends linked ornaments with matching variant discounts, brand and recipient footer", async t => {
  const old = process.env.APP_BASE_URL;
  const origin = "https://reef.example";
  process.env.APP_BASE_URL = origin;
  t.after(() => { if (old === undefined) delete process.env.APP_BASE_URL; else process.env.APP_BASE_URL = old; });
  const send = (design: Content) => emailBody({
    id: "fixture", to: "preview@example.invalid", channel: "EMAIL", subject: "Preview", content: design, unsubscribe,
  }, "123 Ocean Avenue", "Corals Anonymous");
  const source = draft();
  const { html, text } = send(source);
  const document = new JSDOM(html).window.document;
  assert.ok(Buffer.byteLength(html) < 90 * 1024);
  assert.doesNotMatch(html + text, /123 Ocean Avenue|november-special|Dec 25|product grid|data:image|<svg|<script/);
  for (const name of ["color-scheme", "supported-color-schemes"])
    assert.equal(document.querySelector('meta[name="' + name + '"]')?.getAttribute("content"), "light only");
  assert.ok(html.includes("prefers-color-scheme:dark") && html.includes("[data-ogsc]"));
  for (const [i, p] of source.reefmas.products.entries()) {
    const row = document.querySelectorAll(".sg-item")[i];
    for (const a of row.querySelectorAll("a")) assert.equal(a.href, p.url);
    assert.ok(text.includes(p.url));
    for (const img of row.querySelectorAll("img")) {
      const url = new URL(img.src);
      assert.equal(url.origin + url.pathname, origin + "/api/marketing/snowglobe-photo");
      assert.equal(url.searchParams.get("discount"), ["45", "70", "50"][i]);
      assert.equal(url.searchParams.get("right"), i === 1 ? "1" : null);
      assert.equal(url.searchParams.get("image"), p.image);
    }
    assert.ok(!row.innerHTML.includes("DECKMYTANK"));
  }
  for (const img of document.querySelectorAll<HTMLImageElement>('img[src*="/reefmas-assets/"]')) {
    const file = new URL(img.src).pathname.split("/").at(-1)!;
    const res = await artwork(new Request(img.src), { params: Promise.resolve({ file }) });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type")!, /^image\/(jpeg|png)$/);
  }
  const footer = document.querySelector(".sg-footer")!;
  assert.match(footer.textContent!, /Corals Anonymous/);
  assert.deepEqual([...footer.querySelectorAll("a")].map(a => a.textContent), ["Shop WYSIWYG", "Shop Macroalgae", "Unsubscribe"]);
  assert.equal(footer.querySelector("a:last-child")?.getAttribute("href"), unsubscribe);
  assert.ok(text.includes(unsubscribe));
  source.reefmas.showPostalAddress = true;
  assert.match(send(source).html, /123 Ocean Avenue/);
  assert.match(send(source).text, /123 Ocean Avenue/);
  assert.throws(() => runWithMarketingBrand("macroalgae-farms", () => send(source)), /for Corals Anonymous/);
});
