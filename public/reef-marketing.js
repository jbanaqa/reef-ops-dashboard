/* Install with data-endpoint pointing to /api/marketing/storefront. */
(() => {
  const script = document.currentScript,
    endpoint = script?.dataset.endpoint;
  if (!endpoint) return;
  if (window.reefMarketingPopupLoaded) return;
  window.reefMarketingPopupLoaded = true;
  // Keep preference cookies as a fallback when browser storage is unavailable.
  const cookie = (k) => {
    try {
      const entry = document.cookie.split("; ").find((v) => v.startsWith(encodeURIComponent(k) + "="));
      return entry ? decodeURIComponent(entry.slice(entry.indexOf("=") + 1)) : null;
    } catch { return null; }
  };
  const storage = {
    get: (k) => {
      try {
        return localStorage.getItem(k) || cookie(k);
      } catch {
        return cookie(k);
      }
    },
    set: (k, v) => {
      try {
        localStorage.setItem(k, v);
      } catch {}
      try { document.cookie = `${encodeURIComponent(k)}=${encodeURIComponent(v)}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`; } catch {}
    },
    remove: (k) => {
      try {
        localStorage.removeItem(k);
      } catch {}
      try { document.cookie = `${encodeURIComponent(k)}=; Path=/; Max-Age=0; SameSite=Lax`; } catch {}
    },
  };
  const anonymousId = storage.get("reef-marketing-anon") || crypto.randomUUID();
  storage.set("reef-marketing-anon", anonymousId);
  const artwork = (() => {
    try {
      return new URL("welcome-popup-art.webp", script.src).href;
    } catch {
      return "";
    }
  })();
  const post = async (body) => {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, anonymousId }),
      ...((body.action === "signup" || body.action === "config") && typeof window.AbortSignal?.timeout === "function"
        ? { signal: AbortSignal.timeout(30000) } : {}),
    });
    const data = await response.json();
    if (!response.ok) {
      const error = Error("Signup is temporarily unavailable.");
      if (response.status === 429)
        error.publicMessage = "Please wait a few minutes before trying again.";
      else if (response.status === 409 && data?.refreshSignup) {
        error.publicMessage = "This form has expired. Please try again to refresh it.";
        error.refreshSignup = true;
      } else if (data?.challengeRequired)
        error.publicMessage = "We couldn’t verify this request. Please try again.";
      else if (response.status === 400 && /email (address|domain)/i.test(data?.error || ""))
        error.publicMessage = "Please check the spelling of your email address and try again.";
      throw error;
    }
    return data;
  };
  const event = (type) =>
    post({
      action: "event",
      type,
      id: crypto.randomUUID(),
      device: innerWidth < 700 ? "mobile" : "desktop",
    }).catch(() => {});
  // Invoke behavior tracking only after the storefront grants analytics permission.
  window.reefMarketingEvent = (type, productId) =>
    post({ action: "event", type, productId, id: crypto.randomUUID() }).catch(
      () => {},
    );
  let pending = storage.get("reef-marketing-session");
  const sessionAt = Number(storage.get("reef-marketing-session-at") || 0);
  if (pending && (!sessionAt || Date.now() - sessionAt >= 86400000)) {
    storage.remove("reef-marketing-session");
    storage.remove("reef-marketing-session-at");
    pending = null;
  }
  const subscribed = script.dataset.emailSubscriber === "true" ||
    script.dataset.knownCustomer === "true";
  if (
    subscribed || storage.get("reef-marketing-submitted")
  )
    return;
  (async () => {
      let singleOptIn = false;
      let emailConfirmationRequired = false;
      let turnstileSiteKey, signupTicket, refreshTicket = false;
      const readSettings = async () => {
        const config = await post({ action: "config" });
        if (!config.enabled) throw Error("Signup disabled");
        singleOptIn = config.singleOptIn === true;
        emailConfirmationRequired = config.emailConfirmationRequired === true;
        turnstileSiteKey = config.turnstileSiteKey;
        signupTicket = config.signupTicket;
        refreshTicket = false;
        return config;
      };
      let firstShownAt, cancelChallenge, openCount = 0;
      let couponDays = 14;
      let dismissalDays = 7;
      let delaySeconds = 10;
      try {
        const config = await readSettings();
        couponDays = config.couponDays || 14;
        dismissalDays = Number.isInteger(config.dismissalDays)
          ? Math.max(0, Math.min(30, config.dismissalDays))
          : 7;
        delaySeconds = Number.isInteger(config.delaySeconds)
          ? Math.max(0, Math.min(300, config.delaySeconds))
          : 10;
      } catch {
        return;
      }
      const requestedRecently = () =>
        Date.now() - Number(storage.get("reef-marketing-requested") || 0) < 86400000;
      const dismissed = () => requestedRecently() || dismissalDays > 0 &&
        Date.now() - Number(storage.get("reef-marketing-dismissed") || 0) <
          dismissalDays * 86400000;
      const launcherOnly = () => {
        if (dismissed() || document.activeElement?.matches("input, textarea, select") ||
            document.activeElement?.isContentEditable ||
            document.querySelector(".ca-cart-drawer-open, .m-cart-drawer--active, .ca-mobile-menu-open")) return true;
        return [...document.querySelectorAll('dialog[open], [role="dialog"][aria-modal="true"]')]
          .some(el => {
            if (el.closest('[hidden], [inert], [aria-hidden="true"]') || getComputedStyle(el).visibility === "hidden") return false;
            const box = el.getBoundingClientRect();
            return box.width > 0 && box.height > 0 && box.right > 0 && box.left < innerWidth && box.bottom > 0 && box.top < innerHeight;
          });
      };
      // Count deferred script execution and the settings request toward the page delay.
      const remaining = pending ? 0 : delaySeconds * 1000 - performance.now();
      if (remaining > 0) {
        const deadline = new Promise(resolve => setTimeout(resolve, remaining));
        if (artwork && !storage.get("reef-marketing-submitted") && !launcherOnly()) {
          const image = new Image();
          image.fetchPriority = "low";
          image.decoding = "async";
          image.src = artwork;
        }
        await deadline;
      }
      if (storage.get("reef-marketing-submitted")) return;
      const style = document.createElement("style");
      style.textContent = `
        .reef-signup-launcher, .reef-signup-dialog {
          --reef-ink: #103949;
          --reef-sea: #087777;
          --reef-heading: var(--font-stack-header, "Trebuchet MS"), Arial, sans-serif;
          color: var(--reef-ink);
          font: 400 16px/1.45 "Segoe UI", system-ui, sans-serif;
          text-align: left;
          letter-spacing: normal;
          box-sizing: border-box;
          color-scheme: light;
        }
        .reef-signup-launcher {
          position: fixed;
          left: max(16px, env(safe-area-inset-left));
          bottom: max(16px, env(safe-area-inset-bottom));
          z-index: 10000;
          display: inline-flex;
          align-items: center;
          gap: 9px;
          min-height: 46px;
          max-width: calc(100vw - 32px);
          padding: 10px 18px;
          border-radius: 999px;
          border: 1px solid #ffffffbf;
          box-shadow: 0 4px 18px #062b3c35;
          color: white;
          background: var(--reef-ink);
          font-size: 15px;
          font-weight: 700;
          cursor: pointer;
        }
        .reef-signup-launcher svg { color: #77ece0; }
        .reef-signup-launcher[hidden], .reef-signup-dialog [hidden] { display: none !important; }
        :is(.ca-cart-drawer-open, .ca-mobile-menu-open) .reef-signup-launcher { display: none; }
        dialog.reef-signup-dialog {
          width: min(714px, calc(100vw - 40px));
          max-width: none;
          max-height: calc(100vh - 36px);
          max-height: calc(100dvh - 36px);
          margin: auto;
          padding: 0;
          border: 0;
          border-radius: 26px;
          background: white;
          overflow: auto;
          overscroll-behavior: contain;
          box-shadow: 0 18px 80px #001f3552;
        }
        .reef-signup-dialog::backdrop {
          background: rgb(5 31 44 / 58%);
          backdrop-filter: blur(3px);
        }
        html:has(.reef-signup-dialog[open]) { overflow: hidden; }
        .reef-signup-dialog *, .reef-signup-dialog *::before, .reef-signup-dialog *::after { box-sizing: border-box; }
        .reef-signup-dialog :is(p, h2, form, label) { margin: 0; padding: 0; color: inherit; font: inherit; text-transform: none; letter-spacing: normal; }
        .reef-signup-dialog button { font: inherit; text-transform: none; letter-spacing: normal; cursor: pointer; border: none; margin: 0; }
        .reef-signup-dialog :is(button,input):focus-visible, .reef-signup-launcher:focus-visible { outline: 3px solid #087777; outline-offset: 3px; }
        .reef-signup-launcher:focus-visible { outline-color: #f3ad4c; }
        .reef-signup-dialog svg, .reef-signup-launcher svg { display: block; flex-shrink: 0; }
        .reef-signup-shell {
          position: relative;
          display: grid;
          grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr);
          grid-template-rows: 1fr auto auto 1fr;
          min-height: 496px;
          isolation: isolate;
        }
        .reef-signup-art {
          position: relative;
          grid-area: 1 / 2 / -1 / -1;
          overflow: hidden;
          background: #70dce0;
          z-index: -1;
        }
        .reef-signup-art::before {
          content: "";
          position: absolute;
          inset: 0;
          background: var(--reef-signup-artwork, none) center / cover no-repeat;
        }
        .reef-signup-art .reef-signup-wave { position: absolute; left: -1px; top: 0; width: 24px; height: 100%; }
        .reef-signup-art .reef-signup-crest { display: none; }
        .reef-signup-dialog .reef-signup-close {
          display: grid;
          place-items: center;
          position: absolute;
          z-index: 2;
          right: 13px;
          top: 13px;
          width: 44px;
          height: 44px;
          padding: 0;
          color: var(--reef-ink);
          background: rgb(255 255 255 / 94%);
          border: 1px solid #123d4d14;
          box-shadow: 0 2px 10px #14384612;
          border-radius: 50%;
        }
        .reef-signup-dialog .reef-signup-close:hover { background: var(--reef-ink); color: white; }
        .reef-signup-copy, .reef-signup-step, .reef-signup-status { grid-column: 1; padding-inline: 40px 31px; min-width: 0; }
        .reef-signup-copy { grid-row: 2; padding-top: 37px; }
        .reef-signup-dialog .reef-signup-brand {
          display: flex;
          align-items: center;
          gap: 9px;
          color: var(--reef-sea);
          font: 750 11px/1.3 "Segoe UI", system-ui, sans-serif;
          text-transform: uppercase;
          letter-spacing: 1.6px;
        }
        .reef-signup-dialog .reef-signup-title {
          display: block;
          margin-top: 17px;
          font: 700 34px/1.08 var(--reef-heading);
          letter-spacing: -1.1px;
          color: var(--reef-ink);
          outline: none;
          text-wrap: balance;
        }
        .reef-signup-discount {
          position: relative;
          display: table;
          color: #cd4426;
          font-size: 71px;
          letter-spacing: -3px;
          line-height: .99;
          margin-bottom: 4px;
        }
        .reef-signup-discount svg { position: absolute; width: 38px; height: 38px; left: calc(100% + 10px); top: 4px; }
        .reef-signup-step { grid-row: 3; padding-bottom: 32px; overflow-wrap: anywhere; }
        .reef-signup-step .reef-signup-intro { margin: 13px 0 21px; color: #425e68; font-size: 16px; line-height: 1.44; text-wrap: balance; }
        .reef-signup-step form { display: grid; grid-template-columns: minmax(0,1fr); gap: 15px; }
        .reef-signup-check { display: flex; justify-content: center; min-width: 0; }
        .reef-signup-step .reef-signup-field { position: relative; display: block; }
        .reef-signup-field svg { position: absolute; top: 50%; left: 16px; transform: translateY(-50%); pointer-events: none; color: #51717d; }
        .reef-signup-field input, .reef-signup-step input[type="tel"] {
          appearance: none;
          display: block;
          margin: 0; padding: 0 12px 0 46px;
          width: 100%; min-width: 0; height: 52px;
          border: 1px solid #91aab3; border-radius: 12px;
          background: #fff; box-shadow: none;
          font: inherit; font-size: 16px; color: var(--reef-ink);
        }
        .reef-signup-step input[type="tel"] { padding-left: 15px; }
        .reef-signup-field input::placeholder { color: #58717c; opacity: 1; }
        .reef-signup-field input:focus { border-color: var(--reef-sea); }
        .reef-signup-field input[aria-invalid=true] { border-color: #ac3320; }
        .reef-signup-step .reef-signup-consent {
          display: flex;
          align-items: flex-start;
          gap: 11px;
          font-size: 14px;
          line-height: 1.45;
          color: #3e5963;
          text-wrap: balance;
          cursor: pointer;
        }
        .reef-signup-consent input[type=checkbox] {
          flex: none; appearance: auto; margin: 1px 0 0;
          width: 18px; height: 18px; accent-color: var(--reef-sea); cursor: pointer;
        }
        .reef-signup-step button {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 10px;
          background: var(--reef-ink);
          color: #fff;
          border-radius: 12px;
          width: 100%;
          min-height: 52px;
          padding: 12px 15px;
          font-weight: 700;
          line-height: 1.3;
          text-align: center;
          overflow-wrap: anywhere;
        }
        .reef-signup-step button:hover, .reef-signup-launcher:hover { background: #095762; }
        .reef-signup-step button:disabled { opacity: .7; cursor: wait; }
        .reef-signup-step .reef-signup-validity {
          display: flex; align-items: center; justify-content: center; gap: 6px;
          margin: 12px 0 0; font-size: 13px; color: #4e666f; text-align: center;
        }
        .reef-signup-dialog .reef-signup-status {
          grid-area: 4 / 1;
          padding: 0 31px 24px 40px;
          margin-top: -12px;
          font-size: 14px;
          color: #97351f;
          overflow-wrap: anywhere;
        }
        .reef-signup-status:empty { display: none; }
        .reef-signup-step .reef-signup-choice {
          display: grid; gap: 6px;
          font-size: 14px;
          color: #244b54;
          padding: 12px 14px 6px;
          border-radius: 12px;
          background: #e9f7f5;
        }
        .reef-signup-step .reef-signup-choice:empty { display: none; }
        .reef-signup-step .reef-signup-choice button { min-height: 44px; padding: 8px; font-size: 14px; }
        .reef-signup-step button.retry { background: transparent; color: var(--reef-ink); text-decoration: underline; min-height: 44px; font-size: 14px; }
        .reef-signup-dialog[data-stage=success] .reef-signup-title { font-size: 38px; }
        .reef-signup-step .reef-signup-success { margin: 19px 0; display: grid; gap: 10px; color: #3e5963; }
        .reef-signup-step .reef-signup-success strong { font-size: 18px; color: var(--reef-sea); }
        .reef-signup-dialog[data-stage=waiting] .reef-signup-step,
        .reef-signup-dialog[data-stage=sms] .reef-signup-step { padding-top: 22px; }
        .reef-signup-dialog[data-stage=waiting] .reef-signup-step > p:first-child { margin-bottom: 18px; }
        .reef-signup-dialog[data-stage=sms] label { font-size: 14px; }
        @media (min-width: 661px) and (max-height: 560px) {
          .reef-signup-shell { min-height: 0; }
          .reef-signup-copy { padding-top: 22px; }
          .reef-signup-discount { font-size: 52px; }
          .reef-signup-step { padding-bottom: 18px; }
        }
        @media (max-width: 660px) {
          dialog.reef-signup-dialog {
            width: min(410px, calc(100vw - 28px));
            max-height: calc(100vh - 24px); max-height: calc(100dvh - 24px);
            border-radius: 23px;
          }
          .reef-signup-shell { grid-template-columns: 1fr; grid-template-rows: auto auto auto; min-height: 0; }
          .reef-signup-art { grid-area: 1 / 1; background: #95e7e6; }
          .reef-signup-art::before {
            left: auto;
            width: min(40%,138px);
            background-position: right 22%;
            background-size: 100% auto;
            mask-image: linear-gradient(90deg,transparent,#000 23%);
          }
          .reef-signup-art .reef-signup-wave { display: none; }
          .reef-signup-art .reef-signup-crest { display: block; position: absolute; width: 100%; height: 20px; bottom: -1px; }
          .reef-signup-dialog .reef-signup-close { top: 9px; right: 9px; width: 40px; height: 40px; }
          .reef-signup-copy { grid-area: 1 / 1; padding: 22px 20px 29px; display: flex; flex-direction: column; justify-content: center; min-height: 160px; }
          .reef-signup-dialog .reef-signup-brand { font-size: 10px; gap: 5px; letter-spacing: 1px; color: #104c53; }
          .reef-signup-brand svg { width: 19px; }
          .reef-signup-dialog .reef-signup-title { font-size: clamp(17px, 5.45vw, 23px); margin-top: 10px; letter-spacing: -.65px; }
          .reef-signup-dialog[data-stage=success] .reef-signup-title { width: 53%; font-size: clamp(25px, 7.8vw, 32px); }
          .reef-signup-discount { color: #103949; font-size: clamp(40px, 12vw, 55px); letter-spacing: -2.1px; margin-bottom: 6px; }
          .reef-signup-discount svg { display: none; }
          .reef-signup-step { grid-row: 2; padding: 0 22px 22px; }
          .reef-signup-step .reef-signup-intro { margin: 9px 0 18px; font-size: 15px; }
          .reef-signup-step form { gap: 14px; }
          .reef-signup-dialog .reef-signup-status { grid-area: 3 / 1; margin-top: -5px; padding: 0 22px 20px; }
          .reef-signup-step .reef-signup-success { margin-top: 8px; }
        }
        @media (max-width: 355px), (max-width: 660px) and (max-height: 600px) {
          .reef-signup-copy { min-height: 144px; padding: 16px 16px 23px; }
          .reef-signup-art::before { width: min(40%,126px); background-position: right 16%; }
          .reef-signup-dialog .reef-signup-brand { font-size: 9px; letter-spacing: .75px; }
          .reef-signup-brand svg { display: none; }
          .reef-signup-step { padding: 0 17px 17px; }
          .reef-signup-step .reef-signup-intro { margin: 7px 0 13px; font-size: 14px; }
          .reef-signup-step form { gap: 12px; }
          .reef-signup-step .reef-signup-consent { font-size: 13px; }
        }
        @media (prefers-reduced-motion: no-preference) {
          .reef-signup-dialog[open] { animation: reef-signup-in .2s ease-out; }
          @keyframes reef-signup-in { from { opacity: 0; transform: translateY(7px); } }
        }
      `;
      const icon = (size, paths) =>
        '<svg aria-hidden="true" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + paths + '</svg>';
      const waves = icon(25, '<path d="M2 7q2.5-3 5 0t5 0 5 0 5 0M2 12q2.5-3 5 0t5 0 5 0 5 0M2 17q2.5-3 5 0t5 0 5 0 5 0"/>');
      const gift = icon(19, '<path d="M3 8h18v4H3zM5 12v9h14v-9M12 8v13M12 8C3 8 5 2 8 3c2 0 4 5 4 5s2-5 4-5c3-1 5 5-4 5Z"/>');
      const mail = icon(20, '<rect x="2" y="4" width="20" height="16" rx="3"/><path d="m3 6 9 7 9-7"/>');
      const arrow = icon(21, '<path d="M4 12h16m-7-7 7 7-7 7"/>');
      const clock = icon(15, '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>');
      const sparkles = icon(36, '<path stroke="none" fill="#08a6a1" d="M8 4q1 8 8 9-7 1-8 9-1-8-8-9 7-1 8-9Z"/><path stroke="none" fill="#ffab45" d="M18 0q.7 5.5 5 6-4.3.5-5 6-.7-5.5-5-6 4.3-.5 5-6Z"/>');
      const offer = '<span class="reef-signup-discount">10% off' + sparkles + '</span> your first order';
      const dialog = document.createElement("dialog");
      dialog.id = "reef-signup-dialog";
      dialog.className = "reef-signup-dialog";
      dialog.setAttribute("aria-labelledby", "reef-signup-title");
      const launcher = document.createElement("button");
      launcher.type = "button";
      launcher.className = "reef-signup-launcher";
      launcher.innerHTML = gift + "Get 10% off";
      launcher.setAttribute("aria-label", "Open email signup — get 10% off");
      launcher.setAttribute("aria-haspopup", "dialog");
      launcher.setAttribute("aria-controls", dialog.id);
      launcher.hidden = true;
      dialog.innerHTML =
        '<button type="button" class="reef-signup-close" aria-label="Close signup form">' + icon(21, '<path d="m6 6 12 12M6 18 18 6"/>') + '</button>' +
        '<div class="reef-signup-shell"><div class="reef-signup-copy">' +
        '<p class="reef-signup-brand">' + waves + 'Corals Anonymous</p>' +
        '<h2 class="reef-signup-title" id="reef-signup-title" tabindex="-1"></h2></div>' +
        '<div class="reef-signup-step"></div><p class="reef-signup-status" id="reef-signup-status" role="status" aria-live="polite"></p>' +
        '<div class="reef-signup-art" aria-hidden="true">' +
        '<svg class="reef-signup-wave" viewBox="0 0 24 500" preserveAspectRatio="none"><path fill="white" d="M0 0H13C-19 107 45 156 12 271S34 427 11 500H0Z"/></svg>' +
        '<svg class="reef-signup-crest" viewBox="0 0 360 20" preserveAspectRatio="none"><path fill="white" d="M0 8Q53 -5 130 8T280 9Q330 0 360 6V20H0Z"/></svg>' +
        '</div></div>';
      dialog.querySelector(".reef-signup-art").style.setProperty("--reef-signup-artwork", artwork
        ? `url("${artwork}")`
        : "none");
      const title = dialog.querySelector(".reef-signup-title"),
        panel = dialog.querySelector(".reef-signup-step"),
        status = dialog.querySelector('[role="status"]');
      let session = pending,
        closed = true,
        requested = false,
        completed = false;
      const focusTitle = () => {
        if (closed) return;
        dialog.scrollTop = 0;
        title.focus({ preventScroll: true });
      };
      const cleanup = () => {
        closed = true;
        cancelChallenge?.();
        window.removeEventListener("focus", refresh);
        window.removeEventListener("storage", syncPreferences);
        if (dialog.open) dialog.close();
        dialog.remove();
        launcher.remove();
        style.remove();
      };
      const finish = () => {
        completed = true;
        storage.set("reef-marketing-submitted", "1");
        storage.remove("reef-marketing-session");
        storage.remove("reef-marketing-session-at");
        session = null;
        launcher.remove();
        if (closed) cleanup();
      };
      const close = () => {
        if (closed) return;
        if (completed || storage.get("reef-marketing-submitted")) return cleanup();
        closed = true;
        cancelChallenge?.();
        if (!requested) {
          storage.set("reef-marketing-dismissed", String(Date.now()));
          event("FORM_DISMISSED");
        }
        dialog.close();
        launcher.hidden = false;
        launcher.focus({ preventScroll: true });
      };
      function syncPreferences(e) {
        if (e.key === "reef-marketing-submitted" && storage.get("reef-marketing-submitted")) {
          cleanup();
        } else if (!completed && (e.key === "reef-marketing-dismissed" || e.key === "reef-marketing-requested") && dismissed()) {
          closed = true;
          cancelChallenge?.();
          if (dialog.open) dialog.close();
          launcher.hidden = false;
        }
      }
      const open = () => {
        if (completed || storage.get("reef-marketing-submitted")) return cleanup();
        if (dialog.open) return;
        closed = false;
        launcher.hidden = true;
        dialog.showModal();
        openCount++;
        firstShownAt ??= performance.now();
        focusTitle();
        event("FORM_VIEWED");
        if (session) void refresh();
      };
      launcher.onclick = open;
      function success(heading, message) {
        finish();
        if (closed) return;
        dialog.dataset.stage = "success";
        title.textContent = heading;
        status.textContent = "";
        panel.innerHTML =
          '<div class="reef-signup-success"><strong>Thanks for joining us!</strong><p></p></div>' +
          '<button type="button">Back to shopping' + arrow + '</button>';
        panel.querySelector("p").textContent = message;
        panel.querySelector("button").onclick = close;
        focusTitle();
      }
      const sms = () => {
        dialog.dataset.stage = "sms";
        title.textContent = "Email confirmed";
        panel.innerHTML =
          '<p>Add optional text alerts:</p><form><label>Phone (include country code)<input name="phone" type="tel" required></label><label><input name="consent" type="checkbox" required> I agree to recurring automated marketing texts. Consent is not a condition of purchase. Message and data rates may apply. Reply STOP to cancel.</label><p><button type="submit">Sign up for texts</button><button type="button">No thanks</button></p></form>';
        const form = panel.querySelector("form");
        form.querySelector('[type="button"]').onclick = () => {
          finish();
          close();
        };
        form.onsubmit = async (e) => {
          e.preventDefault();
          const button = form.querySelector('[type="submit"]');
          if (button.disabled || closed || !form.reportValidity()) return;
          button.disabled = true;
          try {
            const f = new FormData(form);
            await post({
              action: "sms",
              session,
              phone: f.get("phone"),
              smsConsent: f.get("consent") === "on",
              timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            });
            finish();
            panel.textContent = "You are signed up for text alerts.";
            status.textContent = "";
          } catch (error) {
            status.textContent = error.message;
            button.disabled = false;
          }
        };
      };
      const waiting = () => {
        dialog.dataset.stage = "waiting";
        title.textContent = "Check your inbox";
        panel.innerHTML =
          '<p>If this address is eligible, check your inbox to confirm the email subscription.</p><button type="button">I confirmed my email</button><p><button type="button" class="retry">Use a different email or try again later</button></p>';
        panel.querySelector("button").onclick = refresh;
        panel.querySelector(".retry").onclick = () => {
          storage.remove("reef-marketing-session");
          storage.remove("reef-marketing-session-at");
          session = null;
          emailForm();
          focusTitle();
        };
      };
      async function refresh() {
        if (!session || closed || dialog.dataset.stage !== "waiting") return;
        const requested = session;
        try {
          const result = await post({ action: "status", session });
          if (closed || session !== requested || dialog.dataset.stage !== "waiting") return;
          if (result.confirmed) {
            if (result.purpose === "resubscribe") {
              success("Welcome back", "Your email subscription is active again.");
            } else if (result.smsEnabled) {
              status.textContent = "";
              sms();
              focusTitle();
            } else success("Email confirmed", "Your offer will arrive by email.");
          } else {
            status.textContent = result.known
              ? "Confirmation is still pending. Check your inbox, then try again."
              : "This signup cannot be resumed. You can request another email when eligible.";
          }
        } catch (error) {
          if (!closed && session === requested && dialog.dataset.stage === "waiting") status.textContent = error.message;
        }
      }
      // A confirmation request is not subscription consent. Dismiss for one day
      // and keep the launcher available if an address needs to be corrected.
      function confirmationSent() {
        requested = true;
        storage.set("reef-marketing-requested", String(Date.now()));
        dialog.dataset.stage = "success";
        title.textContent = "Check your inbox";
        status.textContent = "";
        panel.innerHTML =
          '<div class="reef-signup-success"><strong>One more step</strong>' +
          '<p>If you’re eligible, open the link from Corals Anonymous within 24 hours. Confirm your email to get your 10% code.</p></div>' +
          '<button type="button">Back to shopping' + arrow + '</button>' +
          '<button type="button" class="retry">Try a different email</button>';
        panel.querySelector("button").onclick = close;
        panel.querySelector(".retry").onclick = () => {
          emailForm();
          focusTitle();
        };
        focusTitle();
      }
      // Load Cloudflare only after a valid form submission. Each attempt has
      // its own widget and single-use token, including typo corrections.
      function verifySignup(button) {
        return new Promise((resolve, reject) => {
          const src = "https://challenges.cloudflare.com/turnstile/v0/api.js";
          const mount = document.createElement("div");
          mount.className = "reef-signup-check";
          button.before(mount);
          let widget, timer, settled = false;
          const existing = document.querySelector('script[src^="' + src + '"]');
          const loader = existing || document.createElement("script");
          const finishCheck = token => {
            if (settled) return;
            settled = true;
            cancelChallenge = undefined;
            clearTimeout(timer);
            loader.removeEventListener("load", render);
            loader.removeEventListener("error", failed);
            if (!existing && !window.turnstile) loader.remove();
            if (widget != null) {
              try { window.turnstile.remove(widget); } catch {}
            }
            mount.remove();
            if (token) resolve(token);
            else reject(Object.assign(Error("Verification failed"), {
              publicMessage: "We couldn’t verify this request. Please check your connection and try again.",
            }));
          };
          function failed() {
            finishCheck();
            return true;
          }
          function render() {
            if (settled) return;
            clearTimeout(timer);
            timer = setTimeout(failed, 120000);
            try {
              widget = window.turnstile.render(mount, {
                sitekey: turnstileSiteKey, action: "signup", theme: "light",
                size: mount.clientWidth < 300 ? "compact" : "normal",
                appearance: "interaction-only", retry: "never", "response-field": false,
                callback: finishCheck, "error-callback": failed,
                "expired-callback": failed, "timeout-callback": failed,
                "before-interactive-callback": () => {
                  if (settled) return;
                  button.textContent = "Complete the check above";
                  requestAnimationFrame(() => mount.scrollIntoView?.({ block: "nearest" }));
                },
              });
            } catch { failed(); }
          }
          cancelChallenge = failed;
          if (window.turnstile?.render) return render();
          timer = setTimeout(failed, 20000);
          loader.addEventListener("load", render);
          loader.addEventListener("error", failed);
          if (!existing) {
            loader.src = src + "?render=explicit";
            loader.async = true;
            document.head.append(loader);
          }
        });
      }
      function emailForm() {
        requested = false;
        dialog.dataset.stage = "email";
        title.innerHTML = offer;
        status.textContent = "";
        panel.innerHTML =
          '<p class="reef-signup-intro">Get weekly deals, new coral drops, and restock alerts in your inbox.</p>' +
          '<form><label class="reef-signup-field">' + mail +
          '<input name="email" type="email" autocomplete="email" autocapitalize="none" spellcheck="false" placeholder="Email address" aria-label="Email" aria-describedby="reef-signup-status" required></label>' +
          '<label class="reef-signup-consent"><input type="checkbox" name="consent" required><span>I agree to get marketing emails from Corals Anonymous. I can unsubscribe anytime.</span></label>' +
          '<input name="website" tabindex="-1" aria-hidden="true" autocomplete="off" style="display:none">' +
          '<div class="reef-signup-choice"></div>' +
          '<button class="reef-signup-submit" type="submit">Email me my code' + arrow + '</button></form>' +
          '<p class="reef-signup-validity">' + clock + '<span></span></p>';
        const validity = couponDays + (couponDays === 1 ? " day." : " days.");
        panel.querySelector(".reef-signup-validity span").textContent = emailConfirmationRequired
          ? "Confirm your email for a code valid for " + validity
          : singleOptIn ? "Your code is valid for " + validity : "Confirm your email to receive your code.";
        const form = panel.querySelector("form"),
          email = form.elements.email,
          consent = form.elements.consent,
          button = form.querySelector('[type="submit"]'),
          choice = form.querySelector(".reef-signup-choice");
        if (emailConfirmationRequired) button.innerHTML = "Send confirmation email" + arrow;
        const label = button.innerHTML;
        let confirmedAddress = "";
        function clearSuggestion() {
          choice.replaceChildren();
          button.hidden = false;
          email.removeAttribute("aria-invalid");
          status.textContent = "";
        }
        email.addEventListener("input", () => {
          confirmedAddress = "";
          clearSuggestion();
        });
        function suggest(address) {
          email.setAttribute("aria-invalid", "true");
          button.hidden = true;
          choice.innerHTML =
            '<strong>Check the spelling of your email</strong><button type="button"></button>' +
            '<button type="button" class="retry">Keep my address</button>';
          const [use, keep] = choice.querySelectorAll("button");
          use.textContent = "Use " + address;
          use.onclick = () => {
            email.value = address;
            confirmedAddress = "";
            clearSuggestion();
            form.requestSubmit();
          };
          keep.onclick = () => {
            confirmedAddress = email.value.trim().toLowerCase();
            clearSuggestion();
            form.requestSubmit();
          };
          if (!closed) use.focus();
        }
        form.onsubmit = async (e) => {
          e.preventDefault();
          if (button.disabled || completed || closed || !form.reportValidity()) return;
          if (choice.childElementCount) {
            choice.querySelector("button").focus();
            return;
          }
          const f = new FormData(form);
          const thisOpen = openCount;
          const elapsedMs = Math.max(0, Math.round(performance.now() - firstShownAt));
          button.disabled = true;
          email.readOnly = true;
          consent.disabled = true;
          button.textContent = "Checking…";
          form.setAttribute("aria-busy", "true");
          status.textContent = "";
          try {
            if (refreshTicket) await readSettings();
            if (closed || thisOpen !== openCount) return;
            const turnstileToken = turnstileSiteKey ? await verifySignup(button) : undefined;
            if (closed || thisOpen !== openCount) return;
            button.textContent = "Sending…";
            const result = await post({
              action: "signup",
              signupTicket,
              elapsedMs,
              turnstileToken,
              email: f.get("email"),
              confirmEmailDomain: confirmedAddress,
              emailConsent: f.get("consent") === "on",
              website: f.get("website"),
              timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            });
            if (!dialog.isConnected) return;
            if (typeof result?.emailSuggestion === "string" && result.emailSuggestion) {
              suggest(result.emailSuggestion);
            } else if (result?.completed === true) {
              // Keep the outcome identical for new, existing and suppressed profiles.
              if (emailConfirmationRequired) confirmationSent();
              else success("Check your inbox", "If you’re eligible, look for an email from Corals Anonymous about your 10% offer.");
            } else if (typeof result?.session === "string" && result.session.trim()) {
              session = result.session;
              storage.set("reef-marketing-session", session);
              storage.set("reef-marketing-session-at", String(Date.now()));
              waiting();
              focusTitle();
            } else {
              throw Error("Incomplete response");
            }
          } catch (error) {
            if (error.refreshSignup) refreshTicket = true;
            if (closed || thisOpen !== openCount) return;
            status.textContent = error.publicMessage || "We couldn’t confirm your signup. Please try again.";
            if (!closed) status.scrollIntoView?.({ block: "nearest" });
          } finally {
            button.disabled = false;
            email.readOnly = false;
            consent.disabled = false;
            form.removeAttribute("aria-busy");
            button.innerHTML = label;
          }
        };
      }
      dialog.querySelector(".reef-signup-close").onclick = close;
      dialog.addEventListener("cancel", (e) => {
        e.preventDefault();
        close();
      });
      dialog.addEventListener("click", (e) => {
        if (e.target === dialog) {
          const r = dialog.getBoundingClientRect();
          if (
            e.clientX < r.left ||
            e.clientX > r.right ||
            e.clientY < r.top ||
            e.clientY > r.bottom
          )
            close();
        }
      });
      document.head.append(style);
      document.body.append(dialog, launcher);
      window.addEventListener("focus", refresh);
      window.addEventListener("storage", syncPreferences);
      if (session) {
        waiting();
      } else emailForm();
      // The shopper may have started typing or opened a drawer during the countdown.
      if (launcherOnly()) launcher.hidden = false;
      else open();
    })();
})();
