/* eslint-disable @typescript-eslint/no-require-imports */
// Run against a production build. Only the loopback test server is reachable.
const assert = require("node:assert/strict");
const { mkdir, writeFile } = require("node:fs/promises");
const http = require("node:http");
const { join } = require("node:path");
const { chromium } = require("playwright");

const shop = "corals-anonymous.myshopify.com";
const theme = "190877696226";
const ownerId = "gid://shopify/Shop/1234";
const live = process.argv.includes("--mock-live");
const passphrase = live ? "local-test-only" : "admin-test-passphrase-only";
const marker = live ? "cart_live_refresh" : "cart_refresh_" + theme;
const out = join("test-results", live ? "cart-recovery-live" : "cart-recovery");

async function main() {
  const realFetch = global.fetch;
  const writes = [];
  let currentTheme = theme;
  let protectedTheme = true;
  let origin, app, browser;
  const server = http.createServer((req, res) => app.getRequestHandler()(req, res));
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    origin = "http://127.0.0.1:" + server.address().port;
    Object.assign(process.env, {
      NEXT_TELEMETRY_DISABLED: "1", DATABASE_URL: "postgresql://test:test@127.0.0.1:1/never-connect",
      REEF_OPS_PUBLIC_URL: origin, APP_BASE_URL: origin, MARKETING_UNSUBSCRIBE_ORIGIN: "", WHOLESALE_SIGNUP_ORIGIN: "",
      DASHBOARD_AUTH_DISABLED: "true", DASHBOARD_USERNAME: "staff", DASHBOARD_PASSWORD: "local-test-only",
      CART_REFRESH_DRAFT_THEME_ID: live ? "" : theme, CART_REFRESH_LIVE_THEME_ID: live ? "auto" : "",
      SHOPIFY_SHOP_DOMAIN: shop, SHOPIFY_CLIENT_ID: "local-test", SHOPIFY_CLIENT_SECRET: "mock-shopify-secret",
    });
    if (live) delete process.env.CART_REFRESH_ADMIN_SECRET;
    else process.env.CART_REFRESH_ADMIN_SECRET = passphrase;
    global.fetch = async (url, init) => {
      const target = new URL(url.url || url);
      if (target.origin === origin) return realFetch(url, init);
      if (live && target.href === "https://coralsanonymous.com/?section_id=ca-session-state") {
        const request = new Request(url, init);
        assert.equal(request.headers.has("cookie"), false);
        assert.equal(request.headers.has("authorization"), false);
        const template = `<template data-ca-session-marker data-scope="main" data-theme-id="${currentTheme}" data-recovery-version="2"></template>`;
        return new Response(protectedTheme ? `<div class="shopify-section">${template}</div>` : "<div></div>",
          { headers: { "content-type": "text/html; charset=utf-8" } });
      }
      assert.equal(target.origin, "https://" + shop, "Unexpected external request");
      if (target.pathname === "/admin/oauth/access_token") {
        return Response.json({ access_token: "mock-token", expires_in: 3600 });
      }
      assert.equal(target.pathname, "/admin/api/2026-07/graphql.json");
      const { query, variables } = await new Request(url, init).json();
      if (/\bmutation\b/.test(query)) {
        assert.match(query, /\bmetafieldsSet\b/);
        const { namespace, key, value } = variables.input;
        writes.push({ namespace, key, value });
        assert.deepEqual(variables.input, {
          namespace: "reef_ops", key: marker, type: "single_line_text_field",
          ownerId, compareDigest: null, value,
        });
        assert.match(value, /^\d{13}$/);
        assert.ok(Math.abs(Date.now() - Number(value)) < 10000);
        return Response.json({ data: { metafieldsSet: { metafields: [{ namespace, key, value }], userErrors: [] } } });
      }
      assert.deepEqual(variables, { key: marker, namespace: "reef_ops" });
      return Response.json({ data: {
        shop: { id: ownerId, myshopifyDomain: shop, refresh: writes.length
          ? { ...writes.at(-1), type: "single_line_text_field", compareDigest: "mock-digest" } : null },
        metafieldDefinition: { type: { name: "single_line_text_field" } },
      } });
    };

    app = require("next")({ dev: false, hostname: "127.0.0.1", port: server.address().port });
    await app.prepare();
    const url = origin + "/cart-recovery";
    const anonymous = await realFetch(url, { redirect: "manual" });
    assert.equal(anonymous.status, 401);
    assert.match(anonymous.headers.get("www-authenticate"), /^Basic /);

    await mkdir(out, { recursive: true });
    browser = await chromium.launch({ channel: "chrome" });
    const page = await browser.newPage({
      httpCredentials: { origin, username: process.env.DASHBOARD_USERNAME, password: process.env.DASHBOARD_PASSWORD },
      serviceWorkers: "block", viewport: { width: 1366, height: 850 },
    });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
      if (new URL(route.request().url()).origin !== origin) return route.abort();
      // Avoid fetching unrelated dashboard workspaces during this test.
      if (route.request().headers()["next-router-prefetch"]) return route.fulfill({ status: 204 });
      return route.continue();
    });
    const capture = async name => {
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + " overflow");
      await page.screenshot({ path: join(out, name + ".png"), fullPage: true });
    };
    const trigger = page.getByRole("button", { name: "Force Storefront Refresh" });
    const dialog = page.getByRole("dialog");
    const password = dialog.getByLabel(live ? "Dashboard password" : "Admin passphrase");
    const confirm = async secret => {
      if (!await dialog.isVisible()) await trigger.click();
      await password.fill(secret);
      const result = page.waitForResponse(r => r.url() === origin + "/api/cart-recovery" && r.request().method() === "POST");
      await dialog.getByRole("button", { name: live ? "Confirm live refresh" : "Confirm refresh" }).click();
      await dialog.waitFor({ state: "hidden" });
      const response = await result;
      assert.ok(!(await response.text()).includes(secret));
      return response.status();
    };

    await page.goto(origin + "/pick-list", { waitUntil: "networkidle" });
    await page.getByRole("link", { name: "Cart recovery" }).click();
    await page.waitForURL(url);
    await page.locator('a[href="/cart-recovery"][aria-current="page"]').waitFor();
    await page.mouse.move(1050, 560);
    await trigger.waitFor();
    await page.getByText(live ? "Live storefront" : "Preview only", { exact: true }).waitFor();
    assert.ok(!(await page.content()).includes(passphrase));
    await capture("desktop");
    await trigger.click();
    await password.waitFor();
    await dialog.getByText(live ? "Refresh the live storefront?" : "Refresh the preview?").waitFor();
    assert.equal(await password.getAttribute("type"), "password");
    await capture("confirm");
    await password.fill("discard-on-cancel");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(writes.length, 0);
    await page.setViewportSize({ width: 390, height: 844 });
    await capture("mobile");
    await trigger.click();
    await password.waitFor();
    assert.equal(await password.inputValue(), "");
    await capture("confirm-mobile");
    assert.equal(await confirm("incorrect-test-passphrase"), 403);
    await page.getByText(live ? "Check the dashboard password." : "Check the admin passphrase.").waitFor();
    assert.equal(writes.length, 0);
    if (live) {
      currentTheme = "190877696227";
      assert.equal(await confirm(passphrase), 409);
      await page.getByText(/The theme changed/).waitFor();
      assert.ok(await trigger.isDisabled());
      assert.equal(writes.length, 0);
      await capture("changed-theme");
      await page.getByRole("button", { name: "Recheck theme" }).click();
      await page.getByText("Detected live theme #" + currentTheme).waitFor();
      await trigger.click();
      await dialog.getByText(new RegExp("#" + currentTheme)).waitFor();
    }
    assert.equal(await confirm(passphrase), 200);
    await page.getByText(live ? "Refresh requested for the live storefront." : "Refresh requested for the preview.").waitFor();
    assert.ok(!(await page.content()).includes(passphrase));
    assert.equal(await page.locator("input[name=passphrase]").inputValue(), "");
    assert.ok(await trigger.isDisabled(), "Cooldown must disable the refresh button");
    await capture("requested-mobile");
    currentTheme = theme;
    await page.reload({ waitUntil: "networkidle" });
    if (live) await page.getByText("Detected live theme #" + theme).waitFor();
    assert.ok(await trigger.isDisabled(), "Reloading must preserve the cooldown");
    if (live) {
      protectedTheme = false;
      await page.reload({ waitUntil: "networkidle" });
      await page.getByText(/Could not verify cart recovery/).waitFor();
      assert.ok(await trigger.isDisabled());
      await capture("unsupported");
    }
    assert.equal(writes.length, 1);
    assert.deepEqual(errors, []);
    await writeFile(join(out, "metafield.json"), JSON.stringify(writes[0], null, 2) + "\n");
    console.log("Cart recovery browser checks passed. Mock refresh event and screenshots saved in", out);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
    await app?.close();
    global.fetch = realFetch;
  }
}

main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
