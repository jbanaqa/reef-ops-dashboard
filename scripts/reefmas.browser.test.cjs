/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { build } = require("esbuild");
const { chromium } = require("playwright");
const picks = require("../lib/marketing/reefmas-products.json");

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
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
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
        id: "draft", name: "Reefmas draft", status: "DRAFT", subject: "Draft", audience: {},
        smartSendingHours: 16, recipientMode: "SEND_TIME", _count: { messages: 0 },
        content: { heading: "Draft", body: "Existing draft", template: "campaign-sale" },
      }],
    };
    const replacement = {
      id: "shopify-101", title: "Snowflake Cloves", variantLabel: "Three polyps",
      image: "https://cdn.shopify.com/s/files/1/0443/0689/0912/files/snow.jpg",
      url: "https://coralsanonymous.com/products/snowflake-cloves?variant=101",
      salePrice: "$22.00", compareAtPrice: "$66.00",
    };
    const origin = "https://reefmas.invalid";
    let hold;
    const pending = new Promise(resolve => { hold = resolve; });
    await page.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/") return route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>',
      });
      if (["/app.js", "/app.css"].includes(url.pathname)) {
        const js = url.pathname.endsWith(".js");
        return route.fulfill({
          contentType: js ? "text/javascript" : "text/css",
          body: bundle.outputFiles.find(file => file.path.endsWith(js ? ".js" : ".css")).text,
        });
      }
      if (url.pathname !== "/api/marketing") return route.abort();
      if (request.method() === "POST") {
        const body = request.postDataJSON();
        writes.push(body);
        if (body.action === "save-campaign") Object.assign(data.campaigns[0], body);
        return route.fulfill({ json: { id: "draft" } });
      }
      if (url.searchParams.get("view") === "reefmas-products") {
        searches.push(url.searchParams.get("brand"));
        if (url.searchParams.get("q") === "late") { hold(route); return; }
        const duplicate = { ...picks[0], id: "alternate-id", url: picks[0].url.split("?")[0] };
        return route.fulfill({ json: { products: [duplicate, replacement] } });
      }
      return route.fulfill({ json: data });
    });
    const button = (scope, name) => scope.getByRole("button", { name, exact: true });
    const openDraft = async brand => {
      await page.goto(origin + "/?brand=" + brand);
      await button(page, "Edit").click();
      await button(page, "2. Email").click();
    };
    const template = page.getByLabel("Start from a template");
    const editor = page.getByRole("dialog", { name: "Email editor" });
    const preview = editor.frameLocator("iframe");
    const list = editor.getByRole("list", { name: "Selected products" });
    const currentTitles = () => list.locator(":scope > li > .mk-bf-product-info > div > strong").allTextContents();
    async function verifyColors() {
      const readColors = (simulateOutlook = false) => preview.locator("body").evaluate((body, outlook) => {
        // Simulate inline recoloring both on the element and below a marked
        // ancestor. Ordinary browser dark mode alone does not exercise Outlook.
        const targets = [
          [".rm-card", "background-color"], [".rm-copy", "background-color"],
          [".rm-product", "color"], [".rm-variant", "color"], [".rm-price", "color"],
          [".rm-original", "color"], [".rm-shop", "color"], [".rm-footer", "background-color"],
          [".rm-name", "color"], [".rm-nav", "color"], [".rm-address", "color"],
        ];
        return targets.flatMap(([selector, prop]) => Array.from(body.querySelectorAll(selector), (el, i) => {
          const before = el.style.cssText;
          const marked = i % 2 ? el.parentElement : el;
          const attr = prop === "color" ? "data-ogsc" : "data-ogsb";
          if (outlook) {
            marked.setAttribute(attr, getComputedStyle(el).getPropertyValue(prop));
            el.style.setProperty(prop, "#333333");
          }
          const color = getComputedStyle(el).getPropertyValue(prop);
          if (outlook) {
            el.style.cssText = before;
            marked.removeAttribute(attr);
          }
          return [selector, color];
        }));
      }, simulateOutlook);
      await page.emulateMedia({ colorScheme: "light" });
      const light = await readColors();
      assert.equal(light.filter(([s]) => s === ".rm-product").length, 6);
      assert.equal(light.filter(([s]) => s === ".rm-nav").length, 2);
      assert.deepEqual(await readColors(true), light);
      await page.emulateMedia({ colorScheme: "dark" });
      assert.deepEqual(await readColors(), light);
      await page.emulateMedia({ colorScheme: "light" });
    }
    async function verifyGrid(width, columns, expected) {
      assert.equal(await editor.locator("iframe").evaluate(frame => frame.clientWidth), width);
      const rows = await preview.locator(".rm-column").evaluateAll(cards => cards.map(card => ({
        top: Math.round(card.getBoundingClientRect().top),
        name: card.querySelector(".rm-title a").textContent,
        link: card.querySelector(".rm-title a").href,
      })));
      assert.deepEqual(rows.map(row => row.name), expected.map(item => item.title));
      assert.deepEqual(rows.map(row => row.link), expected.map(item => item.url));
      assert.equal(rows.filter(row => row.top === rows[0].top).length, columns);
      const reward = preview.locator('img[src*="rewards-"][src$=".gif"]');
      const active = await reward.evaluateAll(images => images.filter(item => getComputedStyle(item).display !== "none").map(item => item.src));
      assert.equal(active.length, 1);
      assert.ok(active[0].includes(columns === 3 ? "rewards-desktop-" : "rewards-mobile-"));
      await verifyColors();
    }
    async function verifyReadingPane() {
      const html = await editor.locator("iframe").getAttribute("srcdoc");
      const reader = await browser.newPage();
      await reader.route("**/*", route => route.abort());
      try {
        await reader.setContent(html);
        // Simulate a reader wrapping the message, as well as rewriting the
        // fluid table widths. The email must fit *inside* that pane.
        await reader.evaluate(() => {
          const message = document.createElement("div");
          message.className = document.body.className;
          message.style.cssText = "margin:8px;padding:8px;width:275px";
          message.append(...document.body.childNodes);
          const pane = document.createElement("div");
          pane.style.padding = "0 16px";
          pane.append(document.createElement("u"), message);
          document.body.className = "";
          document.body.append(pane);
          for (const table of message.querySelectorAll("table.rm-canvas,table.rm-paper")) {
            table.style.width = "275px";
          }
        });
        for (const width of [320, 375, 390, 430]) {
          await reader.setViewportSize({ width, height: 860 });
          const bounds = await reader.evaluate(() => {
            const edges = el => {
              const box = el.getBoundingClientRect();
              return [Math.round(box.left), Math.round(box.right)];
            };
            const panels = document.querySelectorAll("table.rm-canvas,.rm-paper,.rm-mobile,.rm-grid,.rm-footer");
            return {
              total: document.documentElement.scrollWidth,
              panels: Array.from(panels, edges),
              firstCard: edges(document.querySelector(".rm-card"))[0],
            };
          });
          assert.equal(bounds.total, width);
          assert.equal(bounds.panels.length, 9);
          for (const panel of bounds.panels) assert.deepEqual(panel, [16, width - 16]);
          assert.ok(bounds.firstCard >= 16 && bounds.firstCard <= 26);
        }
        // Inline-only readers still need two usable columns on a phone.
        await reader.setContent(html.replace(/<style>[\s\S]*?<\/style>/g, ""));
        for (const width of [320, 390, 680, 1200]) {
          await reader.setViewportSize({ width, height: 860 });
          const fallback = await reader.evaluate(() => {
            const paper = document.querySelector(".rm-paper").getBoundingClientRect();
            const cards = Array.from(document.querySelectorAll(".rm-column"));
            const top = cards[0].getBoundingClientRect().top;
            return [paper.left, paper.width, cards.filter(el => el.getBoundingClientRect().top === top).length];
          });
          assert.deepEqual(fallback, [Math.max(0, (width - 680) / 2), Math.min(width, 680), width < 680 ? 2 : 3]);
        }
      } finally { await reader.close(); }
    }
    await openDraft("macroalgae-farms");
    assert.equal(await template.locator('option[value="corals-mega-reefmas"]').count(), 0);
    await openDraft("corals-anonymous");
    await template.selectOption("corals-mega-reefmas");
    await button(page, "Edit email and preview").click();
    assert.equal(await button(editor, "Artwork").count(), 0);
    await editor.getByLabel("Subject", { exact: true }).fill("Christmas on the reef");
    await editor.getByLabel("Preview text").fill("Six holiday picks");
    await button(editor, "Footer").click();
    const address = editor.getByLabel("Show business address in this email");
    assert.equal(await address.isChecked(), true);
    await preview.getByText("123 Ocean Avenue", { exact: false }).first().waitFor();
    await verifyGrid(680, 3, picks);
    await verifyReadingPane();
    await address.uncheck();
    await preview.getByText("123 Ocean Avenue", { exact: false }).first().waitFor({ state: "hidden" });
    await button(editor, "Products").click();
    await editor.getByRole("heading", { name: "Reefmas picks" }).waitFor();
    assert.equal(picks.length, 6);
    assert.deepEqual(await currentTitles(), picks.map(item => item.title));
    const query = editor.getByLabel("Find a Shopify product");
    await button(list, "Replace " + picks[2].title).click();
    await query.fill("late");
    const held = page.waitForRequest(/reefmas-products.*q=late/);
    await query.press("Enter");
    await held;
    const staleRequest = await pending;
    await button(list, "Cancel replacing " + picks[2].title).click();
    await button(list, "Replace " + picks[3].title).click();
    await query.fill("snow");
    await button(editor, "Search products").click();
    const choose = button(editor, "Choose " + replacement.title);
    await choose.waitFor();
    const finished = page.waitForEvent("requestfinished", request => request.url().includes("q=late"));
    await staleRequest.fulfill({ json: { products: [] } });
    await finished;
    assert.equal(await button(editor, picks[0].title + " is selected").isDisabled(), true);
    assert.deepEqual(searches, ["corals-anonymous", "corals-anonymous"]);
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      assert.ok(await list.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
    }
    await choose.click();
    await button(list, "Move " + replacement.title + " up").click();
    const expected = [picks[0], picks[1], replacement, picks[2], picks[4], picks[5]];
    assert.deepEqual(await currentTitles(), expected.map(item => item.title));
    await page.setViewportSize({ width: 1440, height: 1000 });
    await button(editor, "Mobile").click();
    const previewLink = preview.locator('.rm-title a[href="' + replacement.url + '"]');
    await previewLink.first().waitFor();
    await verifyGrid(390, 2, expected);
    const card = preview.locator(".rm-column").filter({ hasText: replacement.title });
    assert.equal(await card.locator(".rm-variant").textContent(), replacement.variantLabel);
    assert.equal(await card.locator(".rm-price").textContent(), replacement.salePrice + " " + replacement.compareAtPrice);
    assert.equal(await card.locator(".rm-photo").evaluate(image => new URL(image.src).searchParams.get("image")), replacement.image);
    await editor.getByLabel("Mobile preview width").selectOption("320");
    await verifyGrid(320, 2, expected);
    assert.equal(await preview.locator('a[href="' + picks[3].url + '"]').count(), 0);
    await button(editor, "Save email").click();
    await editor.getByRole("status").filter({ hasText: "Email saved" }).waitFor();
    assert.deepEqual(writes.map(write => write.action), ["save-campaign"]);
    assert.equal(writes[0].subject, "Christmas on the reef");
    assert.equal(writes[0].content.preview, "Six holiday picks");
    assert.equal(writes[0].content.layout, "reefmas");
    assert.equal(writes[0].content.reefmas.showPostalAddress, false);
    assert.deepEqual(writes[0].content.reefmas.products, expected);
    await openDraft("corals-anonymous");
    await button(page, "Edit email and preview").click();
    await button(editor, "Edit Reefmas picks").click();
    assert.deepEqual(await currentTitles(), expected.map(item => item.title));
    await previewLink.first().waitFor();
    await page.goto(origin + "/?tab=templates&brand=corals-anonymous");
    const preset = page.locator(".mk-template-card").filter({ hasText: "Mega Reefmas Sale" });
    await button(preset, "Customize preset").click();
    await button(editor, "Products").click();
    assert.deepEqual(await currentTitles(), picks.map(item => item.title));
    assert.deepEqual(errors, []);
    console.log("Reefmas editor brand isolation, product swaps, stale search, preview, saved order and reusable preset passed.");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
