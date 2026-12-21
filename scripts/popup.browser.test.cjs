/* eslint-disable @typescript-eslint/no-require-imports -- Standalone browser test runner. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const os = require("node:os");
const { chromium } = require("playwright");

(async () => {
  const script = await fs.readFile("public/reef-marketing.js");
  const artwork = await fs.readFile("public/welcome-popup-art.webp");
  const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head>
  <body><main><h1>Storefront</h1></main><script>
    const realTimeout = window.setTimeout.bind(window);
    window.testTimeoutDelays = [];
    window.setTimeout = (fn, delay) => {
      window.testTimeoutDelays.push(delay);
      if (window.testProtection && delay >= 20000) return realTimeout(fn, delay);
      if (window.testHoldDelay && delay > 0) {
        window.releasePopupTimer = fn;
        return;
      }
      return realTimeout(fn, 0);
    };
    if (window.testTyping) {
      const search = document.createElement("input");
      search.type = "search";
      search.value = "acropora";
      document.querySelector("main").append(search);
      search.focus();
    }
    if (window.testOverlay) {
      const overlay = document.createElement("div");
      if (window.testOverlay === "cart") {
        document.body.classList.add("ca-cart-drawer-open");
        overlay.className = "m-cart-drawer--active";
      } else {
        overlay.innerHTML = '<aside role="dialog" aria-modal="true">Menu</aside>';
        if (window.testOverlay === "hidden") overlay.setAttribute("aria-hidden", "true");
        if (window.testOverlay === "offscreen") overlay.style.transform = "translateX(-150%)";
      }
      document.body.append(overlay);
    }
    window.storefrontCalls = [];
    window.fetch = async (url, init) => {
      if (!String(url).endsWith("/api")) throw new Error("Unexpected request in popup fixture");
      const body = JSON.parse(init.body);
      window.storefrontCalls.push(body);
      if (body.action === "config") {
        // Simulate time since navigation when the settings arrive, without a real sleep.
        if (window.testElapsedMs !== undefined) performance.now = () => window.testElapsedMs;
        return Response.json({
          enabled: window.testEnabled ?? true, singleOptIn: !window.testProtection, couponDays: 14,
          emailConfirmationRequired: !!window.testProtection,
          turnstileSiteKey: window.testProtection === "challenge" ? "fixture-key" : undefined,
          signupTicket: window.testProtection
            ? "ticket-" + window.storefrontCalls.filter(c => c.action === "config").length : undefined,
          dismissalDays: window.testDismissalDays ?? 7, delaySeconds: window.testDelaySeconds ?? 10,
        });
      }
      if (body.action === "signup" && window.respondToSignup) return window.respondToSignup();
      return Response.json({ ok: true, completed: true, message: "Offer queued." });
    };
  </script><script src="/reef-marketing.js" data-endpoint="/api"></script></body></html>`;
  const server = http.createServer((request, response) => {
    if (request.url === "/reef-marketing.js") {
      response.writeHead(200, { "content-type": "application/javascript" });
      return response.end(script);
    }
    if (request.url === "/welcome-popup-art.webp") {
      response.writeHead(200, { "content-type": "image/webp", "cache-control": "public, max-age=0" });
      return response.end(artwork);
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    const mode = new URL(request.url, "http://localhost").searchParams.get("customer");
    response.end(html.replace('data-endpoint="/api"', `data-endpoint="/api"${mode ? ` data-known-customer="true" data-email-subscriber="${mode === "subscribed"}"` : ""}`));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    const screenshots = process.env.MARKETING_POPUP_SCREENSHOTS || await fs.mkdtemp(path.join(os.tmpdir(), "reef-popup-"));
    await fs.mkdir(screenshots, { recursive: true });
    browser = await chromium.launch({
      headless: true,
      ...(process.env.MARKETING_TEST_BROWSER
        ? { executablePath: process.env.MARKETING_TEST_BROWSER }
        : process.platform === "win32"
          ? {
              executablePath: path.join(
                process.env.ProgramFiles || "C:/Program Files",
                "Google/Chrome/Application/chrome.exe",
              ),
            }
          : { channel: "chrome" }),
    });
    const address = server.address();
    const url = `http://127.0.0.1:${address.port}`;
    const artUrl = url + "/welcome-popup-art.webp";
    const watchArtwork = (page) => {
      const requests = [];
      page.on("request", request => {
        if (request.url().includes("/welcome-popup-art.")) requests.push(request.url());
      });
      return requests;
    };
    for (const viewport of [
      { width: 1280, height: 800, mobile: false },
      { width: 390, height: 844, mobile: true },
      { width: 375, height: 667, mobile: true },
      { width: 375, height: 568, mobile: true },
      { width: 320, height: 700, mobile: true },
    ]) {
      const page = await browser.newPage({
        viewport: { width: viewport.width, height: viewport.height },
      });
      await page.goto(url);
      const dialog = page.locator("dialog.reef-signup-dialog");
      await dialog.waitFor();
      await dialog.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
      await dialog.getByRole("heading", { name: /10%\s*off.*your first order/i }).waitFor();
      assert.match(await dialog.innerText(), /Corals Anonymous/i);
      assert.match(await dialog.innerText(), /14 days/i, "the configured expiration must be visible");
      const layout = await page.evaluate(() => {
        const box = (selector) => {
          const rect = document.querySelector(selector).getBoundingClientRect();
          return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom };
        };
        return {
          dialog: box("dialog"),
          copy: box(".reef-signup-copy"),
          form: box(".reef-signup-step form"),
          art: box(".reef-signup-art"),
          close: box(".reef-signup-close"),
          scrollWidth: document.documentElement.scrollWidth,
          dialogScrollWidth: document.querySelector("dialog").scrollWidth,
          dialogClientWidth: document.querySelector("dialog").clientWidth,
          consentFont: parseFloat(getComputedStyle(document.querySelector(".reef-signup-consent")).fontSize),
        };
      });
      assert.ok(layout.dialog.x >= 0 && layout.dialog.right <= viewport.width);
      assert.ok(layout.dialog.y >= 0 && layout.dialog.bottom <= viewport.height);
      assert.ok(layout.close.width >= 40 && layout.close.height >= 40);
      assert.equal(layout.scrollWidth, viewport.width);
      assert.ok(layout.dialogScrollWidth <= layout.dialogClientWidth, "the popup never scrolls sideways");
      if (viewport.mobile) {
        assert.ok(layout.art.bottom <= layout.form.y, "mobile illustrated header stays above the form");
        assert.ok(layout.consentFont >= 12, "mobile consent stays readable");
      } else {
        assert.ok(layout.art.x > layout.copy.x, "desktop artwork should sit beside the form");
      }
      await page.screenshot({ path: path.join(screenshots, `popup-${viewport.width}x${viewport.height}.png`) });
      // Short screens may scroll vertically; the submit control must remain reachable.
      await page.locator(".reef-signup-submit").scrollIntoViewIfNeeded();
      assert.ok(await page.locator(".reef-signup-submit").isVisible());
      await dialog.evaluate((element) => { element.scrollTop = 0; });
      await page.getByRole("button", { name: "Close signup form", exact: true }).click();
      const launcher = page.getByRole("button", { name: "Open email signup — get 10% off", exact: true });
      assert.ok(await launcher.isVisible());
      const tab = await launcher.boundingBox();
      assert.ok(tab.x >= 0 && tab.x + tab.width <= viewport.width);
      assert.ok(tab.y >= 0 && tab.y + tab.height <= viewport.height);
      assert.ok(tab.height >= 44, "reopen tab remains easy to tap");
      await launcher.click();
      assert.ok(await dialog.isVisible());
      assert.equal(await launcher.isVisible(), false);
      await page.close();
    }
    const typing = await browser.newPage();
    const typingArtwork = watchArtwork(typing);
    await typing.addInitScript(() => { window.testTyping = true; });
    await typing.goto(url);
    const reopen = typing.getByRole("button", { name: "Open email signup — get 10% off", exact: true });
    await reopen.waitFor();
    assert.equal(await typing.locator("dialog[open]").count(), 0);
    assert.ok(await typing.getByRole("searchbox").evaluate(el => document.activeElement === el && el.value === "acropora"));
    assert.equal(await typing.evaluate(() => window.storefrontCalls.some(r => r.type === "FORM_VIEWED")), false);
    assert.deepEqual(typingArtwork, [], "typing in search does not preload a hidden offer");
    await reopen.click();
    await typing.getByRole("dialog").waitFor();
    await typing.close();

    for (const state of ["cart", "visible", "hidden", "offscreen"]) {
      const page = await browser.newPage();
      const requests = watchArtwork(page);
      await page.addInitScript(mode => { window.testOverlay = mode; }, state);
      await page.goto(url);
      await page.locator(".reef-signup-dialog").waitFor({ state: "attached" });
      assert.equal(await page.locator("dialog[open]").count(), ["hidden","offscreen"].includes(state) ? 1 : 0,
        "only active drawers or dialogs prevent automatic opening: " + state);
      if (state === "cart" || state === "visible") assert.deepEqual(requests, [], state);
      if (state === "cart") {
        assert.ok(await page.locator(".reef-signup-launcher").isHidden());
        await page.evaluate(() => document.body.classList.remove("ca-cart-drawer-open"));
        assert.ok(await page.locator(".reef-signup-launcher").isVisible());
      }
      await page.close();
    }

    const submitting = await browser.newPage();
    const failedArtwork = watchArtwork(submitting);
    await submitting.route(artUrl, route => route.abort());
    await submitting.goto(url);
    await submitting.evaluate(() => {
      window.respondToSignup = () => new Promise(resolve => {
        window.finishSignup = () => resolve(Response.json({ ok: true, completed: true, message: "Offer queued." }));
      });
    });
    const consent = submitting.locator('[name="consent"]');
    const submit = submitting.getByRole("button", { name: "Email me my code", exact: true });
    await submitting.getByRole("textbox", { name: "Email", exact: true }).fill("consent-test@example.com");
    assert.ok(await consent.evaluate(el => el.type === "checkbox" && el.required && !el.checked));
    await submit.click();
    assert.equal(await submitting.evaluate(() => window.storefrontCalls.some(r => r.action === "signup")), false);
    await consent.check();
    await submit.click();
    await submitting.waitForFunction(() => typeof window.finishSignup === "function");
    assert.ok(await submitting.locator(".reef-signup-submit").isDisabled());
    // A second submit event can arrive through the keyboard while the response is in flight.
    await submitting.locator("dialog form").evaluate(form => form.requestSubmit());
    assert.deepEqual(await submitting.evaluate(() => window.storefrontCalls
      .filter(r => r.action === "signup").map(r => r.emailConsent)), [true]);
    await submitting.evaluate(() => window.finishSignup());
    const success = submitting.getByRole("heading", { name: /Check your inbox/i });
    await success.waitFor();
    assert.ok(failedArtwork.includes(artUrl), "signup succeeds even when the artwork fails");
    assert.ok(await success.evaluate(el => document.activeElement === el), "success must receive keyboard focus");
    await submitting.getByRole("button", { name: "Back to shopping", exact: true }).click();
    await submitting.locator("dialog[open]").waitFor({ state: "hidden" });
    assert.equal(await submitting.locator(".reef-signup-launcher").count(), 0);
    assert.equal(await submitting.evaluate(() => window.storefrontCalls.some(r => r.type === "FORM_DISMISSED")), false,
      "finishing signup is not a dismissal");
    await submitting.close();

    const retry = await browser.newPage();
    await retry.goto(url);
    await retry.evaluate(() => {
      const responses = [
        Response.json({ ok: true }), // Neither a completed signup nor a pending session.
        Response.json({ error: "Temporarily unavailable." }, { status: 503 }),
        Response.json({ ok: true, completed: true, message: "Offer queued." }),
      ];
      window.respondToSignup = () => responses.shift();
    });
    const retryAddress = retry.getByRole("textbox", { name: "Email", exact: true });
    await retryAddress.fill("retry@example.com");
    await retry.locator('[name="consent"]').check();
    const retrySubmit = retry.getByRole("button", { name: "Email me my code", exact: true });
    for (const failure of ["missing session", "HTTP 503"]) {
      await retrySubmit.click();
      await retry.locator(".reef-signup-status").filter({ hasText: /\S/ }).waitFor();
      assert.ok(await retrySubmit.isEnabled(), failure);
      assert.equal(await retryAddress.inputValue(), "retry@example.com", failure);
      assert.equal(await retry.evaluate(() => localStorage.getItem("reef-marketing-session")), null, failure);
      assert.equal(await retry.evaluate(() => localStorage.getItem("reef-marketing-submitted")), null, failure);
    }
    await retrySubmit.click();
    await retry.getByRole("heading", { name: /Check your inbox/i }).waitFor();
    assert.equal(await retry.evaluate(() => window.storefrontCalls.filter(r => r.action === "signup").length), 3);
    await retry.close();

    const paused = await browser.newPage();
    const pausedArtwork = watchArtwork(paused);
    await paused.addInitScript(() => {
      localStorage.setItem("reef-marketing-dismissed", String(Date.now()));
      window.testDismissalDays = 7;
    });
    await paused.goto(url);
    await paused.waitForTimeout(100);
    assert.equal(await paused.locator("dialog.reef-signup-dialog[open]").count(), 0);
    assert.ok(await paused.locator(".reef-signup-launcher").isVisible());
    assert.deepEqual(pausedArtwork, [], "the seven-day pause suppresses image loading");
    await Promise.all([
      paused.waitForResponse(artUrl),
      paused.locator(".reef-signup-launcher").click(),
    ]);
    assert.deepEqual(pausedArtwork, [artUrl], "reopening loads the illustration on demand");
    assert.ok(await paused.locator("dialog.reef-signup-dialog").isVisible(), "manual reopen bypasses the seven-day automatic pause");
    await paused.close();

    const repeat = await browser.newPage();
    const repeatArtwork = watchArtwork(repeat);
    await repeat.addInitScript(() => {
      localStorage.setItem("reef-marketing-dismissed", String(Date.now()));
      window.testDismissalDays = 0;
      window.testDelaySeconds = 25;
      window.testElapsedMs = 21500;
      window.testHoldDelay = true;
    });
    const [prefetch] = await Promise.all([repeat.waitForResponse(artUrl), repeat.goto(url)]);
    assert.equal(prefetch.status(), 200);
    await prefetch.finished();
    assert.deepEqual(await repeat.evaluate(() => window.testTimeoutDelays), [3500],
      "time spent loading the page and settings counts toward the configured delay");
    assert.equal(await repeat.locator("dialog[open]").count(), 0, "artwork loads before the offer opens");
    await repeat.evaluate(() => { window.releasePopupTimer(); });
    await repeat.locator("dialog.reef-signup-dialog").waitFor();
    await repeat.evaluate(() => Promise.all(document.querySelector("dialog").getAnimations().map(a => a.finished)));
    assert.deepEqual(repeatArtwork, [artUrl], "opening reuses the downloaded image");
    await repeat.close();
    for (const state of ["cart", "dismissed", "submitted"]) {
      const during = await browser.newPage();
      await during.addInitScript(() => {
        window.testHoldDelay = true;
        window.testElapsedMs = 1200;
        window.testDelaySeconds = 5;
      });
      await during.goto(url);
      await during.waitForFunction(() => typeof window.releasePopupTimer === "function");
      await during.evaluate(change => {
        if (change === "cart") document.body.classList.add("ca-cart-drawer-open");
        else localStorage.setItem("reef-marketing-" + change, String(Date.now()));
        window.releasePopupTimer();
      }, state);
      assert.equal(await during.locator("dialog[open]").count(), 0, state + " during countdown");
      assert.equal(await during.evaluate(() => window.storefrontCalls.some(r => r.type === "FORM_VIEWED")), false);
      assert.equal(await during.locator(".reef-signup-launcher").count(), state === "submitted" ? 0 : 1);
      await during.close();
    }
    for (const enabled of [true, false]) {
      const late = await browser.newPage();
      const requests = watchArtwork(late);
      await late.addInitScript(on => {
        window.testEnabled = on;
        window.testElapsedMs = 7100;
        window.testDelaySeconds = 5;
      }, enabled);
      await late.goto(url);
      assert.equal(await late.evaluate(() => window.testTimeoutDelays.some(ms => ms > 0)), false,
        "settings after the deadline never add a second countdown");
      if (enabled) {
        await late.locator("dialog[open]").waitFor();
        assert.equal(await late.evaluate(() => window.storefrontCalls.filter(r => r.type === "FORM_VIEWED").length), 1);
      } else {
        assert.equal(await late.locator(".reef-signup-dialog, .reef-signup-launcher").count(), 0);
        assert.deepEqual(requests, [], "disabled configuration blocks both the popup and its artwork");
      }
      await late.close();
    }
    for (const mode of ["subscribed", "not-subscribed"]) {
      const page = await browser.newPage();
      await page.goto(url + "?customer=" + mode);
      await page.waitForTimeout(100);
      assert.equal(await page.locator("dialog.reef-signup-dialog, .reef-signup-launcher").count(), 0, "all signed-in customers stay hidden");
      await page.close();
    }
    const returning = await browser.newPage();
    await returning.goto(url);
    await returning.locator(".reef-signup-close").click();
    await returning.reload();
    await returning.waitForTimeout(100);
    assert.equal(await returning.locator("dialog.reef-signup-dialog[open]").count(), 0, "dismissal survives navigation");
    assert.ok(await returning.locator(".reef-signup-launcher").isVisible());
    await returning.evaluate(() => {
      localStorage.setItem("reef-marketing-dismissed", String(Date.now() - 8 * 86400000));
    });
    await returning.reload();
    await returning.locator("dialog.reef-signup-dialog").waitFor();
    await returning.locator('[name="email"]').fill("popup-test@example.com");
    await returning.locator('[name="consent"]').check();
    await returning.locator('[type="submit"]').click();
    await returning.getByRole("heading", { name: /Check your inbox/i }).waitFor();
    await returning.reload();
    await returning.waitForTimeout(100);
    assert.equal(await returning.locator("dialog.reef-signup-dialog").count(), 0, "completed signup stays hidden");
    assert.equal(await returning.locator(".reef-signup-launcher").count(), 0, "completed signup hides the corner tab too");
    await returning.close();
    const pending = await browser.newPage();
    await pending.addInitScript(() => {
      localStorage.setItem("reef-marketing-session", "test-pending-session");
      localStorage.setItem("reef-marketing-session-at", String(Date.now()));
      localStorage.setItem("reef-marketing-dismissed", String(Date.now()));
    });
    await pending.goto(url);
    await pending.waitForTimeout(100);
    assert.equal(await pending.evaluate(() => window.testTimeoutDelays.some(ms => ms > 0)), false,
      "a pending confirmation bypasses the normal page delay");
    assert.equal(await pending.locator("dialog.reef-signup-dialog[open]").count(), 0, "pending confirmation respects dismissal");
    assert.ok(await pending.locator(".reef-signup-launcher").isVisible());
    await pending.close();
    const cookies = await browser.newPage();
    await cookies.addInitScript(() => {
      Object.defineProperty(window, "localStorage", { get() { throw Error("Storage disabled"); } });
    });
    await cookies.goto(url);
    await cookies.locator(".reef-signup-close").click();
    await cookies.reload();
    await cookies.waitForTimeout(100);
    assert.equal(await cookies.locator("dialog.reef-signup-dialog[open]").count(), 0, "cookie fallback remembers dismissal");
    assert.ok(await cookies.locator(".reef-signup-launcher").isVisible());
    await cookies.close();
    for (const width of [390, 320]) {
      const page = await browser.newPage({ viewport: { width, height: 700 } });
      await page.goto(url);
      await page.locator("dialog.reef-signup-dialog").waitFor();
      await page.evaluate(() => {
        const original = window.fetch;
        window.signupChecks = [];
        window.fetch = async (url, init) => {
          const body = JSON.parse(init.body);
          if (body.action !== "signup") return original(url, init);
          window.signupChecks.push(body);
          return Response.json(window.signupChecks.length === 1
            ? { emailSuggestion: "test@gmail.com" }
            : { completed: true, message: "Offer queued." });
        };
      });
      await page.getByRole("textbox", { name: "Email", exact: true }).fill("test@gmial.com");
      await page.locator('[name="consent"]').check();
      await page.getByRole("button", { name: "Email me my code", exact: true }).click();
      await page.getByRole("button", { name: "Keep my address", exact: true }).waitFor();
      assert.equal(await page.locator('[name="email"]').inputValue(), "test@gmial.com");
      assert.ok(await page.evaluate(() => document.querySelector("dialog").scrollWidth <= document.querySelector("dialog").clientWidth));
      await page.getByRole("button", { name: "Use test@gmail.com", exact: true }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(screenshots, `popup-email-suggestion-${width}.png`) });
      await page.getByRole("button", { name: "Use test@gmail.com", exact: true }).click();
      await page.getByRole("heading", { name: /Check your inbox/i }).waitFor();
      assert.equal(await page.evaluate(() => window.signupChecks[1].email), "test@gmail.com");
      await page.close();
    }
    // All Cloudflare and signup traffic is simulated. No production tokens,
    // customer addresses or campaigns are used in this fixture.
    const challengeScript = `
      window.checks = [];
      window.removedChecks = [];
      window.turnstile = {
        render: (mount, options) => {
          const id = window.checks.push(options);
          const interactive = document.createElement("div");
          interactive.setAttribute("role", "group");
          const label = document.createElement("label");
          const checkbox = document.createElement("input");
          checkbox.type = "checkbox";
          label.append(checkbox, " Verify you are human");
          interactive.append(label);
          interactive.style.cssText = "background:#fafafa;border:1px solid #ccc;display:grid;place-content:center";
          interactive.style.width = options.size === "compact" ? "150px" : "300px";
          interactive.style.height = options.size === "compact" ? "140px" : "65px";
          mount.append(interactive);
          options["before-interactive-callback"]();
          return id;
        },
        remove: id => window.removedChecks.push(id),
      };
    `;
    const challengeURL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    for (const width of [320, 390]) {
      const page = await browser.newPage({
        viewport: { width, height: 440 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
      });
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
      await cdp.send("Network.enable");
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false, latency: 350, downloadThroughput: 75000, uploadThroughput: 25000,
      });
      await page.addInitScript(() => { window.testProtection = "challenge"; });
      await page.route("https://challenges.cloudflare.com/**", async route => {
        assert.equal(route.request().url(), challengeURL);
        await new Promise(resolve => setTimeout(resolve, 800));
        await route.fulfill({ contentType: "application/javascript", body: challengeScript });
      });
      await page.goto(url);
      const dialog = page.locator("dialog.reef-signup-dialog");
      await dialog.locator('[name="email"]').fill("slow-network@example.com");
      await dialog.locator('[name="consent"]').check();
      await dialog.locator(".reef-signup-submit").tap();
      await dialog.locator(".reef-signup-check").waitFor({ state: "attached" });
      assert.ok(await dialog.locator(".reef-signup-submit").isDisabled());
      const fixture = dialog.locator(".reef-signup-check input");
      await fixture.waitFor();
      await page.waitForFunction(() => {
        const box = document.querySelector(".reef-signup-check").getBoundingClientRect();
        const modal = document.querySelector("dialog").getBoundingClientRect();
        return box.top >= modal.top && box.bottom <= modal.bottom + 1;
      }, null, { timeout: 3500 });
      assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth && d.scrollHeight > d.clientHeight));
      await fixture.tap();
      assert.ok(await fixture.isChecked());
      await dialog.evaluate(d => {d.scrollTop = d.scrollHeight;});
      assert.ok(await dialog.evaluate(d => d.scrollTop > 0));
      await page.screenshot({ path: path.join(screenshots, "popup-challenge-" + width + ".png") });
      await dialog.evaluate(d => {d.scrollTop = 0;});
      assert.ok(await dialog.locator(".reef-signup-close").evaluate(el => {
        const box = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
      }));
      await dialog.locator(".reef-signup-close").tap();
      await dialog.waitFor({ state: "hidden" });
      assert.equal(await page.evaluate(() => window.storefrontCalls.filter(r => r.action === "signup").length), 0);
      assert.deepEqual(await page.evaluate(() => window.removedChecks), [1]);
      await page.close();
    }
    for (const width of [320, 390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: width === 320 ? 568 : 760 } });
      let loaded = 0;
      await page.route("https://challenges.cloudflare.com/**", async route => {
        assert.equal(route.request().url(), challengeURL);
        loaded++;
        if (loaded === 1) return route.abort();
        await route.fulfill({ contentType: "application/javascript", body: challengeScript });
      });
      await page.addInitScript(() => {
        window.testProtection = "challenge";
        const replies = [
          () => Response.json({ refreshSignup: true }, { status: 409 }),
          () => Response.json({ challengeRequired: true }, { status: 403 }),
          () => Response.json({ emailSuggestion: "corrected@example.com" }),
          () => Response.json({ completed: true }),
        ];
        window.respondToSignup = () => replies.shift()();
      });
      await page.goto(url);
      const dialog = page.locator("dialog.reef-signup-dialog");
      const email = dialog.locator('[name="email"]');
      const submit = dialog.locator(".reef-signup-submit");
      await email.fill("before@example.com");
      assert.match(await submit.innerText(), /Send confirmation email/i);
      assert.match(await dialog.innerText(), /14 days/i);
      await submit.click();
      assert.equal(loaded, 0, "Cloudflare only loads after a valid opt-in submit");
      await dialog.locator('[name="consent"]').check();
      await submit.click();
      const status = dialog.getByRole("status");
      await status.filter({ hasText: /try again/i }).waitFor();
      assert.equal(loaded, 1);
      assert.ok(await submit.isEnabled(), "blocked challenge script is retryable");
      const checkNumber = n => page.waitForFunction(n => window.checks?.length === n, n);
      await submit.click();
      await checkNumber(1);
      assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth), "interactive challenge stays inside the dialog");
      assert.equal(await page.evaluate(() => window.checks[0].size), width === 320 ? "compact" : "normal");
      await page.evaluate(() => window.checks[0]["expired-callback"]());
      await status.filter({ hasText: /try again/i }).waitFor();
      await submit.click();
      await checkNumber(2);
      await dialog.locator(".reef-signup-close").click();
      await page.evaluate(() => window.checks[1].callback("stale"));
      assert.equal(await page.evaluate(() => window.storefrontCalls.filter(r => r.action === "signup").length), 0);
      await page.locator(".reef-signup-launcher").click();
      assert.equal(await email.inputValue(), "before@example.com");
      for (const n of [3, 4, 5]) {
        await submit.click();
        await checkNumber(n);
        assert.ok(await submit.isDisabled());
        await page.evaluate(n => window.checks[n - 1].callback("proof-" + n), n);
        if (n < 5) {
          await status.filter({ hasText: n === 3 ? /expired/i : /verify/i }).waitFor();
          assert.ok(await submit.isEnabled(), "challenge errors allow a fresh attempt");
        }
      }
      await dialog.getByRole("button", { name: "Use corrected@example.com" }).click();
      await checkNumber(6);
      await page.evaluate(() => window.checks[5].callback("proof-6"));
      await dialog.getByRole("heading", { name: /Check your inbox/i }).waitFor();
      assert.match(await dialog.innerText(), /Confirm your email to get your 10% code/i);
      assert.match(await dialog.innerText(), /24 hours/i);
      assert.doesNotMatch(await dialog.innerText(), /Thanks for joining/i);
      const state = await page.evaluate(() => ({
        accepted: localStorage.getItem("reef-marketing-submitted"),
        requests: window.storefrontCalls.filter(c => c.action === "signup"),
        leaked: window.storefrontCalls.some(c => c.action !== "signup" && ("signupTicket" in c || "turnstileToken" in c)),
        widgets: window.checks.map(c => [c.sitekey, c.action, c["response-field"]]),
        removed: window.removedChecks,
        stored: JSON.stringify(localStorage) + document.cookie,
      }));
      assert.equal(state.accepted, null);
      assert.doesNotMatch(state.stored, /proof-|ticket-|@example/);
      assert.equal(state.leaked, false);
      assert.deepEqual(state.requests.map(c => c.turnstileToken), ["proof-3", "proof-4", "proof-5", "proof-6"]);
      assert.deepEqual(state.requests.map(c => c.signupTicket), ["ticket-1", "ticket-2", "ticket-2", "ticket-2"]);
      assert.ok(state.requests.every(c => Number.isInteger(c.elapsedMs) && c.elapsedMs > 0));
      assert.equal(state.requests[3].email, "corrected@example.com");
      assert.ok(state.widgets.every(([k, a, r]) => k === "fixture-key" && a === "signup" && !r));
      assert.deepEqual(state.removed, [1, 2, 3, 4, 5, 6]);
      assert.equal(loaded, 2);
      await page.screenshot({ path: path.join(screenshots, "popup-confirm-" + width + ".png") });
      await dialog.getByRole("button", { name: "Back to shopping" }).click();
      await page.reload();
      await page.locator(".reef-signup-launcher").waitFor();
      assert.equal(await page.locator("dialog[open]").count(), 0, "unconfirmed signups do not immediately prompt again");
      await page.locator(".reef-signup-launcher").click();
      await email.waitFor();
      assert.equal(loaded, 2, "manual reopen does not contact Cloudflare before consent");
      await page.close();
    }
    const standalone = await browser.newPage();
    await standalone.addInitScript(() => { window.testProtection = "ticket"; });
    await standalone.goto(url);
    await standalone.locator('[name="email"]').fill("request@example.com");
    await standalone.locator('[name="consent"]').check();
    await standalone.locator(".reef-signup-submit").click();
    await standalone.getByRole("heading", { name: /Check your inbox/i }).waitFor();
    assert.equal(await standalone.evaluate(() => window.storefrontCalls.find(c => c.action === "signup").signupTicket), "ticket-1");
    assert.equal(await standalone.locator('script[src*="challenges.cloudflare.com"]').count(), 0);
    await standalone.getByRole("button", { name: "Try a different email" }).click();
    assert.equal(await standalone.locator('[name="email"]').inputValue(), "");
    assert.ok(!(await standalone.locator('[name="consent"]').isChecked()));
    await standalone.close();
    console.log("Popup desktop and mobile checks passed, including double opt-in, challenge retries, consent, focus, duplicate submissions and email correction.");
    console.log("Screenshots:", screenshots);
  } finally {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
