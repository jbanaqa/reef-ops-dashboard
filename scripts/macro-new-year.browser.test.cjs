/* eslint-disable @typescript-eslint/no-require-imports */
// Only the editor bundle, local artwork and an in-memory campaign are reachable.
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { build } = require("esbuild");
const { chromium } = require("playwright");
const { GET } = require("tsx/cjs/api").require("../app/api/marketing/macro-holiday-assets/[file]/route.ts", __filename);

const origin = "https://farm-new-year.invalid";
const macro = "macroalgae-farms", corals = "corals-anonymous";
const key = "macro-new-year-2027", name = "New Year Sale 2027";
const picks = ["49716873462019", "47819126538499", "47833185812739"];
const moved = [picks[1], picks[0], picks[2]];
const button = (scope, name) => scope.getByRole("button", { name, exact: true });
const variant = url => new URL(url).searchParams.get("variant");
const address = "123 Ocean Avenue";
const data = {
  settings: { organizationName: "Macroalgae Farms", postalAddress: address, operations: {} },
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

async function verify(scope, width, expected = picks, stripped = false) {
  await scope.locator('a[href*="variant=' + expected[0] + '"] img').first().waitFor();
  const device = width === 640 && !stripped ? "desktop" : "mobile";
  // A resize can resolve before the browser switches the picture sources.
  await scope.locator("body").evaluate(async (_, mode) => {
    for (let i = 0; i < 120; i++) {
      if (Array.from(document.images).every(img => img.currentSrc.includes("-" + mode + "-"))) return;
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
  }, device);
  const layout = await scope.locator("body").evaluate(async body => {
    await Promise.all(Array.from(document.images, img => img.decode()));
    return {
      width: innerWidth, overflow: document.documentElement.scrollWidth - innerWidth,
      unsubscribe: !!body.querySelector('a[href="#unsubscribe"]')?.offsetWidth,
      images: Array.from(document.images, img => {
        const { left, right, top, width, height } = img.getBoundingClientRect();
        return { url: img.closest("a")?.href, src: img.currentSrc, left, right, top, width,
          distortion: Math.abs(height - width * img.naturalHeight / img.naturalWidth) };
      }),
    };
  });
  assert.equal(layout.width, width);
  assert.ok(layout.overflow <= 1 && layout.unsubscribe);
  const products = layout.images.filter(img => img.url?.includes("/products/"));
  assert.deepEqual(products.map(img => variant(img.url)), expected);
  const collections = layout.images.filter(img => /\/collections\/(corals|saltwater-fish|anemones|decorative-invertebrates)$/.test(img.url));
  assert.equal(new Set(collections.map(img => img.url)).size, 4);
  assert.equal(new Set(collections.map(img => img.top)).size, 2);
  assert.equal(layout.images.length, 16);
  for (const [i, img] of products.entries()) {
    const art = ["ribbon", "grass", "pom"][picks.indexOf(expected[i])];
    assert.ok(img.src.endsWith(art + (i === 1 ? "-right.jpg" : "-left.jpg")), img.src);
  }
  for (const img of layout.images) {
    assert.ok(img.src.includes("maf-ny27-v1-" + device + "-"), img.src);
    assert.ok(img.width > 0 && img.left >= -1 && img.right <= width + 1 && img.distortion <= 1, img.src);
  }
}

// A standalone document honors the inbox color scheme independently of the editor iframe.
async function checkColors(context, source) {
  const mail = await context.newPage();
  await mail.route(origin + "/mail", route => route.fulfill({ contentType: "text/html", body: source }));
  await mail.goto(origin + "/mail");
  const digest = async () => {
    let last;
    for (let i = 0; i < 5; i++) {
      const hash = createHash("sha256").update(await mail.screenshot({ fullPage: true })).digest("hex");
      if (hash === last) return hash;
      last = hash;
    }
    assert.fail("Responsive images did not settle.");
  };
  for (const width of [640, 390, 320]) {
    await mail.setViewportSize({ width, height: 800 });
    await mail.emulateMedia({ colorScheme: "light" });
    await verify(mail, width);
    const light = await digest();
    await mail.emulateMedia({ colorScheme: "dark" });
    await verify(mail, width);
    assert.equal(await digest(), light, "Dark mode changed the email at " + width);
  }
  await mail.evaluate(() => {
    document.querySelectorAll("style,source").forEach(node => node.remove());
    document.querySelectorAll("picture").forEach(p => p.replaceWith(...p.childNodes));
  });
  for (const width of [320, 640]) {
    await mail.setViewportSize({ width, height: 800 });
    await verify(mail, width, picks, true);
  }
  await mail.close();
}

(async () => {
  const bundle = await build({
    entryPoints: ["scripts/campaigns.browser.fixture.tsx"], bundle: true, write: false,
    outdir: "out", platform: "browser", jsx: "automatic", tsconfig: "scripts/tsconfig.marketing-tests.json",
    define: { "process.env.NODE_ENV": '"development"', "process.env": "{}" },
  });
  const browser = await chromium.launch({
    executablePath: process.env.MARKETING_TEST_BROWSER || "C:/Program Files/Google/Chrome/Application/chrome.exe",
  });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
    context.setDefaultTimeout(8000);
    const errors = [], saves = [];
    const page = await context.newPage();
    page.on("pageerror", error => errors.push(error.message));
    await context.route("**/*", async route => {
      const req = route.request(), { origin: host, pathname, searchParams } = new URL(req.url());
      if (req.method() === "GET" && host === origin) {
        if (pathname === "/") return route.fulfill({
          contentType: "text/html",
          body: '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>',
        });
        if (pathname === "/app.js" || pathname === "/app.css") return route.fulfill({
          contentType: pathname.endsWith(".js") ? "text/javascript" : "text/css",
          body: bundle.outputFiles.find(f => f.path.endsWith(pathname.endsWith(".js") ? ".js" : ".css")).text,
        });
        if (pathname === "/api/marketing" && !searchParams.has("view")) return route.fulfill({ json: data });
        if (pathname.startsWith("/api/marketing/macro-holiday-assets/")) {
          const file = pathname.split("/").pop();
          const response = await GET(new Request(req.url()), { params: Promise.resolve({ file }) });
          return route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) });
        }
      }
      if (req.method() === "GET" && req.resourceType() === "image" && [origin, "https://cdn.shopify.com"].includes(host))
        return route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"/>' });
      if (req.method() === "POST" && host === origin && pathname === "/api/marketing" &&
          searchParams.get("brand") === macro && req.postDataJSON().action === "save-campaign") {
        saves.push(req.postDataJSON());
        Object.assign(data.campaigns[0], saves.at(-1));
        return route.fulfill({ json: { id: "draft" } });
      }
      errors.push(req.method() + " " + req.url());
      return route.abort();
    });

    const picker = page.getByLabel("Start from a template");
    const option = picker.locator('option[value="' + key + '"]');
    const card = page.locator(".mk-template-card").filter({ hasText: name });
    const editor = page.getByRole("dialog", { name: "Email editor" });
    const preview = editor.frameLocator("iframe");
    const edit = button(page, "Edit email and preview");
    async function draft(brand) {
      await page.goto(origin + "/?brand=" + brand);
      await button(page, "Edit").click();
      await button(page, "2. Email").click();
      await picker.waitFor();
    }
    await page.goto(origin + "/?tab=templates&brand=" + corals);
    await page.locator(".mk-template-card").first().waitFor();
    assert.equal(await card.count(), 0);
    await draft(corals);
    assert.equal(await option.count(), 0);
    await draft(macro);
    assert.equal(await option.textContent(), name);
    await picker.selectOption(key);
    await edit.click();
    await verify(preview, 640);
    await checkColors(context, await editor.locator("iframe").getAttribute("srcdoc"));
    await button(editor, "Mobile").click();
    await verify(preview, 390);
    await button(editor, "Footer").click();
    const toggle = editor.getByLabel("Show business address in this email");
    assert.equal(await toggle.isChecked(), false);
    await toggle.check();
    await preview.getByText(address, { exact: false }).last().waitFor();
    await button(editor, "Products").click();
    const list = editor.getByRole("list", { name: "Selected products" });
    assert.equal(await list.getByRole("listitem").count(), 3);
    assert.equal(await list.getByRole("button", { name: /^(Replace|Edit labels|Remove) / }).count(), 0);
    await list.getByRole("button", { name: /^Move .* down$/ }).first().click();
    await button(editor, "Desktop").click();
    await verify(preview, 640, moved);
    await button(editor, "Save email").click();
    await editor.getByRole("status").filter({ hasText: "Email saved" }).waitFor();
    const saved = saves[0].content;
    assert.equal(saved.layout, "macro-new-year");
    assert.equal(saved.macroNewYear.showPostalAddress, true);
    assert.deepEqual(saved.macroNewYear.products.map(p => variant(p.url)), moved);
    await draft(macro);
    await edit.click();
    await verify(preview, 640, moved);
    await preview.getByText(address, { exact: false }).last().waitFor();
    await page.goto(origin + "/?tab=templates&brand=" + macro);
    await button(card, "Customize preset").click();
    await verify(preview, 640);
    assert.equal(saves.length, 1);
    assert.deepEqual(errors, []);
    console.log("Macro New Year passed brand isolation, light/dark pixels, fallback links, footer, reorder and draft round trip.");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
