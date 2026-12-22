import { escapeHtml as e, type CampaignEmailProduct as Pick, type Content } from "./rules";
import { blackFridayShopifyPhoto } from "./black-friday-badged-photo-url";
import { cents, holidayDiscountPercent } from "./holiday-prices";
import { lastCallPhotoUrl } from "./last-call-photo-url";
import { REEFMAS_SALE } from "./reefmas";
import { lastCallClosing, lastCallClosingText } from "./last-call-closing";
import { lastCallStyles } from "./last-call-styles";

type Options = { assetBaseUrl: string; unsubscribe: string; address: string; organizationName: string };
const table = 'role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"';
const sans = "DM,Arial,sans-serif";
const serif = "Fraunces,Georgia,serif";
const display = "BoldCA,'Arial Black',Arial,sans-serif";
const label = "Deals change after Dec 25";
const shop = "Shop the Reefmas sale";
const pine = "#003f32";
const red = "#b40319";
const paper = "#fff5df";

function heading(items: Pick[]) {
  return items.length === 5 && items.every(p => cents(p.salePrice) > 0 && cents(p.salePrice) < 5000)
    ? { text: "Reefmas steals under $50", file: "last-call-steals-v1.png" }
    : { text: "More Reefmas finds", file: "last-call-more-v1.png" };
}

function savings(p: Pick) {
  const price = cents(p.salePrice);
  const difference = cents(p.compareAtPrice) - price;
  return price > 0 && difference > 0 ? "Save $" + (difference / 100).toFixed(2).replace(/\.00$/, "") : "";
}

function details(p: Pick, featured = false) {
  const qty = p.stockQuantity;
  const low = qty !== undefined && qty > 0 && qty < 10;
  if (featured && p.variantLabel?.toLowerCase() === "single polyp" && low)
    return `Only ${qty} single polyp${qty === 1 ? "" : "s"} left`;
  const status = low ? `Only ${qty} left` : qty === undefined ? "" : qty === 0 ? "Sold out" : "In stock";
  return [p.variantLabel, status].filter(Boolean).join(" · ");
}

export function lastCallPlainText(c: Content, unsubscribe: string, address: string, organizationName: string) {
  const picks = c.reefmas?.products ?? [];
  return [
    "Last Call for Reefmas", shop + " " + REEFMAS_SALE, label,
    ...picks.flatMap((p, index) => [
      index === 1 && heading(picks.slice(1)).text,
      [p.title, details(p, index === 0), p.salePrice, savings(p) && "Was " + p.compareAtPrice, savings(p), p.url].filter(Boolean).join(" · "),
    ]),
    lastCallClosingText({ unsubscribe, address: c.reefmas?.showPostalAddress ? address : "", organizationName }),
  ].filter(Boolean).join("\n\n");
}

function featuredPhoto(p: Pick) {
  const src = blackFridayShopifyPhoto(p.image || "");
  if (!src) return "";
  src.searchParams.set("width", "616");
  src.searchParams.set("height", "616");
  src.searchParams.set("crop", "center");
  return src.href;
}

const titleLines = new Map([
  ["NY Knicks Indo Gold Torch", "NY Knicks Indo"],
  ["Kryptonite Candy Cane", "Kryptonite"],
  ["Daisy Polyp Cloves", "Daisy Polyp"],
  ["Neon Green Hairy Mushroom", "Neon Green"],
  ["Gold Sky Branching Hammer", "Gold Sky"],
  ["Red & White Coco Worm", "Red & White"],
]);

function name(p: Pick) {
  const first = titleLines.get(p.title);
  return first ? e(first) + " <br>" + e(p.title.slice(first.length + 1)) : e(p.title);
}

function photo(p: Pick, origin: string, slot: "featured" | "grid" | "square") {
  const feature = slot === "featured";
  const off = !feature && holidayDiscountPercent(p);
  const alt = off ? p.title + " · " + off + "% off" : p.title;
  const src = feature ? featuredPhoto(p) : lastCallPhotoUrl(origin, p, slot === "square");
  return `<a href="${e(p.url)}" style="display:block;text-decoration:none;line-height:0;text-align:left">
    <img class="lc-photo${feature ? " lc-feature-photo" : ""}" src="${e(src)}" alt="${e(alt)}" width="300" style="width:100%;height:auto;display:block;border:0;border-radius:10px;${feature ? "outline:2px solid #ffcf70;" : ""}color:${feature ? paper : pine};font:15px/1.2 ${sans}">
  </a>`;
}

