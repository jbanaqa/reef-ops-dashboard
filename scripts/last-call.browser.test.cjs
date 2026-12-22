/* eslint-disable @typescript-eslint/no-require-imports */
// Exercise only a local fixture. Every network request is intercepted.
const assert = require("node:assert/strict");
const path = require("node:path");
const { build } = require("esbuild");
const { chromium } = require("playwright");
const picks = require("../lib/marketing/last-call-products.json");
const preset = "corals-reefmas-last-call";
const origin = "https://last-call.invalid";
const coral = "corals-anonymous";
const replacement = {
  id: "gid://shopify/ProductVariant/777", title: "Snow Cloves", variantLabel: "Two polyps", salePrice: "$12.50",
  url: "https://coralsanonymous.com/products/snow-cloves?variant=777", stockQuantity: 2,
  image: "https://cdn.shopify.com/s/files/1/0443/0689/0912/files/snow-cloves.jpg",
};
const draft = {
  id: "draft", name: "Winter draft", status: "DRAFT", subject: "Draft", audience: {},
  smartSendingHours: 16, recipientMode: "SEND_TIME", _count: { messages: 0 },
  content: { heading: "Draft", body: "Existing draft", template: "campaign-sale" },
};
const data = {
  settings: { organizationName: "Corals Anonymous", postalAddress: "123 Ocean Avenue", operations: {} },
  setup: { sendingEnabled: false, emailReady: true, migrationConfirmed: true },
  profiles: [], campaignTests: [], eventCounts: [], messageCounts: [],
  counts: { profiles: 0, mailable: 0, suppressions: 0 },
  resources: [{ id: "mailable", kind: "SEGMENT", key: "mailable", name: "Subscribers", data: {} }],
  campaigns: [draft],
};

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
    const errors = [], saves = [], queries = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
      const request = route.request();
      const url = new URL(request.url());
      const brand = url.searchParams.get("brand");
      if (request.method() === "GET") {
        const heading = url.pathname.match(/^\/api\/marketing\/reefmas-assets\/(last-call-(?:steals|more)-v1\.png)$/);
        if (url.origin === origin && heading)
          return route.fulfill({ contentType: "image/png", path: path.join(__dirname, "../public/reefmas", heading[1]) });
        if (request.resourceType() === "image" && (url.origin === origin || url.origin === "https://cdn.shopify.com"))
          return route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"/>' });
        if (request.resourceType() === "font") return route.abort();
        if (url.origin === origin) {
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
            if (url.searchParams.get("view") === "last-call-products") {
              queries.push([brand, url.searchParams.get("q")]);
              return route.fulfill({ json: { products: [replacement] } });
            }
            if (url.searchParams.has("campaignVisibility") && !url.searchParams.has("view"))
              return route.fulfill({ json: data });
          }
        }
      }
      if (url.origin === origin && url.pathname === "/api/marketing" && request.method() === "POST") {
        const body = request.postDataJSON();
        if (brand === coral && body.action === "save-campaign") {
          saves.push(body);
          Object.assign(draft, body);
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
    async function assertHeading(label) {
      // Fonts are blocked by the fixture. Use the real title PNG to catch
      // wrapping, clipping or horizontal overflow in both preview sizes.
      const image = preview.locator(".lc-grid-title").getByAltText(label, { exact: true });
      await image.waitFor();
      const fits = await image.evaluate(async img => {
        await img.decode();
        const title = img.closest(".lc-grid-title");
        const outer = title.getBoundingClientRect();
        const box = img.getBoundingClientRect();
        return getComputedStyle(title).whiteSpace === "nowrap" &&
          box.left >= 0 && box.right <= innerWidth + 1 && box.left >= outer.left - 1 &&
          box.right <= outer.right + 1 && box.height > 0 && box.width > box.height * 6 &&
          Math.abs(box.height - box.width * img.naturalHeight / img.naturalWidth) < 1;
      });
      assert.ok(fits, label + " must fit on one line without distortion");
    }
    async function assertPhotos(featured, gridItem, discount) {
      const photo = preview.locator('.lc-feature img[src^="' + featured.image + '"]');
      await photo.waitFor();
      const url = new URL(await photo.getAttribute("src"));
      assert.equal(url.searchParams.get("width"), "616");
      assert.equal(url.searchParams.get("height"), "616");
      assert.equal(url.searchParams.get("crop"), "center");
      const grid = preview.locator('.lc-pick img[src*="/api/marketing/last-call-photo?"]');
      assert.equal(await grid.count(), 5);
      const first = new URL(await grid.first().getAttribute("src"), origin);
      assert.equal(first.searchParams.get("image"), gridItem.image);
      assert.equal(first.searchParams.get("discount"), String(discount));
      assert.equal(first.searchParams.get("shape"), "grid");
      assert.equal(await preview.locator('img[src*=".gif" i], .lc-badge, .lc-salebar').count(), 0);
    }
    async function assertConsistentColors() {
      const body = preview.locator("body");
      const swatches = () => body.evaluate(el => {
        const colors = {};
        for (const selector of [".lc-paper", ".lc-band", ".lc-name", ".lc-price", ".lc-cta",
          ".lcf-offer", ".lcf-stub", ".lcf-code", ".lcf-gifts", ".lcf-footer"]) {
          const style = getComputedStyle(el.querySelector(selector));
          colors[selector] = [style.color, style.backgroundColor, style.backgroundImage];
        }
        return colors;
      });
      await page.emulateMedia({ colorScheme: "light" });
      const original = await swatches();
      assert.equal(original[".lc-paper"][1], "rgb(255, 245, 223)");
      await page.emulateMedia({ colorScheme: "dark" });
      assert.deepEqual(await swatches(), original, "System dark mode must preserve the original colors");
      await page.emulateMedia({ colorScheme: "light" });
      for (const attr of ["data-ogsc", "data-ogsb"]) {
        await body.evaluate((el, name) => el.setAttribute(name, ""), attr);
        assert.deepEqual(await swatches(), original, "Outlook must preserve the original colors");
        await body.evaluate((el, name) => el.removeAttribute(name), attr);
      }
    }
    async function openDraft(brand) {
      await page.goto(origin + "/?brand=" + brand);
      await button(page, "Edit").click();
      await button(page, "2. Email").click();
      await template.waitFor();
    }
    async function assertPreview() {
      await preview.locator('.lc-feature a[href="' + replacement.url + '"]').first().waitFor({ state: "attached" });
      await assertPhotos(replacement, picks[0], 60);
      assert.equal(await preview.locator(".lc-pick").count(), 5);
      const featured = await preview.locator(".lc-feature").textContent();
      assert.match(featured, /Snow Cloves/);
      assert.match(featured, /Only 2 left/);
      assert.doesNotMatch(featured, /Torch|Candy Cane|\$158\.99/);
      await assertHeading("More Reefmas finds");
      assert.match(await preview.locator(".lcf-footer").textContent(), /123 Ocean Avenue/);
    }

    const option = template.locator('option[value="' + preset + '"]');
    await openDraft("macroalgae-farms");
    assert.equal(await option.count(), 0);
    await openDraft(coral);
    assert.equal(await option.textContent(), "Last Call for Reefmas");
    await template.selectOption(preset);
    await button(page, "Edit email and preview").click();
    await assertPhotos(picks[0], picks[1], 25);
    await assertHeading("Reefmas steals under $50");
    await assertConsistentColors();
    await button(editor, "Mobile").click();
    await assertHeading("Reefmas steals under $50");
    await button(editor, "Desktop").click();
    await button(editor, "Products").click();
    assert.equal(await list.getByRole("button", { name: /^Replace / }).count(), 6);
    await button(list, "Move " + picks[0].title + " down").click();
    await button(list, "Replace " + picks[1].title).click();
    const field = editor.getByLabel("Find a Shopify product");
    await field.fill("cloves");
    await field.press("Enter");
    await button(editor, "Choose Snow Cloves · Two polyps").click();
    await button(editor, "Mobile").click();
    await assertPreview();
    await assertConsistentColors();
    await button(editor, "Save email").click();
    await editor.getByRole("status").filter({ hasText: "Email saved" }).waitFor();
    assert.equal(saves.length, 1);
    assert.deepEqual(queries, [[coral, "cloves"]]);
    const saved = saves[0].content.reefmas;
    assert.equal(saved.edition, "last-call");
    assert.deepEqual(saved.products, [replacement, picks[0], ...picks.slice(2)]);
    await openDraft(coral);
    await button(page, "Edit email and preview").click();
    await assertPreview();
    assert.deepEqual(errors, []);
    console.log("Last Call editor passed brand isolation, featured swap, photo discounts, palette consistency, save and reopen.");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
