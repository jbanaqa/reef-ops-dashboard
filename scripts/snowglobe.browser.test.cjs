/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { build } = require("esbuild");
const { chromium } = require("playwright");

const preset = "Reefmas Best Sellers";
const key = "corals-reefmas-best-sellers";
const originals = ["Aussie Blue Duncan", "Red and White Coco Worm", "Rose Gold Branching Hammer"];
const corals = "corals-anonymous";
const macro = "macroalgae-farms";
const origin = "https://snowglobe.invalid";

function product(handle, title, id, variantLabel, salePrice) {
  return {
    id: "gid://shopify/ProductVariant/" + id, title, variantLabel, salePrice,
    image: `https://cdn.shopify.com/s/files/1/0443/0689/0912/files/${handle}-${id}.jpg`,
    url: `https://coralsanonymous.com/products/${handle}?variant=${id}`,
  };
}
const small = product("snow-cloves", "Snow Cloves", 101, "One polyp", "$12.00");
const large = { ...product("snow-cloves", "Snow Cloves", 102, "Two polyps", "$21.00"), compareAtPrice: "$30.00" };
const acan = product("rainbow-acan", "Rainbow Acan", 103, "Three heads", "$56.00");
const sponge = product("orange-sponge", "Orange Sponge", 104, "Small", "$17.50");

