import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { JSDOM } from "jsdom";
import { GET as asset } from "../app/api/marketing/macro-holiday-assets/[file]/route";
import { manualMacroHolidayProducts, resolveCampaignProductFeeds } from "../lib/marketing/campaign-product-feed";
import { runWithMarketingBrand } from "../lib/marketing/context";
import { emailBody } from "../lib/marketing/delivery";
import { validateFlow } from "../lib/marketing/flow-config";
import {
  MACRO_HOLIDAY_ALGAE, MACRO_HOLIDAY_HERO, MACRO_HOLIDAY_SALE, macroHolidayCampaignTemplate,
} from "../lib/marketing/macro-holiday";
import { content, render, type Content } from "../lib/marketing/rules";

const origin = "https://dashboard.example";
const unsubscribe = origin + "/unsubscribe?profile=1&token=preview";
const store = "https://www.macroalgaefarms.com";
const cdn = "https://cdn.shopify.com/s/files/1/0667/7151/7699/files/";
const preset = () => structuredClone(macroHolidayCampaignTemplate.content);

function fixtureEnv(t: TestContext, settings: Record<string, string>) {
  for (const [key, value] of Object.entries(settings)) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (old === undefined) delete process.env[key];
      else process.env[key] = old;
    });
  }
}

test("Macro holiday preserves both custom section titles, order and independent variant choices", async () => {
  const source = preset();
  const sections = source.macroHoliday.sections;
  assert.deepEqual(sections.map(s => s.title), ["Macroalgae favorites", "Complete Your Aquascape"]);
  assert.deepEqual(sections.map(s => s.products.map(p => p.title)), [
    ["Codium", "Pom Pom", "Emberweb"], ["Flying Flame", "Green Bubble Tip", "Black Brittle Star"],
  ]);
  sections[0].title = 'Snow & "Sea" <b>Specials</b>';
  sections[1].title = "On the sand";
  sections[0].products.reverse();
  sections[1].products[1] = {
    id: "new", title: "Snow <img> & stars", variantLabel: "1 < 2", salePrice: "$12.00",
    compareAtPrice: "$24.00", image: cdn + "new.jpg?v=7", url: store + "/products/new?variant=101",
  };
  const saved = content({ ...source, url: "https://other.example", campaignLayout: { sections: [] } });
  assert.equal(saved.url, MACRO_HOLIDAY_SALE);
  assert.equal(saved.campaignLayout, undefined);
  assert.deepEqual(content(JSON.parse(JSON.stringify(saved))), saved);
  assert.deepEqual(await resolveCampaignProductFeeds(saved), saved);
  assert.equal(preset().macroHoliday.sections[0].products[0].title, "Codium");
  const doc = new JSDOM(render(saved, unsubscribe, "", undefined, "Macroalgae Farms", undefined, origin)).window.document;
  assert.equal(doc.querySelectorAll(".mh-section").length, 2);
  for (const [index, row] of sections.entries()) {
    const section = doc.querySelectorAll(".mh-section")[index];
    assert.ok(section.querySelector(".mh-heading")?.textContent?.includes(row.title));
    const picks = section.querySelectorAll<HTMLAnchorElement>("a.mh-card");
    assert.equal(picks.length, 3);
    for (const [slot, product] of row.products.entries()) {
      const pick = picks[slot];
      const [name, variant, amounts] = [".mh-name", ".mh-variant", ".mh-prices"].map(selector =>
        section.querySelectorAll<HTMLAnchorElement>(selector)[slot]);
      for (const link of [pick, name, variant, amounts]) assert.equal(link.href, product.url);
      assert.equal(name.textContent, product.title);
      assert.equal(variant.textContent, product.variantLabel);
      const prices = amounts.textContent || "";
      assert.deepEqual(prices.match(/\$[\d,.]+/g), [product.salePrice, product.compareAtPrice].filter(Boolean));
      const photo = new URL(pick.querySelector<HTMLImageElement>("img.mh-photo")!.src);
      assert.equal(photo.pathname, new URL(product.image!).pathname);
      assert.equal(photo.searchParams.get("crop"), "center");
    }
  }
  assert.equal(doc.querySelectorAll(".mh-name img, .mh-heading b").length, 0);
  assert.doesNotMatch(doc.body.textContent!, /Green Bubble Tip|Complete Your Aquascape/);
});

