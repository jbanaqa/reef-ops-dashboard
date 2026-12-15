/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { build } = require("esbuild");
const { chromium } = require("playwright");
const { hero, sections } = require("../lib/marketing/macro-holiday-products.json");
const { GET } = require("tsx/cjs/api").require("../app/api/marketing/macro-holiday-assets/[file]/route.ts", __filename);

const origin = "https://holiday.invalid";
const brand = "macroalgae-farms";
const [algae, companions] = sections.map(s => s.products);
const replacement = {
  id: "red-gracilaria", title: "Red Gracilaria with Fine Branches and Long Fronds",
  variantLabel: "Extra large portion with natural branching growth",
  image: "https://cdn.shopify.com/s/files/1/0667/7151/7699/files/red.jpg",
  url: "https://www.macroalgaefarms.com/products/red-gracilaria?variant=567",
  salePrice: "$299.00", compareAtPrice: "$1,099.00",
};
const variant = {
  ...companions[1], url: companions[1].url.split("?")[0] + "?variant=678", variantLabel: "Anemone · large",
  salePrice: "$12.00", compareAtPrice: "$20.00",
};
const button = (page, name) => page.getByRole("button", { name, exact: true });
const choose = (scope, product) => button(scope, "Choose " + product.title + " · " + product.variantLabel);

async function verifyGrid(preview, width, expected) {
  await preview.locator('a.mh-card[href="' + expected[1].products[1].url + '"]').waitFor();
  const view = await preview.locator("body").evaluate(async body => {
    await Promise.all(Array.from(document.images, img => img.decode()));
    await document.fonts.ready;
    return {
      width: document.documentElement.clientWidth,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      panels: Array.from(body.querySelectorAll(".mh-desktop,.mh-mobile"))
        .filter(img => img.offsetHeight > 0).map(img => img.className),
      rows: Array.from(body.querySelectorAll(".mh-section"), section => ({
        title: section.querySelector(".mh-heading").textContent,
        picks: Array.from(section.querySelectorAll("a.mh-card"), (card, slot) => {
          const [label, variant, prices] = [".mh-name", ".mh-variant", ".mh-prices"]
            .map(selector => section.querySelectorAll(selector)[slot]);
          const { top, width, height } = card.getBoundingClientRect();
          return {
            top, width, height, title: label.textContent, variant: variant.textContent,
            urls: [card, label, variant, prices].map(el => el.href),
            image: new URL(card.querySelector(".mh-photo").src).pathname,
            labelY: label.getBoundingClientRect().top, variantY: variant.getBoundingClientRect().top,
            priceY: prices.getBoundingClientRect().top,
            amounts: prices.textContent.match(/\$[\d,.]+/g),
            overflow: Math.max(...[label, variant, prices].map(el => el.scrollWidth - el.clientWidth)),
          };
        }),
      })),
    };
  });
  assert.equal(view.width, width);
  assert.equal(view.overflow, 0);
  assert.deepEqual(view.panels, Array(4).fill(width > 500 ? "mh-desktop" : "mh-mobile"));
  assert.equal(view.rows.length, 2);
  for (const [i, { title, picks }] of view.rows.entries()) {
    const expectedRow = expected[i];
    assert.ok(title.includes(expectedRow.title));
    assert.equal(picks.length, 3);
    for (const key of ["top", "width", "height", "labelY", "variantY", "priceY"]) {
      const positions = picks.map(p => p[key]);
      assert.ok(Math.max(...positions) - Math.min(...positions) <= 1, key + " differs at " + width + ": " + positions);
    }
    for (const [slot, pick] of picks.entries()) {
      const product = expectedRow.products[slot];
      assert.equal(pick.title, product.title);
      assert.equal(pick.variant, product.variantLabel);
      assert.deepEqual(pick.urls, Array(4).fill(product.url));
      assert.equal(pick.image, new URL(product.image).pathname);
      assert.deepEqual(pick.amounts, [product.salePrice, product.compareAtPrice].filter(Boolean));
      assert.ok(pick.overflow <= 1, pick.title + " text overflow at " + width + " by " + pick.overflow);
    }
  }
}