function button(p: Pick, featured: boolean) {
  return `<a href="${e(p.url)}" class="lc-cta ${featured ? "lc-gold" : "lc-green"}" style="display:inline-block;text-decoration:none;background-color:${featured ? "#ffdb80" : pine};color:${featured ? "#093726" : "#fff"};border-radius:${featured ? "35px" : "9px"};font:800 12px/1.2 ${sans};padding:9px 4%;text-align:center">${e(p.button || "Shop now")}&nbsp;→</a>`;
}

function feature(p: Pick, origin: string) {
  const save = savings(p);
  return `<tr><td bgcolor="#003d32" class="lc-pine" style="padding:5% 4%;background-color:#003d32">
    <table ${table} class="lc-feature" style="table-layout:fixed"><tr>
      <td width="48%" valign="middle" style="line-height:0">${photo(p, origin, "featured")}</td>
      <td width="52%" align="center" valign="middle" style="padding:0 0 0 3%;overflow-wrap:anywhere;word-break:break-word">
        <a class="lc-hero-title lc-ivory" href="${e(p.url)}" style="display:block;font:810 17px/1.05 ${serif};color:#fff6df;text-decoration:none;letter-spacing:-.04em">${name(p)}</a>
        ${save ? `<div class="lc-was lc-ivory" style="margin-top:7px;color:#fff6df;font:550 14px/1.1 ${sans}"><s>${e(p.compareAtPrice!)}</s></div>` : ""}
        <div class="lc-now lc-honey${(p.salePrice || "").length > 6 ? " lc-long" : ""}" style="color:#ffdc80;font:900 ${(p.salePrice || "").length > 6 ? 23 : 39}px/1 ${display};letter-spacing:-.03em">${e(p.salePrice || "")}</div>
        ${save ? `<div class="lc-save lc-honey" style="color:#ffdc80;font:820 14px/1.18 ${sans}">${e(save)}</div>` : ""}
        <div class="lc-feature-detail lc-ivory" style="color:#fff6df;font:620 13px/1.3 ${sans};padding:5px 0 10px">${e(details(p, true))}</div>
        ${button(p, true)}
      </td>
    </tr></table>
  </td></tr>`;
}

function price(p: Pick) {
  return `<div class="lc-price" style="padding:6px 0 10px;font:900 18px/1.15 ${sans};color:${red};letter-spacing:-.04em">
    ${savings(p) ? `<s class="lc-was-grid" style="color:#375b51;font:520 .64em/1.1 ${sans};letter-spacing:-.02em;white-space:nowrap">${e(p.compareAtPrice!)}</s> ` : ""}<span style="white-space:nowrap">${e(p.salePrice || "")}</span>
  </div>`;
}

function title(p: Pick) {
  return `<a class="lc-name" href="${e(p.url)}" style="text-decoration:none;display:block;font:800 15px/1.1 ${serif};letter-spacing:-.04em;color:${pine}">${name(p)}</a>`;
}
function detail(p: Pick) {
  return `<div class="lc-detail lc-muted" style="color:#254d42;font:600 12px/1.2 ${sans};padding-top:7px">${e(details(p))}</div>`;
}

// Shared table rows let a longer replacement name or size expand without
// pushing the two prices or buttons out of alignment.
function pair(a: Pick, b: Pick, origin: string) {
  const row = (render: (p: Pick) => string, pad = "") =>
    `<tr>${[a, b].map((p, i) => `<td class="lc-pick-cell" align="center" valign="middle" width="50%" style="padding:${pad || "0"};${i ? "padding-left" : "padding-right"}:1.6%;overflow-wrap:anywhere;word-break:break-word">${render(p)}</td>`).join("")}</tr>`;
  return `<tr><td style="padding:0 4% 5%">
    <table ${table} style="table-layout:fixed">
      ${row(p => `<table ${table} class="lc-pick"><tr><td style="font-size:0;line-height:0">${photo(p, origin, "grid")}</td></tr></table>`)}
      ${row(title,"3% 0 0")}
      ${row(detail)}
      ${row(price)}
      ${row(p => button(p, false))}
    </table></td></tr>`;
}

