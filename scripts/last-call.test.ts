import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import sharp from "sharp";
import { GET as asset } from "../app/api/marketing/reefmas-assets/[file]/route";
import { runWithMarketingBrand } from "../lib/marketing/context";
import { emailBody } from "../lib/marketing/delivery";
import { content, render, type CampaignEmailProduct, type Content } from "../lib/marketing/rules";
import {
  lastCallCampaignTemplate, reefmasCampaignTemplate, REEFMAS_SALE, snowglobeCampaignTemplate,
} from "../lib/marketing/reefmas";

const origin = "https://dashboard.example";
const unsubscribe = "https://unsubscribe.example/u?profile=1&token=preview";
const address = "123 Ocean Avenue";
const torchGif = "last-call-torch-v1.gif";
const draft = () => structuredClone(lastCallCampaignTemplate.content);
const preview = (source: Content) => new JSDOM(render(source, unsubscribe, address)).window.document;

function assertHeading(doc: Document, underFifty: boolean) {
  const heading = doc.querySelector<HTMLElement>('.lc-grid-title[role="heading"][aria-level="2"]')!;
  assert.ok(heading);
  assert.equal(heading.style.whiteSpace, "nowrap");
  assert.equal(heading.textContent!.trim(), "");
  assert.equal(heading.querySelectorAll("img").length, 1);
  const image = heading.querySelector("img")!;
  assert.equal(image.style.whiteSpace, "nowrap");
  assert.equal(image.style.maxHeight, "54px");
  assert.equal(image.alt, underFifty ? "Reefmas steals under $50" : "More Reefmas finds");
  const file = underFifty ? "last-call-steals-v1.png" : "last-call-more-v1.png";
  assert.equal(new URL(image.src, origin).pathname, "/api/marketing/reefmas-assets/" + file);
}

function assertFeature(image: HTMLImageElement, original: string) {
  const url = new URL(image.src);
  assert.equal(url.searchParams.get("width"), "616");
  assert.equal(url.searchParams.get("height"), "616");
  assert.equal(url.searchParams.get("crop"), "center");
  for (const key of ["width", "height", "crop"]) url.searchParams.delete(key);
  assert.equal(url.href, original);
}

function assertGrid(doc: Document, picks: CampaignEmailProduct[], discounts: number[], delivered = false) {
  const images = [...doc.querySelectorAll<HTMLImageElement>(".lc-pick img")];
  assert.equal(images.length, 5);
  assert.equal(doc.querySelector(".lc-badge"), null);
  for (const [i, image] of images.entries()) {
    const product = picks[i + 1];
    const url = delivered ? new URL(image.src) : new URL(image.src, origin);
    assert.equal(url.origin + url.pathname, origin + "/api/marketing/last-call-photo");
    assert.equal(url.searchParams.get("image"), product.image);
    assert.equal(url.searchParams.get("discount"), String(discounts[i]));
    assert.equal(url.searchParams.get("shape"), i === 4 ? "square" : "grid");
    assert.equal(image.alt, product.title + (discounts[i] ? " · " + discounts[i] + "% off" : ""));
    assert.equal(image.closest("a")?.href, product.url);
    assert.doesNotMatch(image.closest("a")!.textContent!, /save\s*\$|\d+%\s*off/i);
  }
}

