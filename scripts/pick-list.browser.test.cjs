/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { chromium } = require("playwright");
const sharp = require("sharp");

const date = "2026-12-01";
const otherDate = "2026-12-02";
const dateConflict = {
  orderId: "gid://shopify/Order/901",
  orderNumber: "#3901",
  orderNumbers: ["#3898", "#3899"],
  dates: [date, otherDate],
  fingerprint: "a".repeat(64),
  selectedDate: null,
  excludedForDate: false,
  unitCount: 1,
  reason: null,
  mergeCandidates: [],
  dateEvidence: [
    { date, orderNumber: "#3898", source: "tag" },
    { date: otherDate, orderNumber: "#3899", source: "checkout" },
  ],
};
const mergeConflict = {
  ...dateConflict,
  orderId: "gid://shopify/Order/902",
  orderNumber: "#3902",
  orderNumbers: ["#3902"],
  dates: [date],
  fingerprint: "b".repeat(64),
  reason: "The merged order did not identify its source orders.",
  dateEvidence: [],
  mergeCandidates: [{ finalOrderNumber: "#3902", sourceOrderNumbers: ["#3888"] }],
};
const photoUrl = "https://cdn.shopify.com/s/files/1/0000/0000/files/pick-list-test.png";
const product = (n, category) => ({
  id: String(n), title: `${category} picker fixture ${n}`, subgroup: category === "Coral" ? (n < 15 ? "Hammer" : "Mushroom") : null,
  photoUrl,
  variants: [{ id: `single-${n}`, title: "Single", sku: "TEST-2", quantity: 1, orderNumbers: ["#3900"], photoUrl: null }],
});

