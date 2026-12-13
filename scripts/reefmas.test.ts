import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import sharp from "sharp";
import { GET as asset } from "../app/api/marketing/reefmas-assets/[file]/route";
import { emailBody } from "../lib/marketing/delivery";
import { runWithMarketingBrand } from "../lib/marketing/context";
import { validateFlow } from "../lib/marketing/flow-config";
import { content, render, type Content } from "../lib/marketing/rules";
import { reefmasCampaignTemplate, REEFMAS_BUNDLE, REEFMAS_SALE } from "../lib/marketing/reefmas";

const origin = "https://dashboard.example";
const unsubscribe = "https://unsubscribe.example/u?profile=1&token=preview";
const preset = () => structuredClone(reefmasCampaignTemplate.content);

test("Reefmas saves six independent variant-specific picks and escapes replacement text", () => {
  const source = preset();
  const replacement = {
    ...source.reefmas.products[1], title: 'New <reef> & "friends"', variantLabel: "1 & 2",
    id: "new", url: "https://coralsanonymous.com/products/new?variant=101",
    salePrice: "$12.00", compareAtPrice: "$24.00",
  };
  source.reefmas.products[0] = replacement;
  source.reefmas.products.reverse();
  const saved = content({ ...source, url: "https://example.org", hero: "ignore", campaignLayout: { sections: [] } });
  assert.equal(saved.url, REEFMAS_SALE);
  assert.equal(saved.hero, undefined);
  assert.equal(saved.campaignLayout, undefined);
  assert.deepEqual(saved.reefmas, source.reefmas);
  assert.deepEqual(content(saved), saved);
  assert.equal(preset().reefmas.products[0].title, "Red & White Coco Worm");
  const doc = new JSDOM(render(saved, "#unsubscribe", "")).window.document;
  const cards = doc.querySelectorAll(".rm-column");
  assert.equal(cards.length, 6);
  assert.equal(cards[5].querySelector(".rm-title")?.textContent, replacement.title);
  assert.equal(cards[5].querySelector(".rm-variant")?.textContent, replacement.variantLabel);
  assert.match(cards[5].querySelector(".rm-price")?.textContent || "", /\$12.00 \$24.00/);
  assert.ok(cards[5].querySelector("img")?.src.includes("discount=50&green=1"));
  for (const link of cards[5].querySelectorAll("a")) assert.equal(link.href, replacement.url);
  assert.doesNotMatch(doc.body.textContent || "", /Red & White Coco Worm/);
});

test("Reefmas rejects duplicate, incomplete, off-store and flow picks", () => {
  const source = preset();
  const picks = source.reefmas.products;
  picks[0] = picks[1];
  assert.throws(() => content(source), /six different/);
  picks.pop();
  assert.throws(() => content(source), /six different/);
  picks[0].url = "https://www.macroalgaefarms.com/products/other";
  assert.throws(() => content(source), /Corals Anonymous/);
  assert.throws(() => validateFlow("b2b-welcome", { steps: [{ minutes: 0, channel: "EMAIL", subject: "Test", content: preset() }] }), /campaigns only/);
});

