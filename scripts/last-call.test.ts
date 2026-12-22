import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import sharp from "sharp";
import { GET as asset } from "../app/api/marketing/reefmas-assets/[file]/route";
import { runWithMarketingBrand } from "../lib/marketing/context";
import { emailBody } from "../lib/marketing/delivery";
import { content, render, type Content } from "../lib/marketing/rules";
import {
  lastCallCampaignTemplate, reefmasCampaignTemplate, REEFMAS_SALE, snowglobeCampaignTemplate,
} from "../lib/marketing/reefmas";

const origin = "https://dashboard.example";
const unsubscribe = "https://unsubscribe.example/u?profile=1&token=preview";
const address = "123 Ocean Avenue";
const torchGif = "last-call-torch-v1.gif";
const draft = () => structuredClone(lastCallCampaignTemplate.content);
const preview = (source: Content) => new JSDOM(render(source, unsubscribe, address)).window.document;

function assertPhoto(image: HTMLImageElement, original: string, height: number) {
  const url = new URL(image.src);
  assert.equal(url.searchParams.get("width"), "616");
  assert.equal(url.searchParams.get("height"), String(height));
  assert.equal(url.searchParams.get("crop"), "center");
  for (const key of ["width", "height", "crop"]) url.searchParams.delete(key);
  assert.equal(url.href, original);
}

test("Last Call uses saved Shopify photos through reorder, replacement and save", () => {
  const source = draft();
  const picks = source.reefmas.products;
  const torch = picks[0];
  assert.equal(torch.id, "gid://shopify/ProductVariant/36290478637216");
  assert.equal(content(source).reefmas?.edition, "last-call");
  const initial = preview(source);
  assert.match(initial.querySelector(".lc-grid-title")!.textContent!, /five reefmas finds under \$50/i);
  assertPhoto(initial.querySelector<HTMLImageElement>(".lc-feature img")!, torch.image!, 616);
  assert.doesNotMatch(initial.body.innerHTML, /\.gif\b/i);

  [picks[0], picks[5]] = [picks[5], picks[0]];
  const saved = content(source);
  assert.deepEqual(saved.reefmas, source.reefmas);
  assert.deepEqual(content(saved), saved);
  const moved = preview(saved);
  assert.doesNotMatch(moved.querySelector(".lc-grid-title")!.textContent!, /under \$50/i);
  const rows = moved.querySelectorAll(".lc-feature, .lc-pick");
  assert.equal(rows.length, 6);
  for (const [i, row] of rows.entries()) {
    const image = row.querySelector("img")!;
    assert.equal(image.closest("a")?.href, picks[i].url);
    assertPhoto(image, picks[i].image!, i === 0 || i === 5 ? 616 : 460);
  }
  assert.doesNotMatch(moved.body.innerHTML, /\.gif\b/i);

  // A different variant on the same Shopify product must not inherit the single-polyp offer.
  picks[5] = {
    id: "gid://shopify/ProductVariant/777", title: "Replacement <Torch> & friends",
    url: torch.url.split("?")[0] + "?variant=777", variantLabel: "Double polyp",
    image: "https://cdn.shopify.com/s/files/1/0443/0689/0912/files/new-torch.jpg",
    salePrice: "$50.00",
  };
  const replaced = preview(source);
  const last = replaced.querySelectorAll(".lc-pick")[4];
  const updatedImage = new URL(last.querySelector("img")!.src);
  assert.equal(updatedImage.origin + updatedImage.pathname, picks[5].image);
  assert.equal(last.querySelector("a")!.href, picks[5].url);
  assert.match(last.textContent!, /Replacement <Torch> & friends/);
  assert.doesNotMatch(last.textContent!, /Only 7|\$106|\$264\.99|\$158\.99/i);
  assert.doesNotMatch(replaced.querySelector(".lc-grid-title")!.textContent!, /under \$50/i);
  assert.ok(!replaced.body.innerHTML.includes(torchGif));
  picks[5].salePrice = "$49.99";
  assert.match(preview(source).querySelector(".lc-grid-title")!.textContent!, /under \$50/i);
  picks[5].id = torch.id;
  assert.throws(() => content(source), /matching Shopify variant/);
  picks[5].id = "gid://shopify/ProductVariant/777";
  picks[1] = picks[0];
  assert.throws(() => content(source), /six|different/i);
  for (const old of [reefmasCampaignTemplate, snowglobeCampaignTemplate])
    assert.ok(!preview(old.content).body.innerHTML.includes(torchGif));
});

