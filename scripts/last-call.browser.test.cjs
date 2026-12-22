/* eslint-disable @typescript-eslint/no-require-imports */
// Exercise only a local fixture. Every network request is intercepted.
const assert = require("node:assert/strict");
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
    async function assertTorchPhoto(slot, height) {
      const photo = preview.locator(slot + ' img[src^="' + picks[0].image + '"]');
      await photo.waitFor();
      const url = new URL(await photo.getAttribute("src"));
      assert.equal(url.searchParams.get("width"), "616");
      assert.equal(url.searchParams.get("height"), height);
      assert.equal(url.searchParams.get("crop"), "center");
      assert.equal(await preview.locator('img[src*=".gif" i]').count(), 0);
    }
    async function openDraft(brand) {
      await page.goto(origin + "/?brand=" + brand);
      await button(page, "Edit").click();
      await button(page, "2. Email").click();
      await template.waitFor();
    }
    async function assertPreview() {
      await preview.locator('.lc-feature a[href="' + replacement.url + '"]').first().waitFor({ state: "attached" });
      await assertTorchPhoto(".lc-pick", "460");
      assert.equal(await preview.locator(".lc-pick").count(), 5);
      const featured = await preview.locator(".lc-feature").textContent();
      assert.match(featured, /Snow Cloves/);
      assert.match(featured, /Only 2 left/);
      assert.doesNotMatch(featured, /Torch|Candy Cane|\$158\.99/);
      assert.doesNotMatch(await preview.locator(".lc-grid-title").textContent(), /under \$50/i);
      assert.match(await preview.locator(".lcf-footer").textContent(), /123 Ocean Avenue/);
    }

    const option = template.locator('option[value="' + preset + '"]');
    await openDraft("macroalgae-farms");
    assert.equal(await option.count(), 0);
    await openDraft(coral);
    assert.equal(await option.textContent(), "Last Call for Reefmas");
    await template.selectOption(preset);
    await button(page, "Edit email and preview").click();
    await assertTorchPhoto(".lc-feature", "616");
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
    console.log("Last Call editor passed brand isolation, six replace controls, featured swap, static photos, save and reopen.");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