test("merge checks, date decisions, compact print, and stale-date guard", { timeout: 60_000 }, async () => {
  const photo = await sharp({ create: { width: 96, height: 96, channels: 3, background: "#247c96" } }).png().toBuffer();
  const browser = await chromium.launch({ executablePath: process.env.PICK_LIST_BROWSER_EXECUTABLE || undefined });
  const page = await browser.newPage();
  let choice = null;
  let mergeExcluded = false;
  let mergeLinked = false;
  let staleResponse = false;
  const posts = [];
  const fish = product(101, "Fish");
  const variantPhoto = `${photoUrl}?variant=pack`;
  fish.variants.push({ id: "fish-pack", title: "Family Pack (pack of 5)", sku: "PACK-1", quantity: 1, orderNumbers: ["#3900"], photoUrl: variantPhoto });
  const coral = { id: "corals", label: "Corals", products: Array.from({ length: 21 }, (_, i) => product(i + 1, "Coral")) };

  const build = (reportDate) => ({
    date: reportDate, orderCount: choice === "include" ? 2 : 1, unitCount: choice === "include" ? 24 : 23,
    sections: [coral, { id: "fish", label: "Fish", products: [choice === "include" ? {
      ...fish,
      variants: [
        { ...fish.variants[0], quantity: 2, orderNumbers: ["#3900", "#3901"] },
        ...fish.variants.slice(1),
      ],
    } : fish] }],
    conflicts: [
      { ...dateConflict, selectedDate: choice === "include" ? reportDate : null, excludedForDate: choice === "exclude" },
      ...(mergeLinked ? [] : [{ ...mergeConflict, excludedForDate: mergeExcluded }]),
    ],
    warnings: [],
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
        posts.push(input);
        if (staleResponse) return route.fulfill({ status: 409, json: { error: "This review changed. Generate the latest list." } });
        if (input.orderId === mergeConflict.orderId) {
          const expected = { date, orderId: mergeConflict.orderId, fingerprint: mergeConflict.fingerprint, action: input.action };
          if (input.action === "exclude") mergeExcluded = true;
          else {
            assert.equal(input.action, "merge");
            assert.deepEqual(input, {
              ...expected, finalOrderNumber: "#3902", sourceOrderNumbers: ["#3888"],
            });
            mergeLinked = true;
            return route.fulfill({ json: build(date) });
          }
          assert.deepEqual(input, expected);
        } else {
          assert.ok(input.action === "include" || input.action === "exclude");
          assert.deepEqual(input, { date, orderId: dateConflict.orderId, fingerprint: dateConflict.fingerprint, action: input.action });
          choice = input.action;
        }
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
    const merges = page.getByRole("region", { name: "Merge checks" });
    const dates = page.getByRole("region", { name: "Date conflicts" });
    const reviewed = page.getByRole("region", { name: "Reviewed orders" });
    await merges.waitFor();
    await dates.waitFor();
    assert.equal(await merges.getByRole("button", { name: "Include on this date" }).count(), 0);
    assert.equal(await dates.getByText(/Order tag · #3898/).isVisible(), true);
    assert.equal(await dates.getByText(/Checkout date · #3899/).isVisible(), true);
    assert.equal(await dates.getByLabel("Final merged order").count(), 0);
    const print = page.getByRole("button", { name: "Print pick list" });
    assert.equal(await print.isDisabled(), true);
    await page.emulateMedia({ media: "print" });
    assert.equal(await page.getByText("Coral picker fixture 1", { exact: true }).isVisible(), false);
    await page.emulateMedia({ media: "screen" });
    assert.equal(await merges.getByLabel("Final merged order").inputValue(), "#3902");
    const sources = merges.getByLabel("Known original order numbers");
    assert.equal(await sources.inputValue(), "#3888");
    await sources.fill("#3888, #3888");
    await merges.getByRole("button", { name: "Verify and link orders" }).click();
    await merges.getByRole("alert").getByText("Use each original order number once. The final order must be different.").waitFor();
    assert.equal(posts.length, 0);
    await merges.getByRole("button", { name: "Leave off this date" }).click();
    await reviewed.getByRole("heading", { name: "Order #3902" }).waitFor();
    assert.equal(await reviewed.getByText("Left off this date.").isVisible(), true);
    assert.equal(await reviewed.getByRole("button", { name: "Include on this date" }).count(), 0);
    assert.equal(await print.isDisabled(), true);
    await dates.getByRole("button", { name: "Leave off this date" }).click();
    await reviewed.getByRole("heading", { name: "Order #3901" }).waitFor();
    assert.equal(await dates.isVisible(), false);
    assert.equal(await print.isEnabled(), true, "Explicit exclusions should not block printing");
    const excludedMerge = reviewed.locator("article").filter({ has: page.getByRole("heading", { name: "Order #3902" }) });
    await excludedMerge.getByLabel("Final merged order").fill("3902");
    await excludedMerge.getByLabel("Known original order numbers").fill("3888");
    await excludedMerge.getByRole("button", { name: "Verify and link orders" }).click();
    await page.getByRole("status").getByText(/Linked the original orders to #3902/).waitFor();
    assert.equal(await reviewed.getByRole("heading", { name: "Order #3902" }).count(), 0);
    await reviewed.getByRole("button", { name: "Include on this date" }).click();
    await reviewed.getByText("Included on this date.").waitFor();
    assert.equal(await page.getByText("#3900, #3901", { exact: true }).isVisible(), true);
    assert.equal(posts.length, 4);
    await print.click();
    await page.waitForFunction(() => window.__pickListPrintCalls === 1);
    await page.emulateMedia({ media: "print" });
    assert.equal(await page.getByText("Coral picker fixture 1", { exact: true }).isVisible(), true);
    assert.equal(await reviewed.isVisible(), false);
    const preview = page.locator('[aria-label="Pick list preview"]');
    const photoBounds = await preview.locator("img").first().boundingBox();
    assert.ok(photoBounds && Math.abs(photoBounds.width - 47.6 * 96 / 72) < 1, "Print photo must be 40% larger than the 34 pt sample");
    assert.equal(await preview.locator(`img[src="${variantPhoto}"]`).count(), 1);
    if (process.env.PICK_LIST_TEST_PDF) {
      await page.pdf({ path: process.env.PICK_LIST_TEST_PDF, preferCSSPageSize: true, printBackground: true });
    }
    await page.emulateMedia({ media: "screen" });
    staleResponse = true;
    await reviewed.getByRole("button", { name: "Leave off this date" }).click();
    await page.getByRole("alert").getByText("This review changed. Generate the latest list.").waitFor();
    assert.equal(await print.isDisabled(), true);
    await dateInput.fill(otherDate);
    assert.equal(await print.isVisible(), false);
    await dateInput.fill(date);
    assert.equal(await print.isVisible(), false);
  } finally {
    await browser.close();
  }
});
