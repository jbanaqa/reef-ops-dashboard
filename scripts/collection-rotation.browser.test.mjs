// node scripts/collection-rotation.browser.test.mjs
// Isolated Chromium context, no network, no Shopify or dashboard credentials.
import assert from "node:assert/strict";
import fs from "node:fs";
import { build } from "esbuild";
import { chromium } from "playwright";

async function run() {
  const bundle = await build({
    entryPoints: ["scripts/collection-rotation.browser.fixture.tsx"],
    bundle: true,
    write: false,
    platform: "browser",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"development"' },
  });
  const styles = ["app/globals.css", "app/workflow-layouts.css", "app/collection-rotation/rotation-workspace.css"]
    .map((file) => fs.readFileSync(file, "utf8").replace(/^@import.*$/gm, ""))
    .join("\n");
  const browser = await chromium.launch({
    ...(fs.existsSync(chromium.executablePath()) ? {} : { channel: "chrome" }),
  });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(4500);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", (route) => {
      if (new URL(route.request().url()).hostname !== "rotation.invalid") return route.abort();
      return route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>' +
          styles + '</style><div id="root"></div>',
      });
    });
    const open = async (scenario = "") => {
      await page.goto("http://rotation.invalid/?scenario=" + scenario);
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
    };
    const button = (name) => page.getByRole("button", { name, exact: true });
    const pins = page.locator(".rotation-control-modal");
    const openPins = () => page.locator(".cr-position-link").first().click();
    const preview = () => button("Preview next rotation").click();
    const previewBox = page.locator(".rotation-score-preview");
    const openPreview = () => button("Edit & preview").first().click();
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 840 });
      await open();
      await openPins();
      await pins.getByText("Skipped · Outside this collection").waitFor();
      await pins.getByText("Skipped · Sold out").waitFor();
      await pins.getByText("Skipped · Unpublished").waitFor();
      assert.ok(await button("Move Retired gift up").isDisabled());
      assert.ok(await button("Move Golden Torch up").isDisabled());
      assert.equal(await pins.locator(".rotation-product-picker-list").getByText("Retired gift").count(), 0);
      assert.ok(await pins.evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
      const count = page.locator("#controlled-top-count");
      await count.fill("1");
      assert.ok(await button("Save fixed positions").isDisabled());
      await count.fill("4");
      await button("Save fixed positions").click();
      await pins.waitFor({ state: "hidden" });
      const writes = async () => JSON.parse(await page.locator("#fixture-writes").textContent());
      const saved = (await writes())[0].body;
      assert.equal(saved.controlRevision, "revision-1");
      assert.deepEqual(saved.assignments.map((a) => a.productId), ["p-0", "missing", "sold"]);
      assert.equal(saved.bottomAssignments[0].productId, "unpublished");
      await openPins();
      await button("Unpin Retired gift from top position 2").click();
      await button("Save fixed positions").click();
      await pins.waitFor({ state: "hidden" });
      const cleaned = (await writes())[1].body;
      assert.deepEqual(cleaned.assignments.map((a) => a.productId), ["p-0", "sold"]);
      assert.deepEqual(cleaned.bottomAssignments, saved.bottomAssignments);
      await open();
      await openPins();
      await pins.locator(".cr-choose-position").filter({ hasText: "Retired gift" }).click();
      await pins.locator(".rotation-product-picker-row").filter({ hasText: "Inferno Torch" }).click();
      await pins.locator(".cr-choose-position").filter({ hasText: "Upcoming frag" }).click();
      await pins.locator(".rotation-product-picker-row").filter({ hasText: "Dragon Soul Torch" }).click();
      await button("Save fixed positions").click();
      await pins.waitFor({ state: "hidden" });
      const replaced = (await writes())[0].body;
      assert.deepEqual(replaced.assignments.map((a) => a.productId), ["p-0", "p-1", "sold"]);
      assert.deepEqual(replaced.bottomAssignments, [{ productId: "p-2", position: 1 }]);
      await open("conflict");
      await openPins();
      await button("Save fixed positions").click();
      await pins.getByText(/Fixed positions changed/).waitFor();
      assert.ok(await pins.isVisible());
      await open("stale");
      await openPreview();
      await preview();
      await previewBox.getByText("3 eligible").waitFor();
      await previewBox.getByText("Top 2 · Outside this collection").waitFor();
      await previewBox.getByText("Bottom 1 · Unpublished").waitFor();
      await previewBox.getByText(/Proposed #1 · Pinned/).waitFor();
      await page.getByText(/30-day Shopify report synced/).waitFor();
      await page.getByLabel("Analytics data window").selectOption("14");
      assert.ok(!(await previewBox.isVisible()));
      assert.equal(await page.getByText(/30-day Shopify report synced/).count(), 0);
      await preview();
      await page.getByText(/Stale Shopify sales snapshot/).waitFor();
      assert.ok(!(await previewBox.isVisible()));
      await button("Refresh analytics").click();
      await page.getByText(/14-day analytics refreshed.*Shopify reports · 3 rows.*prior period.*1 row/).waitFor();
      const refresh = (await writes()).at(-1);
      assert.deepEqual(refresh.body, { sources: ["SHOPIFY_REPORTS"], lookbackDays: 14 });
      assert.ok(!(await previewBox.isVisible()));
      await open("empty");
      await openPreview();
      await preview();
      await previewBox.getByText("No eligible products").waitFor();
      await previewBox.getByText("Skipped pins").waitFor();
      assert.ok(!(await button("View all products").isVisible()));
      await open();
      await openPreview();
      await page.locator(".rotation-strategy-option").filter({ hasText: "Randomizes eligible" }).click();
      await preview();
      await previewBox.getByText("3 eligible").waitFor();
      await page.getByText("This strategy does not use sales.").waitFor();
      await previewBox.locator("summary").first().click();
      await previewBox.getByText("Sales were excluded because performance has zero weight.").first().waitFor();
      assert.equal(await previewBox.getByText(/Shopify reports/).count(), 0);
      console.log("Collection rotation UI checks passed at " + width + "px.");
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