test("Macro holiday rejects incomplete sections, duplicate products, external links and flow use", () => {
  const invalid = (change: (d: typeof macroHolidayCampaignTemplate.content.macroHoliday) => void) => {
    const source = preset();
    change(source.macroHoliday);
    assert.throws(() => content(source));
  };
  invalid(d => d.sections.pop());
  invalid(d => d.sections[1].products.pop());
  invalid(d => { d.sections[0].title = " "; });
  invalid(d => { d.sections[1].title = "a".repeat(61); });
  invalid(d => { d.sections[1].products[0] = { ...d.sections[0].products[1], id: "different",
    url: d.sections[0].products[1].url.split("?")[0] + "?variant=999" }; });
  invalid(d => { d.sections[0].products[0].url = MACRO_HOLIDAY_HERO.url; });
  invalid(d => { d.sections[0].products[0].url = "https://coralsanonymous.com/products/new?variant=6"; });
  invalid(d => { d.sections[0].products[0].url = store + "/products/new"; });
  invalid(d => { d.sections[1].products[0].image = "https://cdn.shopify.com.example.org/not-safe.jpg"; });
  invalid(d => { d.sections[1].products[0].image = "https://cdn.shopify.com/s/files/1/0443/0689/0912/files/other-store.jpg"; });
  assert.throws(() => validateFlow("b2b-welcome", { steps: [
    { minutes: 0, channel: "EMAIL", subject: "Test", content: preset() },
  ] }), /campaigns only/);
});

test("Macro holiday delivers linked artwork, live card text and recipient-specific footer only on Macro", t => {
  fixtureEnv(t, { MACROALGAE_APP_BASE_URL: origin });
  const body = (source: Content) => emailBody({
    id: "fixture", to: "staff@example.com", channel: "EMAIL", subject: "Preview", content: source, unsubscribe,
    branding: { footerConfigured: true, showPostalAddress: false, logo: "data:image/png;base64,YQ==" },
  }, "123 Ocean Avenue", "Macroalgae Farms");
  const source = preset();
  assert.throws(() => body(source), /Macroalgae Farms/);
  runWithMarketingBrand("macroalgae-farms", () => {
    source.macroHoliday.sections[0].title = "Red & gold";
    source.macroHoliday.sections[1].title = "More reef picks";
    const result = body(source);
    const doc = new JSDOM(result.html).window.document;
    assert.equal(result.attachments, undefined);
    assert.ok(Buffer.byteLength(result.html) < 90 * 1024);
    assert.doesNotMatch(result.html, /data:image|<script|<video|<iframe|forced-color-adjust\s*:\s*none/i);
    for (const name of ["color-scheme", "supported-color-schemes"]) {
      assert.equal(doc.querySelector('meta[name="' + name + '"]')?.getAttribute("content"), "light only");
    }
    assert.match(doc.body.style.colorScheme, /only light/);
    assert.match(result.html, /prefers-color-scheme:\s*dark/);
    assert.match(result.html, /data-ogsc/);
    assert.match(result.html, /data-ogsb/);
    const links = Array.from(doc.links, a => a.href);
    for (const url of [MACRO_HOLIDAY_ALGAE, MACRO_HOLIDAY_SALE, MACRO_HOLIDAY_HERO.url, unsubscribe]) {
      assert.ok(links.includes(url), url);
      assert.ok(result.text.includes(url), url);
    }
    assert.equal(links.filter(link => link === unsubscribe).length, 1);
    assert.ok(links.every(link => link === unsubscribe || new URL(link).origin === store));
    assert.match(result.text, /MERRYMACRO/);
    assert.doesNotMatch(result.text, /all seven picks/i);
    for (const { title, products } of source.macroHoliday.sections) {
      assert.ok(result.text.includes(title));
      for (const product of products) {
        assert.ok(links.includes(product.url));
        for (const field of [product.title, product.variantLabel, product.salePrice, product.url]) {
          assert.ok(field && result.text.includes(field), field);
        }
      }
    }
    assert.match(result.html, /123 Ocean Avenue/);
    assert.match(result.text, /123 Ocean Avenue/);
    source.macroHoliday.showPostalAddress = false;
    const hidden = body(source);
    assert.doesNotMatch(hidden.html + hidden.text, /123 Ocean Avenue/);
    assert.ok(hidden.text.includes(unsubscribe));
    delete source.macroHoliday.sections[1].products[0].image;
    assert.throws(() => body(source));
  });
});

