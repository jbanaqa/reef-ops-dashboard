import { randomBytes } from "node:crypto";
import { isMacroalgaePostPurchaseShop } from "@/lib/post-purchase/offers";

const SHOPIFY_ADMIN = "https://admin.shopify.com";
const SHOPIFY_CDN = "https://cdn.shopify.com";

const STYLE = `
  :root {
    color-scheme: light;
    font: 14px/1.5 system-ui, sans-serif;
    color: #202b29;
    background: #f5f7f6;
  }
  * { box-sizing: border-box; }
  body { margin: 0; }
  main { margin: 0 auto; max-width: 1000px; padding: 32px 24px; }
  .heading, .store-heading {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 8px 16px;
  }
  h1, h2, p { margin: 0; }
  h1 { font-size: 28px; letter-spacing: -.4px; }
  h2 { font-size: 17px; }
  .period {
    padding: 3px 9px;
    border-radius: 6px;
    background: #e2f1ed;
    color: #215a51;
    font-size: 12px;
    font-weight: 650;
    white-space: nowrap;
  }
  .description { margin-top: 8px; color: #53625e; max-width: 640px; }
  .panel {
    margin-top: 20px;
    border: 1px solid #dce5e2;
    border-radius: 12px;
    padding: 18px 20px;
    background: #fff;
  }
  .store-heading { margin-bottom: 14px; }
  #report-refresh, small, .unavailable { color: #53625e; font-size: 12px; }
  time { white-space: nowrap; }
  table { width: 100%; border-collapse: collapse; text-align: left; }
  thead { background: #f5f7f6; }
  thead th { font-size: 12px; }
  th, td { padding: 11px 9px; border-bottom: 1px solid #dce5e2; }
  tbody tr:last-child > * { border-bottom: 0; }
  tbody th { font-weight: 600; }
  .number { text-align: right; font-variant-numeric: tabular-nums; }
  .amount, small { display: block; overflow-wrap: anywhere; }
  small { font-weight: 400; }
  button {
    margin-top: 12px;
    border: 1px solid #215a51;
    border-radius: 7px;
    padding: 8px 13px;
    background: #215a51;
    color: #fff;
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }
  button:focus-visible { outline: 2px solid #215a51; outline-offset: 3px; }
  @media (max-width: 480px) {
    main { padding: 20px 12px; }
    .panel { padding: 14px 11px; }
    th, td { padding-inline: 5px; }
    tbody { font-size: 13px; }
  }
`;

