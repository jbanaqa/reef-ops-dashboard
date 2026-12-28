import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import sharp from "sharp";
import { GET as asset } from "../app/api/marketing/reefmas-assets/[file]/route";
import { runWithMarketingBrand } from "../lib/marketing/context";
import { emailBody } from "../lib/marketing/delivery";
import { newYearCampaignTemplate as preset, REEFMAS_SALE } from "../lib/marketing/reefmas";
import { content, render } from "../lib/marketing/rules";

const origin = "https://dashboard.example";
const base = "/api/marketing/reefmas-assets/ny27-v1-";
const heroBase = "/api/marketing/reefmas-assets/ny27-v2-";
const unsubscribe = "https://unsubscribe.example/u?profile=1&token=recipient";
const address = "123 Ocean Avenue";
const draft = () => structuredClone(preset.content);

// Each JPEG carries its own name, prices and ribbon. The destination must follow
// that same variant even when the editor moves the card into another row.
const offers = [
  ["pick6", "45324768477410", "Starry Night", "70%", "$28.50", "$94.99"],
  ["pick1", "43125709668578", "Coco Worm", "70%", "$28.50", "$94.99"],
  ["pick33", "46917914689762", "Blue Hornet", "50%", "$30.00", "$59.99"],
  ["pick44", "45062759809250", "Neon Goniopora", "50%", "$15.00", "$29.99"],
  ["pick20", "44705355333858", "Ocellaris", "40%", "$20.99", "$34.99"],
  ["pick71", "37949864247456", "Neon Galaxy", "40%", "$23.99", "$39.99"],
] as const;

function slotArt(file: string, index: number) {
  return offers[index][0] === file ? file : file + "-slot" + (index + 1);
}

function checkCards(doc: Document, expected: readonly (typeof offers)[number][]) {
  const cards = [...doc.querySelectorAll<HTMLImageElement>('a[href*="/products/"] img')];
  assert.equal(cards.length, 6);
  for (const [i, card] of cards.entries()) {
    const [file, variant, ...details] = expected[i];
    const link = card.closest("a")!;
    const url = new URL(link.href);
    assert.equal(url.origin, "https://coralsanonymous.com");
    assert.deepEqual(url.searchParams.getAll("variant"), [variant]);
    const art = slotArt(file, i);
    assert.equal(new URL(card.src, origin).pathname, base + "mobile-" + art + ".jpg");
    assert.ok(link.innerHTML.includes(base + "desktop-" + art + ".jpg"));
    for (const detail of details) assert.ok(card.alt.includes(detail), card.alt + " missing " + detail);
    assert.doesNotMatch(link.textContent!, /%/);
  }
}

test("New Year saves a reordered grid without detaching cards from their Shopify variants", () => {
  assert.equal(preset.key, "corals-new-year-grand-sale-2027");
  assert.equal(preset.name, "2027 New Year Grand Sale");
  assert.match(preset.subject, /up to 80% off/i);
  assert.match(preset.content.body, /up to 80% off/i);
  const source = draft();
  assert.equal(source.layout, "reefmas");
  assert.equal(source.reefmas.edition, "new-year-2027");
  for (let shift = 0; shift < offers.length; shift++) {
    const picks = draft().reefmas.products;
    source.reefmas.products = [...picks.slice(shift), ...picks.slice(0, shift)];
    const saved = content(source);
    assert.deepEqual(content(saved), saved);
    assert.deepEqual(saved.reefmas?.products.map(p => p.id), source.reefmas.products.map(p => p.id));
    const doc = new JSDOM(render(saved, unsubscribe, address)).window.document;
    checkCards(doc, [...offers.slice(shift), ...offers.slice(0, shift)]);
  }
});

test("New Year rejects missing, duplicated, replaced and mismatched fixed artwork", () => {
  const missing = draft();
  missing.reefmas.products.pop();
  assert.throws(() => content(missing));
  const products = draft().reefmas.products;
  for (const change of [
    products[1], { title: "Other coral" }, { salePrice: "$1.00" }, { compareAtPrice: "$199" },
    { image: products[1].image }, { url: products[0].url.replace(offers[0][1], "777") },
    { id: "gid://shopify/ProductVariant/777" },
    { id: "gid://shopify/ProductVariant/777", url: "https://coralsanonymous.com/products/new?variant=777" },
  ]) {
    const source = draft();
    Object.assign(source.reefmas.products[0], change);
    assert.throws(() => content(source), JSON.stringify(change));
  }
});