test("Macro holiday artwork and fonts are served from an explicit public allowlist", async () => {
  const html = render(preset(), unsubscribe, "", undefined, "Macroalgae Farms", undefined, origin);
  const files = new Set([...html.matchAll(/\/api\/marketing\/macro-holiday-assets\/([\w.-]+)/g)].map(m => m[1]));
  assert.ok(files.size >= 10);
  const get = (file: string) => asset(new Request(origin), { params: Promise.resolve({ file }) });
  for (const file of files) {
    const response = await get(file);
    assert.equal(response.status, 200, file);
    assert.match(response.headers.get("content-type") || "", /^(image\/(jpeg|png)|font\/woff2)/);
    assert.ok((await response.arrayBuffer()).byteLength > 0, file);
  }
  for (const file of ["../package.json", "constructor", "__proto__"]) assert.equal((await get(file)).status, 404);
});

test("Holiday search offers each available Macro variant with its own photo and price", async t => {
  const domain = "macroalgaefarms-holiday-fixture.myshopify.com";
  fixtureEnv(t, { SPECIES_LIBRARY_SHOP_DOMAIN: domain, MACROALGAE_SHOPIFY_CLIENT_ID: "fixture",
    MACROALGAE_SHOPIFY_CLIENT_SECRET: "fixture-secret" });
  const variant = (id: number, title: string, price: string) => ({
    id: "gid://shopify/ProductVariant/" + id, title, price, availableForSale: true, compareAtPrice: null, image: null,
  });
  const product = {
    id: "gid://shopify/Product/1", title: "Red Gracilaria", handle: "gracilaria", onlineStoreUrl: store + "/products/gracilaria",
    featuredImage: { url: cdn + "red.jpg" }, variants: { nodes: [
      { ...variant(1, "Tiny", "3.00"), availableForSale: false },
      { ...variant(2, "Small", "7.59"), compareAtPrice: "9.99", image: { url: cdn + "small.jpg" } },
      variant(3, "Large", "12.59"),
    ] },
  };
  const queries: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(new URL(String(input)).hostname, domain);
    if (String(input).includes("/oauth/")) return Response.json({ access_token: "fixture", expires_in: 3600 });
    queries.push(JSON.parse(String(init?.body)).variables.query);
    return Response.json({ data: { products: { nodes: [product, { ...product, onlineStoreUrl: null },
      { ...product, handle: "no-image", featuredImage: null, variants: { nodes: [variant(4, "No image", "4.99")] } },
    ] } } });
  });
  await assert.rejects(manualMacroHolidayProducts("graci"), /Macroalgae Farms/);
  const results = await runWithMarketingBrand("macroalgae-farms", () => manualMacroHolidayProducts("Red Graci"));
  assert.deepEqual(queries, ["status:active AND title:Red* AND title:Graci*"]);
  assert.deepEqual(results.map(p => [p.variantLabel, p.url, p.image, p.salePrice, p.compareAtPrice]), [
    ["Small", product.onlineStoreUrl + "?variant=2", cdn + "small.jpg", "$7.59", "$9.99"],
    ["Large", product.onlineStoreUrl + "?variant=3", cdn + "red.jpg", "$12.59", undefined],
  ]);
});