(async () => {
  const bundle = await build({
    entryPoints: ["scripts/campaigns.browser.fixture.tsx"],
    bundle: true, write: false, outdir: "out", platform: "browser", jsx: "automatic",
    tsconfig: "scripts/tsconfig.marketing-tests.json",
    define: { "process.env.NODE_ENV": '"development"', "process.env": "{}" },
  });
  const browser = await chromium.launch({
    executablePath: process.env.MARKETING_TEST_BROWSER || "C:/Program Files/Google/Chrome/Application/chrome.exe",
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
    page.setDefaultTimeout(7000);
    const errors = [], writes = [], searches = [];
    page.on("pageerror", error => errors.push(error.message));
    const data = {
      settings: { organizationName: "Corals Anonymous", postalAddress: "123 Ocean Avenue", operations: {} },
      setup: { sendingEnabled: false, emailReady: true, migrationConfirmed: true },
      profiles: [], campaignTests: [], eventCounts: [], messageCounts: [],
      counts: { profiles: 0, mailable: 0, suppressions: 0 },
      resources: [{ id: "mailable", kind: "SEGMENT", key: "mailable", name: "Subscribers", data: {} }],
      campaigns: [{
        id: "draft", name: "Winter draft", status: "DRAFT", subject: "Draft", audience: {},
        smartSendingHours: 16, recipientMode: "SEND_TIME", _count: { messages: 0 },
        content: { heading: "Draft", body: "Existing draft", template: "campaign-sale" },
      }],
    };
    // The fixture, thumbnails, catalog and save are all local. No live calls, including on failure.
    await page.route("**/*", route => {
      const request = route.request();
      const url = new URL(request.url());
      const brand = url.searchParams.get("brand");
      if (request.method() === "GET" && request.resourceType() === "image" &&
          (url.origin === "https://cdn.shopify.com" || (url.origin === origin &&
            (url.pathname.startsWith("/api/marketing/reefmas-assets/") || url.pathname === "/api/marketing/snowglobe-photo")))) {
        return route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="680" height="680"/>' });
      }
      if (request.resourceType() === "font") return route.abort();
      if (url.origin === origin && request.method() === "GET") {
        if (url.pathname === "/") return route.fulfill({
          contentType: "text/html",
          body: '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>',
        });
        if (url.pathname === "/app.js" || url.pathname === "/app.css") {
          const js = url.pathname.endsWith(".js");
          return route.fulfill({
            contentType: js ? "text/javascript" : "text/css",
            body: bundle.outputFiles.find(file => file.path.endsWith(js ? ".js" : ".css")).text,
          });
        }
        if (url.pathname === "/api/marketing") {
          if (url.searchParams.get("view") === "snowglobe-products") {
            searches.push([brand, url.searchParams.get("q")]);
            return route.fulfill({ json: { products: [small, large, acan, sponge] } });
          }
          if (url.searchParams.has("campaignVisibility") && !url.searchParams.has("view"))
            return route.fulfill({ json: data });
        }
      }
      if (url.origin === origin && url.pathname === "/api/marketing" && request.method() === "POST") {
        const body = request.postDataJSON();
        writes.push({ brand, ...body });
        if (brand === corals && body.action === "save-campaign") {
          Object.assign(data.campaigns[0], body);
          return route.fulfill({ json: { id: "draft" } });
        }
      }
      errors.push(request.method() + " " + url.href);
      return route.abort();
    });

    const button = (scope, name) => scope.getByRole("button", { name, exact: true });
    const template = page.getByLabel("Start from a template");
    const editor = page.getByRole("dialog", { name: "Email editor" });
    const list = editor.getByRole("list", { name: "Selected products" });
    const preview = editor.frameLocator("iframe");
    const titles = () => list.locator(":scope > li > .mk-bf-product-info > div > strong").allTextContents();
    async function openDraft(brand) {
      await page.goto(origin + "/?brand=" + brand);
      await button(page, "Edit").click();
      await button(page, "2. Email").click();
      await template.waitFor();
    }
    async function search(title, term) {
      await button(list, "Replace " + title).click();
      const input = editor.getByLabel("Find a Shopify product");
      await input.fill(term);
      await input.press("Enter");
      await editor.getByRole("list", { name: "Shopify search results" }).waitFor();
    }
    const choose = item => button(editor, `Choose ${item.title} · ${item.variantLabel}`).click();
    const expected = [large, sponge, acan];
    async function verifySelections() {
      assert.deepEqual(await titles(), expected.map(p => p.title));
      const rows = preview.locator(".sg-item");
      for (const [index, item] of expected.entries()) {
        const row = rows.nth(index);
        await row.locator('a[href="' + item.url + '"]').first().waitFor({ state: "attached" });
        const text = await row.textContent();
        assert.ok(text.includes(item.variantLabel));
        assert.ok(text.includes(item.salePrice));
        const photos = await row.locator('img[src*="/snowglobe-photo?"]').evaluateAll(images =>
          images.map(image => Object.fromEntries(new URL(image.src).searchParams)));
        assert.ok(photos.length);
        for (const photo of photos) {
          assert.equal(photo.image, item.image);
          assert.equal(photo.discount, item === large ? "30" : "0");
          assert.equal(photo.right, index === 1 ? "1" : undefined);
        }
      }
      assert.equal(await rows.count(), 3);
    }

    const card = page.locator(".mk-template-card").filter({ hasText: preset });
    await page.goto(origin + "/?tab=templates&brand=" + macro);
    await page.locator(".mk-template-card").first().waitFor();
    assert.equal(await card.count(), 0);
    await openDraft(macro);
    assert.equal(await template.locator('option[value="' + key + '"]').count(), 0);
    await openDraft(corals);
    assert.equal(await template.locator('option[value="' + key + '"]').textContent(), preset);
    assert.equal(await template.locator('option[value="corals-mega-reefmas"]').count(), 1);
    await template.selectOption(key);
    await button(page, "Edit email and preview").click();
    await button(editor, "Footer").click();
    const address = editor.getByLabel("Show business address in this email");
    assert.equal(await address.isChecked(), false);
    const footer = preview.locator(".sg-footer");
    await footer.waitFor();
    assert.deepEqual(await footer.locator("a").allTextContents(), ["Shop WYSIWYG", "Shop Macroalgae", "Unsubscribe"]);
    assert.match(await footer.textContent(), /Corals Anonymous/);
    assert.doesNotMatch(await footer.textContent(), /123 Ocean Avenue|DECKMYTANK|Dec 25/);
    await address.check();
    await footer.getByText(data.settings.postalAddress).waitFor();
    await address.uncheck();
    await footer.getByText(data.settings.postalAddress).waitFor({ state: "hidden" });

    await button(editor, "Products").click();
    await editor.getByRole("heading", { name: preset }).waitFor();
    assert.deepEqual(await titles(), originals);
    await search(originals[0], "cloves");
    await choose(small);
    // Allow a size change in the same slot, never the same product in a second slot.
    await search(small.title, "cloves");
    assert.ok(await button(editor, small.title + " is selected").isDisabled());
    await choose(large);
    await search(originals[1], "acan");
    const duplicates = button(editor, large.title + " is selected");
    assert.deepEqual(await duplicates.evaluateAll(items => items.map(item => item.disabled)), [true, true]);
    await choose(acan);
    await search(originals[2], "sponge");
    await choose(sponge);
    assert.deepEqual(searches, ["cloves", "cloves", "acan", "sponge"].map(term => [corals, term]));
    await button(list, "Move " + sponge.title + " up").click();
    await button(editor, "Mobile").click();
    await verifySelections();
    await button(editor, "Save email").click();
    await editor.getByRole("status").filter({ hasText: "Email saved" }).waitFor();
    assert.equal(writes.length, 1);
    assert.equal(writes[0].brand, corals);
    assert.equal(writes[0].content.layout, "reefmas");
    assert.equal(writes[0].content.reefmas.edition, "snowglobe");
    assert.equal(writes[0].content.reefmas.showPostalAddress, false);
    assert.deepEqual(writes[0].content.reefmas.products, expected);

    await openDraft(corals);
    await button(page, "Edit email and preview").click();
    await button(editor, "Edit " + preset).click();
    await verifySelections();
    await page.goto(origin + "/?tab=templates&brand=" + corals);
    await button(card, "Customize preset").click();
    await button(editor, "Products").click();
    assert.deepEqual(await titles(), originals);
    assert.deepEqual(writes.map(write => write.action), ["save-campaign"]);
    assert.deepEqual(errors, []);
    console.log("Reefmas Best Sellers preset, brand, variant replacements, reordering, draft reopening and footer passed.");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