test("Last Call sends sale CTA before deadline, accessible public assets, product links and a recipient footer", async t => {
  const old = process.env.APP_BASE_URL;
  process.env.APP_BASE_URL = origin;
  t.after(() => {
    if (old === undefined) delete process.env.APP_BASE_URL;
    else process.env.APP_BASE_URL = old;
  });

  const source = draft();
  const message = () => emailBody({
    id: "fixture", to: "preview@example.invalid", channel: "EMAIL", subject: lastCallCampaignTemplate.subject,
    content: source, unsubscribe,
  }, address, "Corals Anonymous");
  const { html, text, attachments } = message();
  const doc = new JSDOM(html).window.document;
  assert.equal(attachments, undefined);
  assert.ok(Buffer.byteLength(html) < 90 * 1024);
  assert.doesNotMatch(html, /<script|<video|<iframe|data:image|snowglobe-photo|reefmas-photo/i);
  // Gmail's inversion opt-out is a lowercase meta value. The CSS root and
  // media rules independently opt capable clients into the custom palette.
  for (const key of ["color-scheme", "supported-color-schemes"]) {
    const tags = doc.head.querySelectorAll(`meta[name="${key}"]`);
    assert.equal(tags.length, 1);
    assert.equal(tags[0].getAttribute("content"), "light only");
  }
  const css = [...doc.head.querySelectorAll("style")].map(s => s.textContent).join("\n");
  assert.ok(css.length < 16_384);
  assert.match(css, /:root\s*\{color-scheme:\s*light dark/);
  assert.match(css, /prefers-color-scheme:\s*dark/);
  assert.match(css, /\[data-ogsc\]/);
  assert.match(css, /\[data-ogsb\]/);
  // Under forced inversion a gradient can stay bright as its text turns
  // white. Only the transparent logo requires an always-dark backdrop.
  for (const selector of [".lc-band", ".lcf-offer", ".lcf-stub", ".lcf-cta", ".lc-cta", ".lc-sale"]) {
    const element = doc.querySelector<HTMLElement>(selector)!;
    assert.ok(element.style.backgroundColor && element.style.color, selector);
    assert.doesNotMatch(element.getAttribute("style")!, /gradient\(/, selector);
  }
  assert.match(doc.querySelector("img")!.closest("td")!.getAttribute("style")!, /linear-gradient/);
  const saleCTA = [...doc.links].find(a => /shop the reefmas sale/i.test(a.textContent!));
  assert.equal(saleCTA?.href, REEFMAS_SALE);
  const visible = doc.body.textContent!.replace(/\s+/g, " ");
  assert.match(visible, /shop the reefmas sale.*deals change after dec 25/i);
  assert.match(visible, /DECKMYTANK/);
  assert.ok(text.includes(REEFMAS_SALE));
  assert.ok(text.includes("DECKMYTANK"));
  for (const product of source.reefmas.products) {
    assert.ok(text.includes(product.url));
    assert.ok([...doc.links].some(anchor => anchor.href === product.url));
  }

  assert.doesNotMatch(html, /\.gif\b/i);
  assertPhoto(doc.querySelector<HTMLImageElement>(".lc-feature img")!, source.reefmas.products[0].image!, 616);
  for (const image of doc.images) {
    const url = new URL(image.src);
    if (!url.pathname.startsWith("/api/marketing/reefmas-assets/")) continue;
    assert.equal(url.origin, origin);
    const file = url.pathname.split("/").at(-1)!;
    const response = await asset(new Request(image.src), { params: Promise.resolve({ file }) });
    assert.equal(response.status, 200, file);
  }
  assert.ok(visible.includes(address) && text.includes(address));
  assert.ok([...doc.links].some(link => link.href === unsubscribe && /unsubscribe/i.test(link.textContent!)));
  assert.ok(text.includes(unsubscribe));
  source.reefmas.showPostalAddress = false;
  const compact = message();
  assert.ok(!(compact.html + compact.text).includes(address));
  assert.ok(compact.text.includes(unsubscribe));
  assert.throws(() => runWithMarketingBrand("macroalgae-farms", message), /for Corals Anonymous/);
});

test("Older Torch image URLs remain available to existing emails", async () => {
  const response = await asset(new Request(origin + "/api/marketing/reefmas-assets/" + torchGif), {
    params: Promise.resolve({ file: torchGif }),
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/gif");
  const meta = await sharp(Buffer.from(await response.arrayBuffer()), { animated: true }).metadata();
  assert.ok((meta.pages ?? 0) > 1);
  assert.equal(meta.loop, 0);
});
