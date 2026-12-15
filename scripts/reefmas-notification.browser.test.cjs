/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const sharp = require("sharp");
const { Liquid } = require("liquidjs");
const { chromium } = require("playwright");

const engine = new Liquid();
const template = readFileSync("shopify/reefmas-gift-card.liquid", "utf8");
const assets = "https://reef-ops-dashboard-production.up.railway.app/api/marketing/reefmas-assets/";
const out = process.env.REEFMAS_PREVIEW_DIR;
const render = (amount, shop, firstName = "Jaden") => engine.parseAndRenderSync(template, {
  shop: { currency: "USD" },
  gift_card: { template_suffix: shop ? "reefmas-2026-shop" : "reefmas-2026",
    initial_value: amount * 100, code: "JADEN" + amount + "K7PM4X9R2WQH", url: "https://example.invalid/gift_card",
    customer: { first_name: firstName, accepts_marketing: shop } },
});

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.MARKETING_TEST_BROWSER || "C:/Program Files/Google/Chrome/Application/chrome.exe",
  });
  try {
    const page = await browser.newPage();
    await page.route("**/*", route => {
      const url = route.request().url();
      if (!url.startsWith(assets)) return route.abort();
      const file = url.slice(assets.length);
      if (!/^[a-z0-9.-]+$/.test(file)) return route.abort();
      return route.fulfill({ path: join("public/reefmas", file), headers: { "Access-Control-Allow-Origin": "*" } });
    });
    for (const [amount, shop] of [[50, true], [100, true], [50, false], [100, false]]) {
      const name = "Reefmas-" + amount + (shop ? "" : "-reward-only");
      const html = render(amount, shop);
      if (out) {
        const offline = html.replaceAll(/https:\/\/reef-ops-dashboard-production\.up\.railway\.app\/api\/marketing\/reefmas-assets\/([a-z0-9.-]+)/g, (_, file) => {
          const type = file.endsWith(".woff2") ? "font/woff2" : file.endsWith(".png") ? "image/png" : "image/jpeg";
          return "data:" + type + ";base64," + readFileSync(join("public/reefmas", file)).toString("base64");
        }).replaceAll('href="https://example.invalid/gift_card"', 'href="#preview"');
        writeFileSync(join(out, name + ".html"), offline);
      }
      for (const width of [320, 375, 390, 430, 640, 768]) {
        let light;
        for (const colorScheme of ["light", "dark"]) {
          await page.setViewportSize({ width, height: 600 });
          await page.emulateMedia({ colorScheme });
          await page.setContent(html);
          await page.evaluate(() => document.fonts.ready);
          const box = await page.evaluate(() => {
            const el = document.querySelector(".rm-code");
            const r = document.createRange();
            r.selectNodeContents(el);
            const icon = document.querySelector(".rm-icon");
            return [document.body.scrollWidth, r.getClientRects().length,
              r.getBoundingClientRect().right <= icon.getBoundingClientRect().left,
              [...document.images].every(i => i.complete && i.naturalWidth > 0),
              document.querySelectorAll("a.rm-shop").length, getComputedStyle(el).color,
              getComputedStyle(document.querySelector(".rm-gold")).backgroundColor];
          });
          assert.deepEqual(box, [width, 1, true, true, Number(shop), "rgb(2, 57, 34)", "rgb(254, 217, 131)"], name + " at " + width);
          const image = await page.screenshot({ fullPage: true });
          if (colorScheme === "light") light = image;
          else if (!image.equals(light)) {
            const darkPixels = await sharp(image).raw().toBuffer();
            const lightPixels = await sharp(light).raw().toBuffer();
            assert.equal(darkPixels.length, lightPixels.length);
            const delta = darkPixels.reduce((sum, c, i) => sum + Math.abs(c - lightPixels[i]), 0);
            assert.ok(delta / darkPixels.length < 0.02, name + " at " + width + " changed colors by " + delta / darkPixels.length);
          }
          if (out && (width === 390 || width === 640) && colorScheme === "light")
            writeFileSync(join(out, name + "-" + width + ".png"), image);
        }
      }
    }
    await page.setViewportSize({ width: 320, height: 640 });
    for (const first of ["", "Alexandria-Marie-Winthrop-Brown"]) {
      for (const strip of [true, false]) {
        const html = render(100, true, first);
        await page.setContent(strip ? html.replace(/<style>[\s\S]*?<\/style>/g, "") : html);
        assert.equal(await page.evaluate(() => document.body.scrollWidth), 320);
      }
    }
    console.log("48 light/dark email renders matched, plus no-name, long-name and stripped-style checks.");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
