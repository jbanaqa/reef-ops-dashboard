/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const { test } = require("node:test");
const { chromium } = require("playwright");
const sharp = require("sharp");

const date = "2026-12-01";
const otherDate = "2026-12-02";
const earlierDate = "2025-12-30";
const includeLabel = "Confirm date";
const excludeLabel = "Leave off this date";
const dateConflict = {
  orderId: "gid://shopify/Order/901",
  orderNumber: "#3901",
  orderNumbers: ["#3898", "#3899", "#3901"],
  dates: [earlierDate, date, otherDate],
  fingerprint: "a".repeat(64),
  selectedDate: null,
  excludedForDate: false,
  unitCount: 1,
  reason: null,
  mergeCandidates: [],
  dateEvidence: [
    { date, orderNumber: "#3898", source: "tag" },
    { date, orderNumber: "#3901", source: "checkout" },
    { date, orderNumber: "#3901", source: "tag" },
    { date: otherDate, orderNumber: "#3899", source: "tag" },
    { date: earlierDate, orderNumber: "#3899", source: "tag" },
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

test("review queue, explicit date decisions, CSV download, compact print, and stale-date guard", { timeout: 60_000 }, async () => {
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
  fish.variants.push({ id: "fish-pack", title: 'Family Pack, "5 frags" - Zoë', sku: "PACK-1", quantity: 1, orderNumbers: ["#3900"], photoUrl: variantPhoto });
  const coral = { id: "corals", label: "Corals", products: Array.from({ length: 21 }, (_, i) => product(i + 1, "Coral")) };

  const build = (reportDate) => ({
    date: reportDate, orderCount: choice === reportDate ? 2 : 1, unitCount: choice === reportDate ? 24 : 23,
    sections: [coral, { id: "fish", label: "Fish", products: [choice === reportDate ? {
      ...fish,
      variants: [
        { ...fish.variants[0], quantity: 2, orderNumbers: ["#3900", "#3901"] },
        ...fish.variants.slice(1),
      ],
    } : fish] }],
    conflicts: [
      { ...dateConflict, selectedDate: choice === "exclude" ? null : choice, excludedForDate: choice === "exclude" && reportDate === date },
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
          const expected = { date, orderId: dateConflict.orderId, fingerprint: dateConflict.fingerprint, action: input.action };
          if (input.action === "include") {
            assert.ok(dateConflict.dates.includes(input.selectedDate));
            assert.deepEqual(input, { ...expected, selectedDate: input.selectedDate });
            choice = input.selectedDate;
          } else {
            assert.equal(input.action, "exclude");
            assert.deepEqual(input, expected);
            choice = "exclude";
          }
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
    const pending = page.getByRole("region", { name: "Needs your review" });
    const merges = pending.locator('[data-review-group="merges"]');
    const dates = pending.locator('[data-review-group="dates"]');
    const reviewed = page.locator('details[aria-label="Already reviewed"]');
    await merges.waitFor();
    await dates.waitFor();
    assert.equal(await merges.getByRole("heading", { name: "Order #3902", exact: true }).isVisible(), true);
    assert.equal(await merges.getByRole("button", { name: includeLabel, exact: true }).count(), 0);
    assert.equal(await dates.getByRole("heading", { name: "Merged order #3901", exact: true }).isVisible(), true);
    assert.equal(await dates.getByRole("radio", { name: /Dec 1/ }).isVisible(), true);
    assert.equal(await dates.getByRole("radio", { name: /Dec 2/ }).isVisible(), true);
    assert.equal(await dates.getByRole("button", { name: includeLabel, exact: true }).isDisabled(), true);
    assert.match(await dates.innerText(), /Dec(?:ember)? 30,? 2025/);
    const dateSources = dates.locator("details");
    assert.equal(await dateSources.count(), 1);
    const dateSourcesToggle = dateSources.locator("summary").filter({ hasText: "Show date sources" });
    assert.equal(await dateSourcesToggle.isVisible(), true);
    assert.equal(await dateSources.evaluate(details => details.open), false);
    const fieldSource = dateSources.getByText(/Delivery\/pickup field/);
    const tagSources = dateSources.getByText(/Shopify tags/);
    assert.equal(await fieldSource.isVisible(), false);
    assert.equal(await tagSources.first().isVisible(), false);
    await dateSourcesToggle.click();
    assert.equal(await dateSources.evaluate(details => details.open), true);
    assert.equal(await fieldSource.isVisible(), true);
    assert.equal(await tagSources.count(), 3, "One tag source row per date, not per repeated order line");
    assert.equal(await dateSources.locator(`time[datetime="${date}"]`).count(), 1, "Shared date evidence uses one heading");
    assert.equal(await dateSources.getByText("Shopify tags: #3898, #3901", { exact: true }).isVisible(), true);
    assert.equal(await tagSources.first().isVisible(), true);
    assert.match(await dateSources.innerText(), /#3898/);
    assert.match(await dateSources.innerText(), /#3899/);
    assert.match(await dateSources.innerText(), /#3901/);
    assert.doesNotMatch(await dates.innerText(), /Checkout date|Order tag ·/i);
    await dateSourcesToggle.click();
    assert.equal(await fieldSource.isVisible(), false);
    assert.equal(await dates.getByLabel("Final merged order").count(), 0);
    const print = page.getByRole("button", { name: "Print pick list" });
    const downloadCsv = page.getByRole("button", { name: "Download CSV", exact: true });
    assert.equal(await print.isDisabled(), true);
    assert.equal(await downloadCsv.isDisabled(), true);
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
    await merges.getByRole("button", { name: excludeLabel, exact: true }).click();
    await reviewed.getByText("Already reviewed (1)", { exact: true }).waitFor();
    assert.equal(await reviewed.evaluate(details => details.open), false);
    assert.equal(await reviewed.getByText("Left off Dec 1 · merge not confirmed", { exact: true }).isVisible(), false);
    assert.equal(await reviewed.getByRole("button", { name: includeLabel, exact: true }).count(), 0);
    assert.equal(await print.isDisabled(), true);
    assert.equal(await downloadCsv.isDisabled(), true, "A date conflict is still unresolved");
    await dates.getByRole("button", { name: excludeLabel, exact: true }).click();
    await reviewed.getByText("Already reviewed (2)", { exact: true }).waitFor();
    assert.equal(await pending.isVisible(), false);
    assert.equal(await print.isEnabled(), true, "Explicit exclusions should not block printing");
    assert.equal(await downloadCsv.isEnabled(), true, "Explicit exclusions should not block CSV export");
    await reviewed.locator("summary").click();
    const excludedMerge = reviewed.getByRole("listitem").filter({ hasText: "Order #3902" });
    assert.equal(await excludedMerge.getByText("Left off Dec 1 · merge not confirmed").isVisible(), true);
    assert.equal(await excludedMerge.getByLabel("Final merged order").count(), 0);
    await excludedMerge.getByRole("button", { name: "Change decision", exact: true }).click();
    await excludedMerge.getByLabel("Final merged order").fill("3902");
    await excludedMerge.getByLabel("Known original order numbers").fill("3888");
    await excludedMerge.getByRole("button", { name: "Verify and link orders" }).click();
    await page.getByRole("status").getByText(/Linked the original orders to #3902/).waitFor();
    assert.equal(await reviewed.getByText("Order #3902", { exact: true }).count(), 0);
    const reviewedDate = reviewed.getByRole("listitem").filter({ hasText: "Merged order #3901" });
    assert.equal(await reviewedDate.getByRole("button", { name: includeLabel, exact: true }).count(), 0);
    await reviewedDate.getByRole("button", { name: "Change decision", exact: true }).click();
    await reviewedDate.getByRole("radio", { name: /Dec 2/ }).check();
    await reviewedDate.getByRole("button", { name: includeLabel, exact: true }).click();
    await reviewedDate.getByText("Confirmed for Dec 2, not Dec 1", { exact: true }).waitFor();
    assert.equal(await page.getByText("#3900, #3901", { exact: true }).isVisible(), false);
    await reviewedDate.getByRole("button", { name: "Change decision", exact: true }).click();
    await reviewedDate.getByRole("radio", { name: /Dec 1/ }).check();
    await reviewedDate.getByText("This moves the order from Dec 2 to Dec 1 in Reef Ops.", { exact: true }).waitFor();
    await reviewedDate.getByRole("button", { name: "Move to Dec 1", exact: true }).click();
    await reviewedDate.getByText("Included on Dec 1", { exact: true }).waitFor();
    assert.equal(await page.getByText("#3900, #3901", { exact: true }).isVisible(), true);
    assert.equal(posts.length, 5);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      downloadCsv.click(),
    ]);
    assert.equal(download.suggestedFilename(), "pick-list-2026-12-01.csv");
    const csv = (await readFile(await download.path(), "utf8")).replace(/^\uFEFF/, "").replace(/\r?\n$/, "");
    assert.deepEqual(csv.split(/\r?\n/), [
      "Category,Subcategory,Product,Variant,SKU,Quantity,Order #s",
      ...Array.from({ length: 21 }, (_, i) =>
        `Corals,${i + 1 < 15 ? "Hammer" : "Mushroom"},Coral picker fixture ${i + 1},Single,TEST-2,1,#3900`),
      'Fish,,Fish picker fixture 101,Single,TEST-2,2,"#3900, #3901"',
      'Fish,,Fish picker fixture 101,"Family Pack, ""5 frags"" - Zoë",PACK-1,1,#3900',
    ]);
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
    await reviewedDate.getByRole("button", { name: "Change decision", exact: true }).click();
    await reviewed.getByRole("button", { name: excludeLabel, exact: true }).click();
    await page.getByRole("alert").getByText("This review changed. Generate the latest list.").waitFor();
    assert.equal(await print.isDisabled(), true);
    assert.equal(await downloadCsv.isDisabled(), true);
    await dateInput.fill(otherDate);
    assert.equal(await print.isVisible(), false);
    assert.equal(await downloadCsv.isVisible(), false);
    await dateInput.fill(date);
    assert.equal(await print.isVisible(), false);
    assert.equal(await downloadCsv.isVisible(), false);
  } finally {
    await browser.close();
  }
});

test("date choices have no default and distinguish saved delivery fields from tag-only evidence", { timeout: 30_000 }, async () => {
  const browser = await chromium.launch({ executablePath: process.env.PICK_LIST_BROWSER_EXECUTABLE || undefined });
  try {
    const page = await browser.newPage();
    const singleOther = {
      ...dateConflict,
      orderNumber: "#3910", orderNumbers: ["#3910"], dates: [date, otherDate],
      dateEvidence: [
        { date, orderNumber: "#3910", source: "checkout" },
        { date: otherDate, orderNumber: "#3910", source: "tag" },
      ],
    };
    const onlyTags = {
      ...singleOther,
      orderId: "gid://shopify/Order/911", orderNumber: "#3911", orderNumbers: ["#3911"],
      dateEvidence: [
        { date, orderNumber: "#3911", source: "tag" },
        { date: otherDate, orderNumber: "#3911", source: "tag" },
      ],
    };
    await page.route("**/api/pick-list**", route => {
      assert.equal(route.request().method(), "GET");
      const requestedDate = new URL(route.request().url()).searchParams.get("date");
      return route.fulfill({ json: {
        date: requestedDate, orderCount: 0, unitCount: 0, sections: [],
        conflicts: [singleOther, onlyTags], warnings: [],
      } });
    });
    await page.goto(new URL("/pick-list", process.env.PICK_LIST_TEST_URL || "http://127.0.0.1:3349").href);
    await page.getByLabel("Delivery or pickup date").fill(otherDate);
    await page.getByRole("button", { name: "Generate pick list" }).click();
    const dates = page.getByRole("region", { name: "Needs your review" }).locator('[data-review-group="dates"]');
    const singleOtherCard = dates.locator("article").filter({ has: page.getByRole("heading", { name: "Order #3910", exact: true }) });
    const onlyTagsCard = dates.locator("article").filter({ has: page.getByRole("heading", { name: "Order #3911", exact: true }) });
    await singleOtherCard.waitFor();
    assert.equal(await singleOtherCard.getByRole("radio", { name: /Dec 1/ }).isChecked(), false);
    assert.equal(await singleOtherCard.getByRole("radio", { name: /Dec 2/ }).isChecked(), false);
    assert.equal(await onlyTagsCard.getByRole("button", { name: includeLabel, exact: true }).isDisabled(), true);
    assert.equal(await onlyTagsCard.getByRole("button", { name: excludeLabel, exact: true }).isVisible(), true);
    await singleOtherCard.locator("summary").filter({ hasText: "Show date sources" }).click();
    assert.equal(await singleOtherCard.getByText("Delivery/pickup field: #3910", { exact: true }).isVisible(), true);
    await onlyTagsCard.locator("summary").filter({ hasText: "Show date sources" }).click();
    assert.equal(await onlyTagsCard.getByText(/Delivery\/pickup field/).count(), 0);
    assert.equal(await onlyTagsCard.getByText(/Shopify tags/).count(), 2);
  } finally {
    await browser.close();
  }
});
