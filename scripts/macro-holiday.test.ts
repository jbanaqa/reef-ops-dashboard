import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { JSDOM } from "jsdom";
import { GET as asset } from "../app/api/marketing/macro-holiday-assets/[file]/route";
import { manualMacroHolidayProducts, resolveCampaignProductFeeds } from "../lib/marketing/campaign-product-feed";
import { runWithMarketingBrand } from "../lib/marketing/context";
import { emailBody } from "../lib/marketing/delivery";
import { validateFlow } from "../lib/marketing/flow-config";
import {
  MACRO_HOLIDAY_ALGAE, MACRO_HOLIDAY_HERO, MACRO_HOLIDAY_SALE, holidayDiscountPercent, macroHolidayCampaignTemplate,
} from "../lib/marketing/macro-holiday";
import { content, render, type Content } from "../lib/marketing/rules";

const origin = "https://dashboard.example";
const unsubscribe = origin + "/unsubscribe?profile=1&token=preview";
const store = "https://www.macroalgaefarms.com";
const cdn = "https://cdn.shopify.com/s/files/1/0667/7151/7699/files/";
const preset = () => structuredClone(macroHolidayCampaignTemplate.content);

function checkCollectionButton(doc: Document) {
  const buttons = doc.querySelectorAll<HTMLAnchorElement>("a.mh-shop");
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].href, MACRO_HOLIDAY_ALGAE);
  for (const size of ["desktop", "mobile"]) {
    const img = buttons[0].querySelector<HTMLImageElement>(".mh-shop-" + size);
    assert.equal(img?.alt, "Shop Macroalgae →");
    assert.equal(img?.src, origin + "/api/marketing/macro-holiday-assets/shop-" + size + "-v1.png");
  }
  const sections = doc.querySelectorAll(".mh-section");
  const prices = sections[0].querySelectorAll(".mh-prices");
  assert.ok(prices[prices.length - 1].compareDocumentPosition(buttons[0]) & doc.DOCUMENT_POSITION_FOLLOWING);
  assert.ok(buttons[0].compareDocumentPosition(sections[1]) & doc.DOCUMENT_POSITION_FOLLOWING);
}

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

test("Holiday discounts use the selected variant's prices, hiding unverifiable or rounded-zero savings", () => {
  const product = preset().macroHoliday.sections[0].products[0];
  const percent = (salePrice?: string, compareAtPrice?: string) =>
    holidayDiscountPercent({ ...product, salePrice, compareAtPrice });
  assert.equal(percent("$27.59", "$45.99"), 40);
  assert.equal(percent("$1,299.99", "$2,000.00"), 35);
  assert.equal(percent("$19.10", "$20.00"), 5);
  assert.equal(percent("$0.01", "$20.00"), 99);
  for (const [sale, regular] of [
    ["$19.95", "$20.00"], ["$17.00", "$17.00"], ["$19.00", "$17.00"], ["$0.00", "$17.00"],
    ["$4.00", "$0.00"], [undefined, "$9.99"], ["$12.50", undefined], ["$2 off", "$6.99"], ["$2.99", "N/A"],
  ]) assert.equal(percent(sale, regular), 0, String(sale) + " vs " + regular);
});

test("Existing Holiday Sale drafts keep their three favorites without silently adding products", () => {
  const source = preset();
  const favorites = source.macroHoliday.sections[0];
  favorites.products = favorites.products.slice(0, 3).reverse();
  favorites.title = "My original favorites";
  const saved = content(JSON.parse(JSON.stringify(source)));
  assert.deepEqual(saved.macroHoliday, source.macroHoliday);
  const doc = new JSDOM(render(saved, unsubscribe, "", undefined, "Macroalgae Farms", undefined, origin)).window.document;
  assert.equal(doc.querySelectorAll(".mh-card").length, 6);
  checkCollectionButton(doc);
  assert.deepEqual(Array.from(doc.querySelector(".mh-section")!.querySelectorAll<HTMLAnchorElement>(".mh-card"), a => a.href),
    favorites.products.map(p => p.url));
});

test("Only the old stock Flying Flame label is replaced when opening an existing Holiday Sale draft", () => {
  const source = preset();
  const picks = source.macroHoliday.sections[1].products;
  const scallop = picks[0];
  assert.equal(scallop.title, "Flying Flame Scallop");
  assert.equal(scallop.variantLabel, undefined);
  const old = { ...scallop, title: "Flying Flame", variantLabel: "Scallop · expert care" };
  picks[0] = old;
  const saved = content(source);
  assert.deepEqual(saved.macroHoliday?.sections[1].products[0], scallop);
  assert.deepEqual(content(saved), saved);
  const html = render(source, unsubscribe, "", undefined, "Macroalgae Farms", undefined, origin);
  assert.match(html, /Flying Flame Scallop/);
  assert.doesNotMatch(html, /expert care/);
  assert.equal(old.title, "Flying Flame", "Opening this draft must not mutate the stored object");
  const otherVariant = { ...old, id: "selected", url: store + "/products/flying-flame-scallop?variant=678" };
  const reordered = preset();
  reordered.macroHoliday.sections[0].products[4] = otherVariant;
  reordered.macroHoliday.sections[1].products[0] = preset().macroHoliday.sections[0].products[4];
  assert.deepEqual(content(reordered).macroHoliday?.sections[0].products[4], {
    ...scallop, id: otherVariant.id, url: otherVariant.url,
  });
  for (const custom of [
    { ...old, title: "Flame scallop" },
    { ...old, variantLabel: "Large" },
    { ...old, url: store + "/products/flying-flame-scallop-pair?variant=101" },
  ]) {
    picks[0] = custom;
    assert.deepEqual(content(source).macroHoliday?.sections[1].products[0], custom);
  }
});