test("Corals New Year delivery preserves the preview, sale and collection links, light palette and recipient footer", t => {
  const previous = process.env.APP_BASE_URL;
  process.env.APP_BASE_URL = origin;
  t.after(() => {
    if (previous === undefined) delete process.env.APP_BASE_URL;
    else process.env.APP_BASE_URL = previous;
  });
  const source = draft();
  source.preview = "Corals & fish <preview>";
  const message = () => emailBody({
    id: "fixture", to: "test@example.invalid", channel: "EMAIL", subject: preset.subject,
    content: source, unsubscribe,
  }, address, "Corals Anonymous");
  const { html, text, attachments } = message();
  const doc = new JSDOM(html).window.document;
  assert.equal(attachments, undefined);
  assert.ok(Buffer.byteLength(html) < 90 * 1024);
  assert.ok(doc.body.textContent!.includes(source.preview));
  assert.doesNotMatch(html, /<script|<video|<iframe|data:image|\.gif\b|animation:|position:\s*absolute|clip-path:/i);
  assert.doesNotMatch(doc.body.textContent + text, /prices shown|DECKMYTANK|Reefmas|Christmas|Black Friday|up to 70% off/i);
  for (const name of ["color-scheme", "supported-color-schemes"])
    assert.equal(doc.head.querySelector(`meta[name="${name}"]`)?.getAttribute("content"), "light only");
  assert.match(html, /color-scheme:\s*only light/i);
  assert.match(html, /prefers-color-scheme:\s*dark/i);
  assert.match(html, /\[data-ogsc\]/);
  assert.match(html, /\[data-ogsb\]/);
  assert.equal(doc.images.length, 16);
  for (const img of doc.images) {
    if (img !== doc.images[0]) assert.ok(img.src.startsWith(origin + base), img.src);
    assert.ok(img.alt.trim());
  }
  const sale = [...doc.images].filter(img => img.closest("a")?.href === REEFMAS_SALE);
  assert.equal(sale.length, 2);
  assert.match(sale[0].alt, /New Year Grand Sale.*up to 80% off/i);
  assert.equal(sale[0].src, origin + heroBase + "mobile-hero.jpg");
  assert.equal(sale[0].closest("picture")?.querySelector("source")?.srcset, origin + heroBase + "desktop-hero.jpg");
  assert.match(text, /New Year Grand Sale.*up to 80% off/i);
  assert.match(sale[1].alt, /shop the full sale/i);
  assert.ok(text.includes(REEFMAS_SALE));
  checkCards(doc, offers);
  for (const p of source.reefmas.products) {
    assert.ok(text.includes(p.url));
    for (const value of [p.title, p.salePrice!, p.compareAtPrice!]) assert.ok(text.includes(value), value);
  }
  for (const [key, slug] of Object.entries({
    corals: "all-corals", fish: "fish", inverts: "inverts", anemones: "anemones",
    macroalgae: "macroalgae-plants-and-sponges", wysiwyg: "wysiwyg",
  })) {
    const href = "https://coralsanonymous.com/collections/" + slug;
    assert.equal(doc.querySelector(`img[src$="-mobile-${key}.jpg"]`)?.closest("a")?.href, href);
    assert.ok(text.includes(href));
  }
  assert.ok(doc.body.textContent!.includes(address) && text.includes(address));
  assert.ok([...doc.links].some(a => a.href === unsubscribe && /unsubscribe/i.test(a.textContent!)));
  assert.ok(text.includes(unsubscribe));
  source.reefmas.showPostalAddress = false;
  const compact = message();
  assert.ok(!(compact.text + compact.html).includes(address));
  assert.ok(compact.text.includes(unsubscribe));
  assert.throws(() => runWithMarketingBrand("macroalgae-farms", message), /for Corals Anonymous/);

  // The scheduled campaign predates the hero correction. Its product cards
  // still advertise their own discounts, independently of the sale maximum.
  const scheduled = emailBody({
    id: "scheduled", to: "test@example.invalid", channel: "EMAIL",
    subject: "🎆 NEW YEAR GRAND SALE — Up to 80% OFF!",
    content: { ...draft(), body: "Up to 70% off. Shop six picks at $30 or less." }, unsubscribe,
  }, address, "Corals Anonymous");
  const stored = new JSDOM(scheduled.html).window.document;
  assert.equal(stored.images[0].src, sale[0].src);
  assert.equal(stored.images[0].alt, sale[0].alt);
  assert.match(scheduled.text, /up to 80% off/i);
  assert.doesNotMatch(scheduled.html + scheduled.text, /up to 70% off/i);
  checkCards(stored, offers);
});

test("The New Year asset route serves both static JPEG sets and rejects unknown filenames", async () => {
  const art = offers.flatMap(([name]) => offers.map((_, i) => slotArt(name, i)));
  const files = ["hero", ...art, "shop", "collections", "corals", "fish",
    "inverts", "anemones", "macroalgae", "wysiwyg", "wave"];
  const read = (file: string) => asset(new Request(origin + "/api/marketing/reefmas-assets/" + file),
    { params: Promise.resolve({ file }) });
  for (const device of ["mobile", "desktop"]) {
    const dimensions = new Map<string, string>();
    for (const name of [...files, "newHero"]) {
      const file = name === "newHero" ? `ny27-v2-${device}-hero.jpg` : `ny27-v1-${device}-${name}.jpg`;
      const response = await read(file);
      assert.equal(response.status, 200, file);
      assert.equal(response.headers.get("content-type"), "image/jpeg");
      const info = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
      assert.equal(info.format, "jpeg", file);
      assert.equal(info.pages ?? 1, 1);
      dimensions.set(name, info.width + "x" + info.height);
    }
    assert.equal(dimensions.get("newHero"), dimensions.get("hero"));
    for (const [i, [original]] of offers.entries())
      for (const [name] of offers)
        assert.equal(dimensions.get(slotArt(name, i)), dimensions.get(original), device + " " + name);
  }
  assert.equal((await read("ny27-v1-mobile-unknown.jpg")).status, 404);
  assert.equal((await read("ny27-v2-mobile-pick6.jpg")).status, 404);
});
