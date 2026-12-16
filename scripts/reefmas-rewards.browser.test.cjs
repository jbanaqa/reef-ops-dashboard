/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { build } = require("esbuild");
const { chromium } = require("playwright");

const origin = "https://rewards.invalid";
const route = origin + "/reefmas-rewards";
const marketing = origin + "/our-klaviyo/overview";
const corals = "corals-anonymous";
const macro = "macroalgae-farms";
const createdAt = "2026-12-16T00:05:00Z";
const paidAt = "2026-12-16T00:09:00Z";
const issuedAt = "2026-12-16T00:14:00Z";
function order(id, patch) {
  return {
    orderId: "gid://shopify/Order/" + id, orderName: "#" + id,
    orderUrl: "https://admin.shopify.com/store/example/orders/" + id,
    createdAt, paidAt, updatedAt: paidAt, readyAt: issuedAt,
    firstName: "Fern", email: "fern-" + id + "@example.com", subtotalCents: 82599, rewardCents: 5000,
    issuedAt: null, issuedCents: 0, issuance: "none", reason: "Ready to issue", status: "eligible",
    notification: "none", notifiedAt: null, lastCharacters: null,
    ...patch,
  };
}
const report = {
  mode: "simulation", windowConfirmed: true, liveFrom: null, lastSyncAt: issuedAt,
  warning: "Gift card access is unavailable in Shopify.", pendingSync: false,
  rules: { startsAt: "2026-12-10T08:00:00Z", endsAt: "2026-12-26T08:00:00Z", cartTiersFrom: null, timing: "paid" },
  rows: [
    // Ignore obsolete references even if an older report includes them.
    order(101, { firstName: "Morgan", label: "MORGAN100-842", issuedCents: 10000, issuedAt, issuance: "issued", subtotalCents: 105000, rewardCents: 10000 }),
    order(102, { lastCharacters: "Z9K5" }),
    order(103, { status: "review", reason: "Check Shopify risk assessment", firstName: "", email: "" }),
    order(104, { status: "excluded", reason: "Fully refunded", issuance: "issued", issuedAt, issuedCents: 5000, rewardCents: 0, subtotalCents: 0 }),
    order(105, { status: "waiting", reason: "Five minutes after full payment" }),
    order(106, { issuance: "uncertain", email: "a.very.long.customer.email.for.a.narrow.mobile.display@example.com" }),
  ],
};
const card = { issuance: "issued", issuedAt, issuedCents: 5000 };
const live = {
  ...report, mode: "live", liveFrom: createdAt, warning: null, lastSyncAt: "2026-12-16T00:16:00Z",
  rules: { ...report.rules, cartTiersFrom: paidAt },
  rows: [
    order(201, { ...card, notification: "accepted", notifiedAt: "2026-12-16T00:15:00Z", lastCharacters: "Y8A2" }),
    order(202, { ...card, notification: "shopify" }),
    order(203, { ...card, notification: "uncertain", status: "review", reason: "Check the gift card timeline in Shopify. Reef Ops won’t resend the email." }),
    order(204, { ...card, notification: "uncertain", lastCharacters: "UNEXPECTEDVALUE" }),
    order(205, { createdAt: "2026-12-16T00:04:59Z", status: "review", reason: "Before automatic issuance. Review separately." }),
  ],
};