// Check the complete message as a top-level document. The editor iframe by
// itself can inherit the editor's preferred color scheme.
async function verifyColors(context, source) {
  const mail = await context.newPage();
  await mail.route(origin + "/mail", route => route.fulfill({ contentType: "text/html", body: source }));
  await mail.goto(origin + "/mail");
  const cdp = await context.newCDPSession(mail);
  const digest = async () => createHash("sha256").update(await mail.screenshot({ fullPage: true })).digest("hex");
  for (const width of [640, 390, 320]) {
    await mail.setViewportSize({ width, height: 800 });
    await mail.emulateMedia({ colorScheme: "light" });
    await verifyGrid(mail, width, sections);
    const light = await digest();
    await mail.emulateMedia({ colorScheme: "dark" });
    assert.equal(await digest(), light, "Dark mode changed the artwork or labels at " + width);
    await cdp.send("Emulation.setAutoDarkModeOverride", { enabled: true });
    assert.equal(await digest(), light, "Automatic dark mode recolored the email at " + width);
    await cdp.send("Emulation.setAutoDarkModeOverride", { enabled: false });
  }
  await mail.emulateMedia({ colorScheme: "light" });
  const original = await digest();
  await mail.evaluate(() => {
    // Outlook adds markers on recolored elements or enclosing wrappers.
    document.body.setAttribute("data-ogsc", "");
    for (const el of document.querySelectorAll(".mh-name,.mh-variant,.mh-heading,.mh-sale,.mh-nav"))
      el.style.color = "#eeeeee";
    for (const el of document.querySelectorAll(".mh-footer,.mh-paper,.mh-section")) {
      el.setAttribute("data-ogsb", "");
      el.style.backgroundColor = "#222222";
    }
  });
  assert.equal(await digest(), original, "Outlook recoloring changed the email");
  // Some mail clients disable web fonts and reserve horizontal space.
  await mail.evaluate(() => {
    document.body.style.padding = "0 16px";
    for (const style of document.querySelectorAll("style"))
      if (style.textContent.includes("@font-face")) style.remove();
  });
  for (const width of [390, 375, 320]) {
    await mail.setViewportSize({ width, height: 800 });
    await verifyGrid(mail, width, sections);
  }
  // Even with no embedded styles, the inline fallback must leave every
  // footer link visible, particularly Unsubscribe on a narrow screen.
  await mail.setContent(source.replace(/<head>[\s\S]*?<\/head>/, ""));
  await mail.setViewportSize({ width: 320, height: 800 });
  assert.equal(await mail.evaluate(() => document.documentElement.scrollWidth), 320);
  assert.ok(await mail.getByRole("link", { name: "Unsubscribe" }).isVisible());
  await mail.close();
}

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
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    context.setDefaultTimeout(7000);
    const page = await context.newPage();
    const errors = [], searches = [], writes = [];
    page.on("pageerror", e => errors.push(e.message));
    const data = {
      settings: { organizationName: "Macroalgae Farms", postalAddress: "123 Ocean Avenue", operations: {} },
      setup: { sendingEnabled: false, emailReady: true, migrationConfirmed: true },
      profiles: [], campaignTests: [], eventCounts: [], messageCounts: [],
      counts: { profiles: 0, mailable: 0, suppressions: 0 },
      resources: [{ id: "mailable", kind: "SEGMENT", key: "mailable", name: "Subscribers", data: {} }],
      campaigns: [{
        id: "draft", name: "Holiday draft", status: "DRAFT", subject: "Draft", audience: {},
        smartSendingHours: 16, recipientMode: "SEND_TIME", _count: { messages: 0 },
        content: { heading: "Draft", body: "Existing draft", template: "campaign-sale" },
      }],
    };
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    await context.route("**/*", async route => {
      const request = route.request();
      const { origin: host, pathname, searchParams } = new URL(request.url());
      if (host === "https://cdn.shopify.com") return route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="480"><rect width="480" height="480" fill="#137766"/></svg>',
      });
      if (host !== origin) return route.abort();
      if (pathname.startsWith("/api/marketing/macro-holiday-assets/")) {
        const response = await GET(new Request(request.url()), { params: Promise.resolve({ file: pathname.split("/").pop() }) });
        return route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) });
      }
      if (pathname === "/") return route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>',
      });
      if (["/app.js", "/app.css"].includes(pathname)) {
        const js = pathname.endsWith(".js");
        return route.fulfill({
          contentType: js ? "text/javascript" : "text/css",
          body: bundle.outputFiles.find(file => file.path.endsWith(js ? ".js" : ".css")).text,
        });
      }
      if (pathname !== "/api/marketing") return route.abort();
      if (request.method() === "POST") {
        const body = request.postDataJSON();
        writes.push({ ...body, brand: searchParams.get("brand") });
        if (body.action === "save-campaign") Object.assign(data.campaigns[0], body);
        return route.fulfill({ json: { id: "draft" } });
      }
      if (searchParams.get("view") === "macro-holiday-products") {
        searches.push(searchParams.get("brand"));
        if (searchParams.get("q") === "late") {
          await pending;
          return route.fulfill({ json: { products: [] } });
        }
        return route.fulfill({ json: { products: [
          { ...hero, image: replacement.image }, variant, replacement,
        ] } });
      }
      return route.fulfill({ json: data });
    });
    const openDraft = async store => {
      await page.goto(origin + "/?brand=" + store);
      await button(page, "Edit").click();
      await button(page, "2. Email").click();
    };
    const template = page.getByLabel("Start from a template");
    const editor = page.getByRole("dialog", { name: "Email editor" });
    const preview = editor.frameLocator("iframe");
    const row = index => editor.getByRole("list", { name: "Selected products" }).nth(index);
    const heading = index => editor.getByLabel("Section " + (index + 1) + " title");
    const checkEditor = async expected => {
      for (const [index, { title, products }] of expected.entries()) {
        assert.equal(await heading(index).inputValue(), title);
        const names = row(index).locator(":scope > li > .mk-bf-product-info > div > strong");
        assert.deepEqual(await names.allTextContents(), products.map(p => p.title));
      }
    };
    await openDraft("corals-anonymous");
    assert.equal(await template.locator('option[value="macro-holiday-sale"]').count(), 0);
    await openDraft(brand);
    await template.selectOption("macro-holiday-sale");
    await button(page, "Edit email and preview").click();
    await button(editor, "Footer").click();
    const address = editor.getByLabel("Show business address in this email");
    assert.equal(await address.isChecked(), true);
    await preview.getByText("123 Ocean Avenue", { exact: false }).first().waitFor();
    await verifyGrid(preview, 640, sections);
    await verifyColors(context, await editor.locator("iframe").getAttribute("srcdoc"));
    await address.uncheck();
    await preview.getByText("123 Ocean Avenue", { exact: false }).first().waitFor({ state: "hidden" });
    await button(editor, "Products").click();
    await checkEditor(sections);
    const titles = ["Winter algae & reef favorites", "From the sand to the surface"];
    await heading(0).fill(titles[0]);
    assert.equal(await heading(1).inputValue(), sections[1].title);
    await heading(1).fill(titles[1]);
    await button(row(0), "Replace " + algae[1].title).click();
    const query = row(0).getByLabel("Find a Shopify product");
    await query.fill("late");
    const held = page.waitForRequest(/macro-holiday-products.*q=late/);
    await query.press("Enter");
    await held;
    await query.fill("red");
    await button(row(0), "Search products").click();
    await choose(row(0), replacement).waitFor();
    const finished = page.waitForEvent("requestfinished", request => request.url().includes("q=late"));
    release();
    await finished;
    for (const product of [hero, variant]) assert.ok(await button(row(0), product.title + " is selected").isDisabled());
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      for (const list of await editor.getByRole("list").all())
        assert.ok(await list.evaluate(node => node.scrollWidth <= node.clientWidth + 1), "Overwide list on mobile");
    }
    await choose(row(0), replacement).click();
    await button(row(0), "Move " + replacement.title + " up").click();
    await button(row(1), "Replace " + companions[1].title).click();
    const secondQuery = row(1).getByLabel("Find a Shopify product");
    await secondQuery.fill("large");
    await secondQuery.press("Enter");
    await choose(row(1), variant).click();
    await button(row(1), "Edit labels for " + variant.title).click();
    const custom = { ...variant, title: "Bubble Tip", variantLabel: "Large" };
    await row(1).getByLabel("Product name").fill(custom.title);
    await row(1).getByLabel("Variant label").fill(custom.variantLabel);
    await button(row(1), "Close labels for " + custom.title).click();
    const expected = [
      { title: titles[0], products: [replacement, algae[0], algae[2]] },
      { title: titles[1], products: [companions[0], custom, companions[2]] },
    ];
    await checkEditor(expected);
    assert.deepEqual(searches, [brand, brand, brand]);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await button(editor, "Mobile").click();
    await verifyGrid(preview, 390, expected);
    await editor.getByLabel("Mobile preview width").selectOption("320");
    await verifyGrid(preview, 320, expected);
    await button(editor, "Save email").click();
    await editor.getByRole("status").filter({ hasText: "Email saved" }).waitFor();
    assert.deepEqual(writes.map(write => write.action), ["save-campaign"]);
    assert.equal(writes[0].brand, brand);
    assert.equal(writes[0].content.layout, "macro-holiday");
    assert.deepEqual(writes[0].content.macroHoliday, { sections: expected, showPostalAddress: false });
    await openDraft(brand);
    await button(page, "Edit email and preview").click();
    await button(editor, "Edit products and titles").click();
    await checkEditor(expected);
    await verifyGrid(preview, 640, expected);
    await page.goto(origin + "/?tab=templates&brand=" + brand);
    const preset = page.locator(".mk-template-card").filter({ hasText: "Holiday Sale" });
    await button(preset, "Customize preset").click();
    await button(editor, "Products").click();
    await checkEditor(sections);
    assert.deepEqual(errors, []);
    console.log("Macro holiday editor, both product rows, preset isolation, saved content and dark/light rendering passed.");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