test("Last Call uses saved Shopify photos through reorder, replacement and save", () => {
  const source = draft();
  const picks = source.reefmas.products;
  const torch = picks[0];
  assert.equal(torch.id, "gid://shopify/ProductVariant/36290478637216");
  assert.equal(content(source).reefmas?.edition, "last-call");
  const initial = preview(source);
  assertHeading(initial, true);
  assertFeature(initial.querySelector<HTMLImageElement>(".lc-feature img")!, torch.image!);
  assertGrid(initial, picks, [25, 50, 50, 45, 70]);
  assert.doesNotMatch(initial.body.innerHTML, /\.gif\b/i);

  [picks[0], picks[5]] = [picks[5], picks[0]];
  const saved = content(source);
  assert.deepEqual(saved.reefmas, source.reefmas);
  assert.deepEqual(content(saved), saved);
  const moved = preview(saved);
  assertHeading(moved, false);
  const feature = moved.querySelector<HTMLImageElement>(".lc-feature img")!;
  assert.equal(feature.closest("a")?.href, picks[0].url);
  assertFeature(feature, picks[0].image!);
  assertGrid(moved, picks, [25, 50, 50, 45, 60]);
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
  assertGrid(replaced, picks, [25, 50, 50, 45, 0]);
  assert.equal(last.querySelector("a")!.href, picks[5].url);
  assert.match(last.textContent!, /Replacement <Torch> & friends/);
  assert.doesNotMatch(last.textContent!, /Only 7|\$106|\$264\.99|\$158\.99/i);
  assertHeading(replaced, false);
  assert.ok(!replaced.body.innerHTML.includes(torchGif));
  picks[5].salePrice = "$49.99";
  assertHeading(preview(source), true);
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
  // Gmail's lowercase metadata and the CSS root request one palette.
  for (const key of ["color-scheme", "supported-color-schemes"]) {
    const tags = doc.head.querySelectorAll(`meta[name="${key}"]`);
    assert.equal(tags.length, 1);
    assert.equal(tags[0].getAttribute("content"), "light only");
  }
  const css = [...doc.head.querySelectorAll("style")].map(s => s.textContent).join("\n");
  assert.ok(css.length < 16_384);
  assert.match(css, /:root\s*\{color-scheme:\s*only light/);
  assert.match(css, /prefers-color-scheme:\s*dark/);
  assert.match(css, /\[data-ogsc\]/);
  assert.match(css, /\[data-ogsb\]/);
  // Under forced inversion a gradient can stay bright as its text turns
  // white. Only the transparent logo requires an always-dark backdrop.
  for (const selector of [".lc-band", ".lcf-cta", ".lc-cta"]) {
    const element = doc.querySelector<HTMLElement>(selector)!;
    assert.ok(element.style.backgroundColor && element.style.color, selector);
    assert.doesNotMatch(element.getAttribute("style")!, /gradient\(/, selector);
  }
  assert.match(doc.querySelector("img")!.closest("td")!.getAttribute("style")!, /linear-gradient/);
  const banner = doc.querySelector<HTMLImageElement>('img[src$="/last-call-hero-v2.jpg"]')!;
  assert.equal(banner.alt, "Last Call for Reefmas. Shop the Reefmas sale");
  assert.equal(banner.closest("a")?.href, REEFMAS_SALE);
  assert.equal(doc.querySelector(".lc-salebar, .lc-sale"), null);
  assert.match(banner.closest("tr")!.nextElementSibling!.textContent!, /deals change after dec 25/i);
  const visible = doc.body.textContent!.replace(/\s+/g, " ");
  const ticket = doc.querySelector("table.lcf-ticket")!;
  assert.equal(ticket.querySelector(".lcf-code")!.textContent, "DECKMYTANK");
  assert.match(ticket.querySelector(".lcf-offer")!.textContent!, /20%/);
  assert.match(ticket.querySelector(".lcf-stub")!.textContent!, /Use code/i);
  // Clients that remove shadows must still have a visible edge and perforation.
  const edges = [...ticket.querySelectorAll("[style]")].map(el => el.getAttribute("style")!).join(";");
  assert.match(edges, /border[-\w]*:[^;]*dashed/);
  assert.match(edges, /border[-\w]*:[^;]*solid/);
  assert.ok(text.includes("Shop the Reefmas sale " + REEFMAS_SALE));
  assertHeading(doc, true);
  assert.match(text, /Reefmas steals under \$50/i);
  assert.ok(text.includes("DECKMYTANK"));
  for (const product of source.reefmas.products) {
    assert.ok(text.includes(product.url));
    assert.ok([...doc.links].some(anchor => anchor.href === product.url));
  }

  assert.doesNotMatch(html, /\.gif\b/i);
  assertFeature(doc.querySelector<HTMLImageElement>(".lc-feature img")!, source.reefmas.products[0].image!);
  assertGrid(doc, source.reefmas.products, [25, 50, 50, 45, 70], true);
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
  source.reefmas.products[1].salePrice = "$50.00";
  const fallback = message();
  assertHeading(new JSDOM(fallback.html).window.document, false);
  assert.match(fallback.text, /More Reefmas finds/i);
  assert.doesNotMatch(fallback.text, /under \$50/i);
  assert.throws(() => runWithMarketingBrand("macroalgae-farms", message), /for Corals Anonymous/);
});

test("Both Last Call headings are served as wide, single-line PNGs", async () => {
  for (const file of ["last-call-steals-v1.png", "last-call-more-v1.png"]) {
    const response = await asset(new Request(origin + "/api/marketing/reefmas-assets/" + file), {
      params: Promise.resolve({ file }),
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/png");
    const { format, width, height } = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
    assert.equal(format, "png");
    assert.ok(width > 6 * height, file);
  }
});

test("Older banner and Torch image URLs remain available to existing emails", async () => {
  const file = "last-call-hero-v1.jpg";
  const banner = await asset(new Request(origin + "/api/marketing/reefmas-assets/" + file), {
    params: Promise.resolve({ file }),
  });
  assert.equal(banner.status, 200);
  assert.equal(banner.headers.get("content-type"), "image/jpeg");
  const response = await asset(new Request(origin + "/api/marketing/reefmas-assets/" + torchGif), {
    params: Promise.resolve({ file: torchGif }),
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/gif");
  const meta = await sharp(Buffer.from(await response.arrayBuffer()), { animated: true }).metadata();
  assert.ok((meta.pages ?? 0) > 1);
  assert.equal(meta.loop, 0);
});
