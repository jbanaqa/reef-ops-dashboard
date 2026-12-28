/* eslint-disable @typescript-eslint/no-require-imports */
// Browser-only editor fixture. All requests are intercepted, including the one in-memory save.
const assert = require("node:assert/strict");
const path = require("node:path");
const { build } = require("esbuild");
const { chromium } = require("playwright");

const origin = "https://new-year.invalid";
const corals = "corals-anonymous", macro = "macroalgae-farms";
const key = "corals-new-year-grand-sale-2027", name = "2027 New Year Grand Sale";
const initial = [
  [6, "45324768477410"], [1, "43125709668578"], [33, "46917914689762"],
  [44, "45062759809250"], [20, "44705355333858"], [71, "37949864247456"],
];
const moved = [initial[1], initial[0], ...initial.slice(2)];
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
    page.setDefaultTimeout(8000);
    const errors = [], saves = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
      const request = route.request(), url = new URL(request.url());
      if (request.method() === "GET") {
        const asset = url.pathname.match(/^\/api\/marketing\/reefmas-assets\/(ny27-v[12]-[a-z0-9-]+\.jpg)$/);
        if (url.origin === origin && asset)
          return route.fulfill({ contentType: "image/jpeg", path: path.join(__dirname, "../public/reefmas", asset[1]) });
        if (request.resourceType() === "image" && (url.origin === "https://cdn.shopify.com" || url.origin === origin))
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
          if (url.pathname === "/api/marketing" && url.searchParams.has("campaignVisibility") && !url.searchParams.has("view"))
            return route.fulfill({ json: data });
        }
      }
      if (url.origin === origin && url.pathname === "/api/marketing" && request.method() === "POST" &&
        url.searchParams.get("brand") === corals && request.postDataJSON().action === "save-campaign") {
        const body = request.postDataJSON();
        saves.push(body);
        Object.assign(data.campaigns[0], body);
        return route.fulfill({ json: { id: "draft" } });
      }
      errors.push(request.method() + " " + url.href);
      return route.abort();
    });

    const button = (scope, label) => scope.getByRole("button", { name: label, exact: true });
    const template = page.getByLabel("Start from a template");
    const option = template.locator('option[value="' + key + '"]');
    const editor = page.getByRole("dialog", { name: "Email editor" });
    const list = editor.getByRole("list", { name: "Selected products" });
    const preview = editor.frameLocator("iframe");
    const body = preview.locator("body");
    async function openDraft(brand) {
      await page.goto(origin + "/?brand=" + brand);
      await button(page, "Edit").click();
      await button(page, "2. Email").click();
      await template.waitFor();
    }
    async function checkGrid(width, expected, stripped = false) {
      await preview.locator('img[src$="ny27-v2-mobile-hero.jpg"]').waitFor();
      const result = await body.evaluate(async el => {
        const images = [...el.querySelectorAll("img")];
        await Promise.all(images.map(img => img.decode()));
        const cards = images.map(img => {
          const b = img.getBoundingClientRect();
          return {
            file: img.currentSrc.split("/").pop(), alt: img.alt, href: img.closest("a")?.href,
            width: b.width, left: b.left, right: b.right, top: b.top,
            distortion: Math.abs(b.height - b.width * img.naturalHeight / img.naturalWidth),
          };
        });
        const footer = el.querySelector('a[href="#unsubscribe"]');
        return {
          cards, width: innerWidth, overflow: document.documentElement.scrollWidth - innerWidth,
          color: footer && getComputedStyle(footer).color, animated: el.getAnimations({ subtree: true }).length,
        };
      });
      assert.equal(result.width, width);
      assert.ok(result.overflow <= 1);
      assert.equal(result.animated, 0);
      assert.equal(result.cards.length, 16);
      assert.ok(result.color, "Unsubscribe link in preview");
      const device = width < 480 || stripped ? "mobile" : "desktop";
      assert.equal(result.cards[0].file, "ny27-v2-" + device + "-hero.jpg");
      assert.match(result.cards[0].alt, /up to 80% off/i);
      for (const [i, image] of result.cards.entries()) {
        if (i > 0) assert.ok(image.file.startsWith("ny27-v1-" + device + "-"), image.file);
        assert.ok(image.alt && image.width > 0 && image.left >= -1 && image.right <= width + 1 && image.distortion < 1);
      }
      const products = result.cards.filter(img => img.href?.includes("/products/"));
      assert.equal(products.length, 6);
      for (const [i, [pick, variant]] of expected.entries()) {
        const img = products[i];
        assert.match(img.file, new RegExp("-pick" + pick + "(?:-slot[1-6])?\\.jpg$"));
        assert.equal(new URL(img.href).searchParams.get("variant"), variant);
        assert.match(img.alt, /(?:70|50|40)%/);
        assert.ok(Math.abs(img.width - width / 2) <= 1);
        if (i % 2) assert.equal(img.top, products[i - 1].top);
      }
      assert.equal(result.cards.filter(img => img.href === "https://coralsanonymous.com/collections/sale").length, 2);
      for (const img of result.cards.slice(9, 15)) {
        assert.match(img.href, /^https:\/\/coralsanonymous\.com\/collections\//);
        assert.ok(Math.abs(img.width - width / 3) <= 1);
      }
      return result;
    }
    async function checkModes(width) {
      await page.emulateMedia({ colorScheme: "light" });
      const light = await checkGrid(width, initial);
      await page.emulateMedia({ colorScheme: "dark" });
      assert.deepEqual(await checkGrid(width, initial), light);
      await page.emulateMedia({ colorScheme: "light" });
    }

    const card = page.locator(".mk-template-card").filter({ hasText: name });
    await page.goto(origin + "/?tab=templates&brand=" + macro);
    await page.locator(".mk-template-card").first().waitFor();
    assert.equal(await card.count(), 0);
    await openDraft(macro);
    assert.equal(await option.count(), 0);
    await openDraft(corals);
    assert.equal(await option.textContent(), name);
    await template.selectOption(key);
    await button(page, "Edit email and preview").click();
    await checkModes(618);
    await button(editor, "Mobile").click();
    const size = editor.getByLabel("Mobile preview width");
    for (const width of [390, 320, 414]) {
      await size.selectOption(String(width));
      await checkModes(width);
    }
    // Stripped head styles and unsupported picture markup must leave a usable fallback.
    await body.evaluate(el => {
      el.ownerDocument.querySelectorAll("style,source").forEach(node => node.remove());
      el.querySelectorAll("picture").forEach(picture => picture.replaceWith(...picture.childNodes));
    });
    await checkGrid(414, initial, true);
    await button(editor, "Footer").click();
    const address = editor.getByLabel("Show business address in this email");
    assert.ok(await address.isChecked());
    await preview.getByText(data.settings.postalAddress, { exact: false }).last().waitFor();
    await address.uncheck();
    await preview.getByText(data.settings.postalAddress, { exact: false }).last().waitFor({ state: "hidden" });
    await address.check();
    await preview.getByText(data.settings.postalAddress, { exact: false }).last().waitFor();
    await button(editor, "Products").click();
    await list.waitFor();
    assert.equal(await list.getByRole("listitem").count(), 6);
    assert.equal(await list.getByRole("button", { name: /^(Replace|Edit labels|Remove) / }).count(), 0);
    assert.equal(await list.locator("input,textarea").count(), 0);
    await list.getByRole("button", { name: /^Move .* down$/ }).first().click();
    await button(editor, "Desktop").click();
    await checkGrid(618, moved);
    await button(editor, "Save email").click();
    await editor.getByRole("status").filter({ hasText: "Email saved" }).waitFor();
    assert.equal(saves.length, 1);
    assert.match(saves[0].subject, /up to 80% off/i);
    const saved = saves[0].content;
    assert.equal(saved.layout, "reefmas");
    assert.equal(saved.reefmas.edition, "new-year-2027");
    assert.deepEqual(saved.reefmas.products.map(p => new URL(p.url).searchParams.get("variant")), moved.map(p => p[1]));
    await openDraft(corals);
    await button(page, "Edit email and preview").click();
    await checkGrid(618, moved);
    await page.goto(origin + "/?tab=templates&brand=" + corals);
    await button(card, "Customize preset").click();
    await checkGrid(618, initial);
    assert.equal(saves.length, 1);
    assert.deepEqual(errors, []);
    console.log("New Year preset passed brand isolation, light/dark previews, fallback, fixed cards, footer, reorder and draft round trip.");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