(async () => {
  const bundle = await build({
    entryPoints: ["scripts/reefmas-rewards.browser.fixture.tsx"], bundle: true, write: false, outdir: "out",
    platform: "browser", jsx: "automatic", tsconfig: "scripts/tsconfig.marketing-tests.json",
    define: { "process.env.NODE_ENV": '"development"', "process.env": "{}" },
  });
  const browser = await chromium.launch({
    executablePath: process.env.MARKETING_TEST_BROWSER || "C:/Program Files/Google/Chrome/Application/chrome.exe",
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1210, height: 900 }, timezoneId: "America/New_York" });
    page.setDefaultTimeout(7000);
    const errors = [], requests = [];
    let result = report;
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", async r => {
      const req = r.request(), url = new URL(req.url());
      if (url.origin !== origin) return r.abort();
      if ([route, marketing].includes(url.origin + url.pathname)) return r.fulfill({ contentType: "text/html",
        body: '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><style>:root{--surface:white;--surface-muted:#f7f9fb;--border:#dce5eb;--text-main:#132e42;--text-muted:#52697b;--danger:#af3c47;--danger-soft:#fff0f0}*{box-sizing:border-box}body{font:15px/1.5 Segoe UI,Arial,sans-serif;background:#f4f7fa;color:var(--text-main);padding:16px;margin:0}button,input,select{font:inherit}</style><div id="root"></div><script src="/app.js"></script>',
      });
      if (url.pathname === "/app.css" || url.pathname === "/app.js") {
        const css = url.pathname.endsWith(".css");
        return r.fulfill({ contentType: css ? "text/css" : "text/javascript",
          body: bundle.outputFiles.find(file => file.path.endsWith(css ? ".css" : ".js")).text });
      }
      requests.push(req.method() + " " + url.pathname + url.search);
      if (url.pathname !== "/api/marketing/reefmas-rewards") return r.abort();
      return result ? r.fulfill({ json: result }) : r.fulfill({ status: 503, json: { error: "Order data unavailable" } });
    });

    const tabs = page.getByRole("navigation", { name: / marketing$/ });
    const tab = tabs.getByRole("link", { name: "Reefmas rewards", exact: true });
    const refresh = page.getByRole("button", { name: "Refresh" });
    const rows = page.locator(".rr-orders tbody tr");
    const filter = page.getByLabel("Filter orders by status");
    const search = page.getByRole("searchbox");
    await page.goto(marketing + "?brand=" + corals);
    await page.getByRole("navigation", { name: "Corals Anonymous marketing" }).waitFor();
    assert.equal(await tab.count(), 0);
    await page.getByRole("button", { name: "Macroalgae Farms" }).click();
    await page.getByRole("navigation", { name: "Macroalgae Farms marketing" }).waitFor();
    assert.equal(await tab.count(), 0);
    assert.deepEqual(requests, []);

    // The standalone Corals report must neither inherit nor change the saved marketing brand.
    await page.goto(route);
    await rows.first().waitFor();
    await page.getByRole("heading", { name: "Reefmas rewards", level: 1 }).waitFor();
    assert.equal(await tabs.count(), 0);
    assert.equal(await page.getByRole("group", { name: "Marketing brand" }).count(), 0);
    assert.equal(await page.evaluate(() => localStorage.getItem("reef-marketing-brand")), macro);
    assert.equal(page.url(), route);
    assert.equal(await rows.count(), 6);
    assert.match(await page.locator(".rr-period").textContent(), /Dec 10.*25, 2026.*Pacific time/);
    assert.match(await page.locator(".rr-status").innerText(), /Simulation.*off/);
    await page.getByText(report.warning).waitFor();
    await page.getByText(/No gift cards or emails/).waitFor();
    const totals = await page.locator(".rr-totals article").allInnerTexts();
    assert.match(totals[0], /Qualified orders\s*3\s*\$200/);
    assert.match(totals[1], /Cards issued\s*2\s*\$150/);
    assert.match(totals[2], /Needs review\s*3\s*1 unconfirmed/);
    assert.match(await rows.first().innerText(), /Dec 15, 4:05 PM PT/);
    assert.match(await rows.first().innerText(), /Dec 15, 4:14 PM PT/);
    assert.equal(await rows.first().getByRole("link").getAttribute("href"), report.rows[0].orderUrl);
    assert.match(await rows.nth(3).innerText(), /Fully refunded[\s\S]+Issued · \$50/);
    assert.doesNotMatch(await page.locator(".rr-orders").innerHTML(), /MORGAN100-842|Z9K5|reference|refs are internal/i);
    assert.match(await search.getAttribute("aria-label"), /order, name, email or last 4/i);
    await page.locator(".rr-rules summary").click();
    assert.match(await page.locator(".rr-rules p").innerText(), /all discounts.*shipping.*tax.*protection.*gift card.*five minutes/i);
    await page.locator(".rr-rules summary").click();

    async function checkWidths() {
      for (const width of [1210, 940, 790, 390, 320]) {
        await page.setViewportSize({ width, height: 900 });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Overflow at " + width);
        assert.ok(await rows.evaluateAll(elements => elements.every(el => el.scrollWidth <= el.clientWidth + 1)));
      }
    }
    await checkWidths();
    for (const [value, n] of [["Needs review", 3], ["Waiting", 1], ["Qualified", 3], ["Issued", 2]]) {
      await filter.selectOption(value);
      assert.equal(await rows.count(), n);
    }
    await search.fill("FERN-102");
    await page.getByText("No orders match these filters.").waitFor();
    await filter.selectOption("All orders");
    assert.equal(await rows.count(), 1);
    for (const keyword of ["#101", "morgan", "fern-101@example.com"]) {
      await search.fill(keyword);
      assert.equal(await rows.count(), 1);
      assert.match(await rows.first().innerText(), /#101/);
    }
    for (const keyword of ["morgan100-842", "Z9K5"]) {
      await search.fill(keyword);
      assert.equal(await rows.count(), 0);
    }
    await search.fill("");
    result = null;
    await refresh.click();
    await page.getByText(/Showing the last available report/).waitFor();
    assert.equal(await rows.count(), 6);
    result = live;
    await refresh.click();
    await page.getByText(/Automatic issuance began/).waitFor();
    await page.locator(".rr-rules summary").click();
    assert.match(await page.locator(".rr-rules p").innerText(), /Dec 15, 4:09 PM PT.*final cart.*Checkout codes don’t lower it.*Earlier orders.*after all discounts/i);
    await checkWidths();
    await page.locator(".rr-rules summary").click();
    assert.match(await page.locator(".rr-period").textContent(), /Tracking Dec 10.*25, 2026/);
    assert.match(await page.locator(".rr-workspace > .rr-note").innerText(), /Dec 15, 4:05 PM PT.*Earlier orders/);
    assert.match(await page.locator(".rr-orders .rr-note").innerText(), /Shopify handles gift card emails.*can’t verify inbox delivery/);
    assert.match(await rows.first().innerText(), /•••• Y8A2[\s\S]+Shopify accepted the email request\s+Dec 15, 4:15 PM PT/);
    assert.equal(await rows.nth(1).locator(".rr-notification").innerText(), "Email handled by Shopify");
    assert.match(await rows.nth(2).innerText(), /Needs review[\s\S]+won’t resend the email[\s\S]+Email status unknown/);
    assert.match(await rows.nth(3).innerText(), /Needs review[\s\S]+Email status unknown/);
    assert.match(await rows.nth(4).innerText(), /Needs review[\s\S]+Before automatic issuance/);
    assert.doesNotMatch(await page.locator(".rr-workspace").innerHTML(), /UNEXPECTEDVALUE|email delivered|email sent/i);
    assert.match(await page.locator(".rr-totals article").last().innerText(), /Needs review\s*3\s*0 unconfirmed cards · 2 emails to check/);
    await checkWidths();
    await search.fill(" y8a2 ");
    assert.equal(await rows.count(), 1);
    assert.match(await rows.first().innerText(), /#201/);
    await search.fill("#202");
    assert.equal(await rows.count(), 1);
    assert.match(await page.locator(".rr-orders .rr-note").innerText(), /can’t verify inbox delivery/);
    assert.equal(await rows.first().locator(".rr-notification time").count(), 0);
    await search.fill("UNEXPECTEDVALUE");
    assert.equal(await rows.count(), 0);
    await search.fill("");
    await filter.selectOption("Needs review");
    assert.equal(await rows.count(), 3);
    assert.match(await rows.first().innerText(), /#203/);
    assert.match(await rows.last().innerText(), /#205/);
    await filter.selectOption("Issued");
    assert.equal(await rows.count(), 4);
    await filter.selectOption("All orders");
    result = { ...live, rows: [] };
    await refresh.click();
    await page.getByText("No relevant orders in this period.").waitFor();
    assert.equal(await page.locator(".rr-status").innerText(), "Live");
    assert.deepEqual(requests, Array(4).fill("GET /api/marketing/reefmas-rewards?brand=" + corals));
    assert.deepEqual(errors, []);
    console.log("Reefmas read-only report, eligibility vs issuance, Pacific times, filters, responsive layouts and brand isolation passed.");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