test("Reefmas delivers public artwork, six linked products, text fallback and recipient unsubscribe only for Corals", t => {
  const previous = process.env.APP_BASE_URL;
  process.env.APP_BASE_URL = origin;
  t.after(() => {
    if (previous === undefined) delete process.env.APP_BASE_URL;
    else process.env.APP_BASE_URL = previous;
  });
  const send = (source: Content) => emailBody({
    id: "test", to: "staff@example.com", channel: "EMAIL", subject: "Preview", content: source, unsubscribe,
    branding: { footerConfigured: true, showPostalAddress: false, logo: "data:image/png;base64,YQ==" },
  }, "123 Ocean Avenue", "Corals Anonymous");
  const source = preset();
  const result = send(source);
  const doc = new JSDOM(result.html).window.document;
  // Gmail mobile requires the lowercase "only" keyword even when the email
  // declares no dark theme. Other clients may discard all styles in the head.
  for (const name of ["color-scheme", "supported-color-schemes"]) {
    assert.equal(doc.querySelector(`meta[name="${name}"]`)?.getAttribute("content"), "light only");
  }
  assert.match(doc.body.style.colorScheme, /only light/);
  assert.ok(doc.head.querySelector('meta[name="x-apple-disable-message-reformatting"]'));
  // Width hints must be safe even before the phone applies responsive CSS.
  for (const node of doc.querySelectorAll("table.rm-canvas,table.rm-paper,img")) {
    assert.equal(node.getAttribute("width"), "100%");
    assert.equal((node as HTMLElement).style.width, "100%");
  }
  assert.equal(doc.querySelector<HTMLElement>(".rm-paper")?.style.maxWidth, "680px");
  assert.doesNotMatch(result.html, /forced-color-adjust\s*:\s*none/i);
  for (const [selector, hex] of [[".rm-card", "#fffdf4"], [".rm-copy", "#fffdf4"], [".rm-footer", "#093929"]]) {
    for (const el of doc.querySelectorAll(selector)) {
      assert.equal(el.getAttribute("bgcolor"), hex);
      assert.ok(el.getAttribute("style")?.includes("background-color:" + hex));
    }
  }
  assert.equal(result.attachments, undefined);
  assert.ok(Buffer.byteLength(result.html) < 90 * 1024);
  assert.doesNotMatch(result.html, /data:image|<script|<video|<iframe/i);
  for (const img of doc.images) assert.ok(img.src.startsWith(origin + "/api/marketing/reefmas-"));
  assert.equal(doc.querySelectorAll('img[src$=".gif"]').length, 2);
  assert.equal(doc.querySelector('img[src$="bundle-desktop-v1.jpg"]')?.closest("a")?.href, REEFMAS_BUNDLE);
  assert.equal(doc.querySelector('img[src$="hero-mobile-v1.jpg"]')?.closest("a")?.href, REEFMAS_SALE);
  assert.equal(doc.querySelector('img[src$="shop-desktop-v1.png"]')?.closest("a")?.href, REEFMAS_SALE);
  assert.equal(doc.querySelector(".rm-footer a:last-of-type")?.getAttribute("href"), unsubscribe);
  assert.match(result.html, /123 Ocean Avenue/);
  assert.match(result.text, /123 Ocean Avenue/);
  assert.ok(result.text.includes(unsubscribe));
  assert.ok(result.text.includes(REEFMAS_BUNDLE));
  assert.match(result.text, /DECKMYTANK/);
  const cards = Array.from(doc.querySelectorAll(".rm-photo"));
  assert.deepEqual(cards.map(card => new URL(card.getAttribute("src")!).searchParams.get("discount")), ["70","50","70","50","35","60"]);
  for (const [i, product] of source.reefmas.products.entries()) {
    assert.equal(cards[i].closest("a")?.href, product.url);
    assert.ok(result.text.includes(product.url));
    assert.ok(result.text.includes(product.variantLabel!));
  }
  source.reefmas.showPostalAddress = false;
  const hidden = send(source);
  assert.doesNotMatch(hidden.html + hidden.text, /123 Ocean Avenue/);
  assert.throws(() => runWithMarketingBrand("macroalgae-farms", () => send(source)), /for Corals Anonymous/);
  delete source.reefmas.products[0].image;
  assert.throws(() => send(source), /photo and a price/);
});

test("both original Reefmas GIFs loop with 50 frames and serve without dashboard credentials", async () => {
  const get = (file: string) => asset(new Request(origin), { params: Promise.resolve({ file }) });
  for (const size of ["desktop", "mobile"]) {
    const response = await get("rewards-" + size + "-v1.gif");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/gif");
    const meta = await sharp(Buffer.from(await response.arrayBuffer()), { animated: true }).metadata();
    assert.equal(meta.pages, 50);
    assert.equal(meta.loop, 0);
    assert.equal(meta.delay?.reduce((a,b) => a+b, 0), 4800);
  }
  assert.equal((await get("../package.json")).status, 404);
});