function last(p: Pick, origin: string) {
  return `<tr><td style="padding:0 4% 6%"><table ${table} class="lc-pick" style="table-layout:fixed;border-top:1px solid #d1aa67"><tr>
    <td width="48%" valign="middle" style="font-size:0;line-height:0;padding-top:5%">${photo(p, origin, "square")}</td>
    <td align="center" width="52%" valign="middle" style="padding:5% 0 0 3%;overflow-wrap:anywhere;word-break:break-word">
      ${title(p)}${detail(p)}${price(p)}${button(p,false)}
    </td>
  </tr></table></td></tr>`;
}

export function renderLastCallEmail(c: Content, options: Options) {
  const base = options.assetBaseUrl + "/api/marketing/reefmas-assets/";
  const brand = options.assetBaseUrl + "/api/marketing/black-friday-assets/";
  const picks = c.reefmas?.products ?? [];
  if (picks.length !== 6) throw new Error("Choose six products for Last Call for Reefmas.");
  const [hero, first, second, third, fourth, end] = picks;
  // A single responsive wordmark keeps the title on one line even when
  // mobile clients replace the font or strip the entire style block.
  const grid = heading(picks.slice(1));
  // Gmail mobile uses lowercase meta values to skip automatic inversion.
  // Keep the same palette in mail clients that support CSS overrides.
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light only">
  <meta name="supported-color-schemes" content="light only">
  <meta name="x-apple-disable-message-reformatting">
  <title>Last Call for Reefmas</title>
  ${lastCallStyles(base,brand)}</head>
  <body class="lc-outer" style="color-scheme:only light;supported-color-schemes:light only;margin:0;padding:0;background-color:#ecefe9;-webkit-text-size-adjust:100%">
  <div style="display:none;overflow:hidden;max-height:0;mso-hide:all">${e(c.preview || "")}</div>
  <table ${table} class="lc-outer" bgcolor="#ecefe9"><tr><td align="center">
    <!--[if mso]><table role="presentation" width="680" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
    <table ${table} class="lc-paper" bgcolor="${paper}" align="center" style="max-width:680px;width:100%;background-color:${paper};table-layout:fixed">
      <tr><td align="center" class="lc-logo" bgcolor="#002e27" style="padding:1.22% 0;line-height:0;background-color:#002e27;background-image:linear-gradient(#002e27,#002e27)">
        <a href="https://coralsanonymous.com" style="display:block"><img alt="Corals Anonymous" src="${e(brand)}today-corals-logo-v1.png" width="265" style="width:39%;max-width:265px;display:block;height:auto;margin:auto;border:0;color:white;font:14px/1.25 ${sans}"></a>
      </td></tr>
      <tr><td bgcolor="#ac0913" style="line-height:0">
        <a href="${REEFMAS_SALE}" style="display:block;text-decoration:none;color:#fff6df">
          <img width="680" src="${e(base)}last-call-hero-v2.jpg" alt="Last Call for Reefmas. ${shop}" style="border:0;display:block;width:100%;height:auto;color:#fff6df;font:800 22px/1.25 ${serif}">
        </a>
      </td></tr>
      <tr><td align="center" class="lc-band" bgcolor="#ffda7a" style="padding:2.35% 0;color:#063828;background-color:#ffda7a;font:800 13px/1.13 Tall,Arial,sans-serif;text-transform:uppercase;letter-spacing:.045em">✦ &nbsp; ${label} &nbsp; ✦</td></tr>
      ${feature(hero, options.assetBaseUrl)}
      <tr><td align="center" style="padding:4.6% 4% 3.5%">
        <div class="lc-grid-title" role="heading" aria-level="2" style="white-space:nowrap;color:${red};line-height:0">
          <img width="626" src="${e(base + grid.file)}" alt="${e(grid.text)}" style="border:0;display:block;width:100%;max-width:626px;height:auto;max-height:54px;white-space:nowrap;font:800 13px/1.3 Arial,sans-serif;text-transform:uppercase;color:${red}">
        </div>
      </td></tr>
      ${pair(first, second, options.assetBaseUrl)}${pair(third, fourth, options.assetBaseUrl)}${last(end, options.assetBaseUrl)}
      ${lastCallClosing({...options,address:c.reefmas?.showPostalAddress ? options.address : ""})}
    </table>
    <!--[if mso]></td></tr></table><![endif]-->
  </td></tr></table></body></html>`;
}