test("Macro holiday preserves both custom section titles, order and independent variant choices", async () => {
  const source = preset();
  const sections = source.macroHoliday.sections;
  assert.deepEqual(sections.map(s => s.title), ["Macroalgae favorites", "Complete Your Aquascape"]);
  assert.deepEqual(sections.map(s => s.products.length), [6, 3]);
  assert.deepEqual(sections[0].products.map(p => p.title), ["Codium", "Pom Pom", "Emberweb", "Fire Silk", "Chaeto", "Red Coral"]);
  assert.deepEqual(sections[0].products.map(holidayDiscountPercent), [40, 40, 0, 40, 40, 40]);
  assert.deepEqual(sections[1].products.map(p => p.title), ["Flying Flame Scallop", "Green Bubble Tip", "Black Brittle Star"]);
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
  checkCollectionButton(doc);
  for (const [index, row] of sections.entries()) {
    const section = doc.querySelectorAll(".mh-section")[index];
    assert.ok(section.querySelector(".mh-heading")?.textContent?.includes(row.title));
    const picks = section.querySelectorAll<HTMLAnchorElement>("a.mh-card");
    assert.equal(picks.length, row.products.length);
    for (const [slot, product] of row.products.entries()) {
      const pick = picks[slot];
      const [name, variant, amounts] = [".mh-name", ".mh-variant", ".mh-prices"].map(selector =>
        section.querySelectorAll<HTMLAnchorElement>(selector)[slot]);
      for (const link of [pick, name, variant, amounts]) assert.equal(link.href, product.url);
      assert.equal(name.textContent, product.title);
      assert.equal(variant.textContent?.trim(), product.variantLabel ?? "");
      const percent = holidayDiscountPercent(product);
      assert.equal(pick.textContent?.trim(), "", "The badge should never be a separate line of HTML");
      assert.equal(pick.querySelector("img")?.alt, product.title + (percent ? " · " + percent + "% OFF" : ""));
      const prices = amounts.textContent || "";
      assert.deepEqual(prices.match(/\$[\d,.]+/g), [product.salePrice, product.compareAtPrice].filter(Boolean));
      const photo = new URL(pick.querySelector<HTMLImageElement>("img.mh-photo")!.src);
      if (percent) {
        assert.equal(photo.origin + photo.pathname, origin + "/api/marketing/macro-holiday-deal-photo");
        assert.equal(photo.searchParams.get("image"), product.image);
        assert.equal(photo.searchParams.get("discount"), String(percent));
      } else {
        assert.equal(photo.pathname, new URL(product.image!).pathname);
        assert.equal(photo.searchParams.get("crop"), "center");
      }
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
  invalid(d => d.sections[0].products.pop());
  invalid(d => d.sections[0].products.splice(4));
  invalid(d => d.sections[0].products.splice(2));
  invalid(d => {
    const products = d.sections[0].products;
    products.splice(3);
    products.push(products[0]);
  });
  invalid(d => { d.sections[0].products[5] = d.sections[0].products[1]; });
  invalid(d => { d.sections[1].products[1] = d.sections[0].products[4]; });
  invalid(d => { [d.sections[0].products, d.sections[1].products] = [d.sections[1].products, d.sections[0].products]; });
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
    const outgoing = body(source);
    const stripped = new JSDOM(outgoing.html.replace(/<head>[\s\S]*?<\/head>/, "")).window.document;
    checkCollectionButton(stripped);
    const headings = Array.from(stripped.querySelectorAll<HTMLImageElement>("h2.mh-heading img"));
    assert.deepEqual(headings.map(h => h.alt), ["Macroalgae favorites", "Complete Your Aquascape"]);
    assert.deepEqual(headings.map(h => h.src), ["favorites", "aquascape"].map(name =>
      origin + "/api/marketing/macro-holiday-assets/heading-" + name + "-v1.png"));
    assert.equal(stripped.querySelectorAll(".mh-discount").length, 0);
    const discounted = stripped.querySelectorAll<HTMLImageElement>('img.mh-photo[alt$="40% OFF"]');
    assert.equal(discounted.length, 8);
    for (const img of discounted) {
      assert.equal(img.src.split("?")[0], origin + "/api/marketing/macro-holiday-deal-photo");
      assert.equal(new URL(img.src).searchParams.get("discount"), "40");
    }
    for (const h of headings) assert.ok(outgoing.text.includes(h.alt));
    source.macroHoliday.sections[0].title = "Red & gold";
    source.macroHoliday.sections[1].title = "More reef picks";
    const result = body(source);
    const doc = new JSDOM(result.html).window.document;
    checkCollectionButton(doc);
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
    assert.doesNotMatch(result.text, /all seven picks|expert care|undefined/i);
    const [favorites, companions] = source.macroHoliday.sections;
    const lastPick = favorites.products[favorites.products.length - 1].url;
    const between = result.text.slice(result.text.indexOf(lastPick) + lastPick.length, result.text.indexOf(companions.title));
    assert.match(between, /shop macroalgae/i);
    assert.ok(between.includes(MACRO_HOLIDAY_ALGAE));
    for (const { title, products } of source.macroHoliday.sections) {
      assert.ok(result.text.includes(title));
      for (const product of products) {
        assert.ok(links.includes(product.url));
        const productLine = result.text.split("\n").find(line => line.includes(product.url)) || "";
        const percent = holidayDiscountPercent(product);
        assert.deepEqual(productLine.match(/\d+% OFF/g) || [], percent ? [percent + "% OFF"] : [], product.title);
        if (product.variantLabel) assert.ok(productLine.includes(product.variantLabel));
        for (const field of [product.title, product.salePrice, product.url]) {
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