const SCRIPT = `
  const message = document.getElementById("message");
  const status = document.getElementById("report-status");
  const notice = document.getElementById("notice");
  const retry = document.getElementById("retry");
  const panel = document.getElementById("report");
  const store = document.getElementById("report-store");
  const refresh = document.getElementById("report-refresh");
  const timestamp = document.getElementById("report-timestamp");
  const rows = document.getElementById("report-rows");
  const counts = new Intl.NumberFormat("en-US");
  const pacific = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles", timeZoneName: "short", year: "numeric",
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit"
  });

  function writeCell(row, text, className) {
    const cell = row.insertCell();
    cell.textContent = text;
    cell.className = className;
    return cell;
  }

  function displayReport(data) {
    store.textContent = data.name;
    const date = new Date(data.updatedAt);
    if (Number.isFinite(date.getTime())) {
      timestamp.dateTime = date.toISOString();
      timestamp.textContent = pacific.format(date);
      refresh.hidden = false;
    }
    const surfaces = [
      { key: "checkout", label: data.checkoutLabel || "Picks for Your Reef", note: data.checkoutNote },
      { key: "post-purchase", label: "Post-purchase offers" }
    ];
    for (const surface of surfaces) {
      const line = rows.insertRow();
      const label = document.createElement("th");
      label.scope = "row";
      label.textContent = surface.label;
      line.append(label);
      if (surface.note) {
        const note = document.createElement("small");
        note.textContent = surface.note;
        label.append(note);
      }
      const tracked = surface.key !== "checkout" || data.checkoutTrackingAvailable !== false;
      const result = tracked && data.status === "ready" && data.rows?.find(row => row.surface === surface.key);
      if (!result) {
        writeCell(line, "Unavailable", "number unavailable").colSpan = 3;
        continue;
      }
      writeCell(line, counts.format(result.orders), "number");
      writeCell(line, counts.format(result.items), "number");
      const revenue = writeCell(line, "", "number");
      const amounts = result.revenue.map(({currency, amount}) =>
        new Intl.NumberFormat("en-US", {style: "currency", currency, currencyDisplay: "code"}).format(amount)
      );
      for (const amount of amounts.length ? amounts : ["0"]) {
        const value = document.createElement("span");
        value.className = "amount";
        value.textContent = amount;
        revenue.append(value);
      }
    }
  }

  async function loadReport() {
    const openInAdmin = "Open Reef Ops Checkout Protection in your Shopify admin to view offer revenue.";
    const usingRetry = document.activeElement === retry;
    retry.hidden = true;
    status.textContent = "Loading offer revenue…";
    if (window.top === window || typeof window.shopify?.idToken !== "function") {
      status.textContent = openInAdmin;
      return;
    }

    try {
      const token = await window.shopify.idToken();
      const response = await fetch("/api/shopify/offer-revenue/report", {
        headers: { Authorization: "Bearer " + token },
        credentials: "omit",
        cache: "no-store",
        redirect: "error"
      });
      if (response.status === 401 || response.status === 403) {
        status.textContent = response.status === 403 ? "Offer revenue is unavailable for this store." : openInAdmin;
        return;
      }
      if (!response.ok) throw new Error("Could not load the report");
      rows.replaceChildren();
      refresh.hidden = true;
      displayReport(await response.json());
      panel.hidden = false;
      notice.hidden = true;
      if (usingRetry) store.focus();
    } catch {
      status.textContent = "Offer revenue couldn’t load. Try again in a moment.";
      retry.hidden = false;
      if (usingRetry) retry.focus();
    }
  }

  retry.addEventListener("click", loadReport);
  loadReport();
`;

export function GET(request: Request) {
  const shop = new URL(request.url).searchParams.get("shop")?.toLowerCase();
  const frameAncestors = shop && (shop === "corals-anonymous.myshopify.com" || isMacroalgaePostPurchaseShop(shop))
    ? `https://${shop} ${SHOPIFY_ADMIN}`
    : SHOPIFY_ADMIN;
  const key = process.env.REEF_OPS_POST_PURCHASE_CLIENT_ID;
  const clientId = key && /^[a-zA-Z0-9]{1,96}$/.test(key) ? key : undefined;
  const nonce = randomBytes(18).toString("base64");

  return new Response(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Offer revenue | Reef Ops</title>
  ${clientId ? `<meta name="shopify-api-key" content="${clientId}">
  <script src="${SHOPIFY_CDN}/shopifycloud/app-bridge.js"></script>` : ""}
  <style nonce="${nonce}">${STYLE}</style>
</head>
<body>
  <main>
    <header>
      <div class="heading">
        <h1>Offer revenue</h1>
        <span class="period">Last 30 days</span>
      </div>
      <p class="description">Shows paid orders and retained offer items. Product revenue is after discounts and line refunds, excluding shipping and tax.</p>
    </header>
    <section class="panel" id="notice">
      <p id="report-status" role="status">${clientId ? "Loading offer revenue…" : "Offer revenue is currently unavailable."}</p>
      <button type="button" id="retry" hidden>Try again</button>
    </section>
    <section class="panel" id="report" aria-labelledby="report-store" hidden>
      <div class="store-heading">
        <h2 id="report-store" tabindex="-1"></h2>
        <p id="report-refresh" hidden>Refreshed <time id="report-timestamp"></time></p>
      </div>
      <table aria-labelledby="report-store">
        <thead>
          <tr>
            <th scope="col">Offer surface</th>
            <th class="number" scope="col">Orders</th>
            <th class="number" scope="col">Items</th>
            <th class="number" scope="col">Product revenue</th>
          </tr>
        </thead>
        <tbody id="report-rows"></tbody>
      </table>
    </section>
  </main>
  ${clientId ? `<script type="module" nonce="${nonce}">${SCRIPT}</script>` : ""}
</body>
</html>`, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}' ${SHOPIFY_CDN}; style-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors ${frameAncestors}; base-uri 'none'; form-action 'none'`,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}
