/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { chromium } = require("playwright");
const sharp = require("sharp");

const date = "2026-12-01";
const otherDate = "2026-12-02";
const conflict = {
  orderId: "gid://shopify/Order/901",
  orderNumber: "#3901",
  orderNumbers: ["#3898", "#3899"],
  dates: [date, otherDate],
  fingerprint: "a".repeat(64),
  selectedDate: null,
  unitCount: 1,
  reason: null,
};
const photoUrl = "https://cdn.shopify.com/s/files/1/0000/0000/files/pick-list-test.png";
const product = (n, category) => ({
  id: String(n), title: `${category} picker fixture ${n}`, subgroup: category === "Coral" ? (n < 15 ? "Hammer" : "Mushroom") : null,
  photoUrl,
  variants: [{ id: `single-${n}`, title: "Single", sku: "TEST-2", quantity: 1, orderNumbers: ["#3900"], photoUrl: null }],
});

test("display, date review, print, and stale-date guard", { timeout: 60_000 }, async () => {
  const photo = await sharp({ create: { width: 96, height: 96, channels: 3, background: "#247c96" } }).png().toBuffer();
  const browser = await chromium.launch({ executablePath: process.env.PICK_LIST_BROWSER_EXECUTABLE || undefined });
  const page = await browser.newPage();
  let choice = null;
  const fish = product(101, "Fish");
  const variantPhoto = `${photoUrl}?variant=pack`;
  fish.variants.push({ id: "fish-pack", title: "Family Pack (pack of 5)", sku: "PACK-1", quantity: 1, orderNumbers: ["#3900"], photoUrl: variantPhoto });
  const coral = { id: "corals", label: "Corals", products: Array.from({ length: 21 }, (_, i) => product(i + 1, "Coral")) };

  const build = (reportDate) => ({
    date: reportDate, orderCount: choice === reportDate ? 2 : 1, unitCount: choice === reportDate ? 24 : 23,
    sections: [coral, { id: "fish", label: "Fish", products: [fish] }],
    conflicts: [{ ...conflict, selectedDate: choice }], warnings: [],
  });
  try {
    await page.addInitScript(() => {
      window.__pickListPrintCalls = 0;
      window.print = () => window.__pickListPrintCalls++;
    });
    await page.route(photoUrl, route => route.fulfill({ status: 200, contentType: "image/png", body: photo }));
    await page.route(variantPhoto, route => route.fulfill({ status: 200, contentType: "image/png", body: photo }));
    await page.route("**/api/pick-list**", async (route) => {
      const request = route.request();
      if (request.method() === "POST") {
        const input = request.postDataJSON();
        assert.deepEqual(input, { date, orderId: conflict.orderId, selectedDate: date, fingerprint: conflict.fingerprint });
        choice = input.selectedDate;
        return route.fulfill({ json: build(date) });
      }
      assert.equal(request.method(), "GET");
      return route.fulfill({ json: build(new URL(request.url()).searchParams.get("date")) });
    });
    await page.goto(new URL("/pick-list", process.env.PICK_LIST_TEST_URL || "http://127.0.0.1:3349").href);
    await page.getByRole("heading", { name: "Pick list", exact: true }).waitFor();
    const dateInput = page.getByLabel("Delivery or pickup date");
    await dateInput.fill(date);
    await page.getByRole("button", { name: "Generate pick list" }).click();
    await page.getByRole("heading", { name: "Needs review" }).waitFor();
    const print = page.getByRole("button", { name: "Print pick list" });
    assert.equal(await print.isDisabled(), true);
    await page.emulateMedia({ media: "print" });
    assert.equal(await page.getByText("Coral picker fixture 1", { exact: true }).isVisible(), false);
    await page.emulateMedia({ media: "screen" });
    await page.getByLabel("Confirm date for #3901").selectOption(date);
    await page.getByRole("button", { name: "Confirm date", exact: true }).click();
    await page.getByRole("heading", { name: "Reviewed dates" }).waitFor();
    await print.click();
    await page.waitForFunction(() => window.__pickListPrintCalls === 1);
    await page.emulateMedia({ media: "print" });
    assert.equal(await page.getByText("Coral picker fixture 1", { exact: true }).isVisible(), true);
    assert.equal(await page.getByRole("heading", { name: "Reviewed dates" }).isVisible(), false);
    const preview = page.locator('[aria-label="Pick list preview"]');
    const photoBounds = await preview.locator("img").first().boundingBox();
    assert.ok(photoBounds && Math.abs(photoBounds.width - 47.6 * 96 / 72) < 1, "Print photo must be 40% larger than the 34 pt sample");
    assert.equal(await preview.locator(`img[src="${variantPhoto}"]`).count(), 1);
    if (process.env.PICK_LIST_TEST_PDF) {
      await page.pdf({ path: process.env.PICK_LIST_TEST_PDF, preferCSSPageSize: true, printBackground: true });
    }
    await page.emulateMedia({ media: "screen" });
    await dateInput.fill(otherDate);
    assert.equal(await print.isVisible(), false);
    await dateInput.fill(date);
    assert.equal(await print.isVisible(), false);
  } finally {
    await browser.close();
  }
});
