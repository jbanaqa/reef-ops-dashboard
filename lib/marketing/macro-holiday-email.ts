import { escapeHtml as e, type CampaignEmailProduct, type Content } from "./rules";
import { macroHolidayPhotoUrl } from "./macro-holiday-photo-url";
import { MACROALGAE_STOREFRONT } from "./macro-black-friday";
import {
  MACRO_HOLIDAY_ALGAE, MACRO_HOLIDAY_HERO as fern, MACRO_HOLIDAY_SALE,
  holidayDiscountPercent, MACRO_HOLIDAY_PICK_COUNT, type MacroHolidaySection,
} from "./macro-holiday";

type Options = { assetBaseUrl: string; unsubscribe: string; address: string; organizationName: string };
const table = 'role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0"';
const sans = "Jost,Arial,sans-serif";
const serif = "Cormorant,Georgia,serif";
const paper = "#fffaf0";
const ink = "#103f32";
const farm = MACROALGAE_STOREFRONT + "/";
const contact = farm + "pages/contact-macroalgae-farms";
const shipping = farm + "pages/shipping-and-policies";
const hero = "Macroalgae Farms · Holiday Sale · Up to 40% off select reef favorites · Shop the sale";
const offer = "Extra 15% off all macroalgae. Use code MERRYMACRO through Dec 25.";
const feature = "On our cover · Red Fern · Haliptilon spp. The feathery fronds of this display macroalga inspired our holiday ornament.";
const terms = "Prices shown before code · $150 minimum order";

function prices(p: CampaignEmailProduct) {
  const now = p.salePrice || "";
  const discount = holidayDiscountPercent(p);
  return { now, was: discount ? p.compareAtPrice : "", discount };
}

function productText(p: CampaignEmailProduct) {
  const { now, was, discount } = prices(p);
  return [p.title, p.variantLabel, now, was && "Was " + was, discount && discount + "% OFF", p.url].filter(Boolean).join(" · ");
}

export function macroHolidayPlainText(c: Content, unsubscribe: string, address: string, organizationName: string) {
  return [
    hero, MACRO_HOLIDAY_SALE, offer, MACRO_HOLIDAY_ALGAE, feature, productText(fern),
    ...(c.macroHoliday?.sections ?? []).flatMap((row, index) => [
      row.title, ...row.products.map(productText),
      index === 0 && "Shop Macroalgae: " + MACRO_HOLIDAY_ALGAE,
    ]),
    "Shop all holiday deals: " + MACRO_HOLIDAY_SALE, "Happy holidays!", organizationName,
    "Contact us: " + contact, "Shipping & policies: " + shipping, terms,
    c.macroHoliday?.showPostalAddress && address, "Unsubscribe: " + unsubscribe,
  ].filter(Boolean).join("\n\n");
}

// The artwork is already color-stable. Keep matching inline fallbacks for clients
// that drop style sheets and isolate the Outlook selectors from the media rules.
const palette = Object.entries({
  canvas: "background-color:#edece5",
  paper: "background-color:" + paper,
  section: "background-color:" + paper + "!important;border-color:#d9c6a0",
  heading: "color:" + ink,
  star: "color:#b68d40",
  card: "color:" + ink,
  shop: "background-color:#982537!important;color:#fffaf0",
  name: "color:" + ink,
  variant: "color:#58685e",
  sale: "color:#982537",
  regular: "color:" + ink,
  was: "color:#687269",
  footer: "background-color:#00372a!important;color:#fff9e7",
  brand: "color:#f3d896",
  nav: "color:#fff9e7",
  fine: "color:#c4d5c9",
});
const lightStyles = `<style>
  :root{color-scheme:only light;supported-color-schemes:light only}
  @media (prefers-color-scheme:dark){
    ${palette.map(([name, style]) => `.mh-${name}{${style}!important}`).join("\n")}
  }
</style>
<style>
  ${palette.map(([name, style]) => {
    const cls = ".mh-" + name;
    return `[data-ogsc] ${cls},[data-ogsb] ${cls},${cls}[data-ogsc],${cls}[data-ogsb]{${style}!important}`;
  }).join("\n")}
</style>`;

// The four fixed panels use two resolutions of the approved composition. One
// fluid image remains if a mail reader removes media queries (or in Word Outlook).
function panel(assets: string, name: "hero" | "offer" | "fern" | "closing", alt: string, url: string) {
  const ext = name === "closing" ? "png" : "jpg";
  const src = (size: string) => e(assets + name + "-" + size + "-v1." + ext);
  const label = e(alt);
  return `<tr><td align="center" style="padding:0;font:14px/1.2 ${sans};color:${ink}">
    <a href="${e(url)}" style="display:block;text-decoration:none;color:${ink}">
      <img class="mh-desktop" width="640" src="${src("desktop")}" alt="${label}" style="display:block;width:100%;height:auto;border:0">
      <!--[if !mso]><!--><img class="mh-mobile" width="390" src="${src("mobile")}" alt="${label}" style="display:none;mso-hide:all;width:100%;height:auto;max-height:0;overflow:hidden;border:0"><!--<![endif]-->
    </a></td></tr>`;
}

function squarePhoto(source: string) {
  // Request a real square from Shopify. Some email readers ignore object-fit.
  const url = new URL(source);
  url.searchParams.set("width", "480");
  url.searchParams.set("height", "480");
  url.searchParams.set("crop", "center");
  return url.href;
}

// Share each line of a card across the row. A long name or a wider fallback
// font can wrap without hiding the rest of a name or shifting a single price.
function productGrid(products: CampaignEmailProduct[], base: string) {
  const gap = '<td class="mh-gap" width="4.25%" style="width:4.25%;padding:0;font-size:0;line-height:0">&nbsp;</td>';
  const row = (part: string, style: string, contents: (p: CampaignEmailProduct) => string) =>
    `<tr>${products.map(p => `<td align="center" valign="top" class="mh-cell" width="30.5%" style="width:30.5%;padding:0">
      <a class="mh-${part}" href="${e(p.url)}" style="display:block;text-align:center;text-decoration:none;overflow-wrap:anywhere;word-break:break-word;${style}">${contents(p)}</a>
    </td>`).join(gap)}</tr>`;
  return [
    row("card", `color:${ink};font-family:${sans};line-height:0`, p => {
      const discount = holidayDiscountPercent(p);
      // An email client can strip positioning, but cannot move a label within a JPEG.
      const src = macroHolidayPhotoUrl(base, p.image!, discount) || squarePhoto(p.image!);
      const alt = discount ? p.title + " · " + discount + "% OFF" : p.title;
      return `<img class="mh-photo" width="168" src="${e(src)}" alt="${e(alt)}" style="display:block;width:100%;height:auto;aspect-ratio:1;object-fit:cover;border:0">`;
    }),
    row("name", `padding-top:10px;color:${ink};font:600 14px/17px ${sans};letter-spacing:-.01em`, p => e(p.title)),
    row("variant", `padding-top:4px;color:#58685e;font:400 11px/16px ${sans}`, p => p.variantLabel ? e(p.variantLabel) : "&nbsp;"),
    row("prices", `padding-top:6px;font:600 13px/22px ${sans};color:${ink}`, p => {
      const { now, was } = prices(p);
      const original = was ? ` <s class="mh-was" style="display:inline-block;font-weight:400;font-size:.8em;color:#687269;white-space:nowrap">${e(was)}</s>` : "";
      return `<strong class="mh-${was ? "sale" : "regular"}" style="display:inline-block;font-weight:600;white-space:nowrap;color:${was ? "#982537" : ink}">${e(now)}</strong>${original}`;
    }),
  ].join("");
}

// Keep the two approved titles on one line without relying on a web font
// or shrinking the whole email. A renamed section still uses its own text.
function sectionHeading(title: string, assets: string) {
  const artwork = title === "Macroalgae favorites" ? "favorites"
    : title === "Complete Your Aquascape" ? "aquascape" : "";
  if (artwork) {
    const src = e(assets + "heading-" + artwork + "-v1.png");
    return `<h2 class="mh-heading" style="margin:0;color:${ink};font:600 20px/1.1 ${serif}">
      <img width="568" src="${src}" alt="${e(title)}" style="display:block;width:100%;height:auto;border:0">
    </h2>`;
  }
  const star = `<span aria-hidden="true" class="mh-star" style="font:400 .35em/1 Georgia,serif;color:#b68d40;vertical-align:middle">✦</span>`;
  return `<h2 class="mh-heading" style="margin:0;color:${ink};font:600 41px/1.06 ${serif};letter-spacing:-.03em;text-align:center;overflow-wrap:anywhere;word-break:break-word">${star}<span style="padding:0 .42em">${e(title)}</span>${star}</h2>`;
}

// The closing panel's button occupies 282 of 640px, or 214 of 390px.
// Use those proportions even in a narrower inbox that ignores media queries.
function shopMacroalgae(assets: string) {
  const src = (size: string) => e(assets + "shop-" + size + "-v1.png");
  return `<tr><td align="center" class="mh-shop-row" style="padding:0 0 40px">
    <a class="mh-shop" href="${e(MACRO_HOLIDAY_ALGAE)}" style="display:block;width:44.0625%;margin:auto;background-color:#982537;color:${paper};text-decoration:none;font:600 13px/1.1 ${sans}">
      <img class="mh-shop-desktop" width="282" src="${src("desktop")}" alt="Shop Macroalgae →" style="display:block;width:100%;height:auto;border:0">
      <!--[if !mso]><!--><img class="mh-shop-mobile" width="214" src="${src("mobile")}" alt="Shop Macroalgae →" style="display:none;mso-hide:all;width:100%;height:auto;max-height:0;overflow:hidden;border:0"><!--<![endif]-->
    </a>
  </td></tr>`;
}

function section(row: MacroHolidaySection, number: 1 | 2, base: string, assets: string) {
  const rows = [];
  for (let start = 0; start < row.products.length; start += MACRO_HOLIDAY_PICK_COUNT) {
    const picks = row.products.slice(start, start + MACRO_HOLIDAY_PICK_COUNT);
    const more = start + picks.length < row.products.length;
    rows.push(`<tr><td class="mh-grid${more ? " mh-between" : ""}" style="padding:0 1.6% ${more ? 25 : 33}px">
      <table ${table} style="table-layout:fixed">${productGrid(picks, base)}</table>
    </td></tr>`);
  }
  return `<tr><td class="mh-inset" style="padding:0 5.55%">
    <table ${table} class="mh-section mh-row-${number}" bgcolor="${paper}" style="background-color:${paper};table-layout:fixed;border-top:1px solid #d9c6a0">
      <tr><td align="center" class="mh-header" style="padding:32px 0 23px">
        ${sectionHeading(row.title, assets)}
      </td></tr>
      ${rows.join("")}
    </table></td></tr>`;
}

function footer(assets: string, unsubscribe: string, address: string, name: string) {
  const background = e(assets + "pine-v1.jpg");
  const rule = '<span aria-hidden="true" style="display:inline-block;width:15%;vertical-align:middle;border-top:1px solid #ab9b6d"></span>';
  const nav = (url: string, label: string) => `<a class="mh-nav" href="${e(url)}" style="color:#fff9e7;display:inline-block;text-decoration:none;white-space:nowrap">${label}</a>`;
  const divider = '<span aria-hidden="true" style="padding:0 3.4%;color:#bba87a">|</span>';
  return `<tr><td class="mh-footer" align="center" bgcolor="#00372a" background="${background}" style="background-color:#00372a;background-image:url('${background}');background-size:cover;background-position:center;color:#fff9e7;text-align:center;border-top:2px solid #c7a457;font:400 15.7px/17px ${sans};padding:31px 6% 30px">
    <div class="mh-brand" style="margin:0 0 15px;font:600 14.3px/19px ${sans};color:#f3d896;letter-spacing:.2em;text-transform:uppercase">${rule}<a class="mh-brand" href="${farm}" style="padding:0 3%;color:#f3d896;text-decoration:none">Macroalgae Farms</a>${rule}</div>
    ${nav(contact, "Contact us")}${divider}${nav(shipping, "Shipping &amp; policies")}${divider}${nav(unsubscribe, "Unsubscribe")}
    <div class="mh-fine" style="color:#c4d5c9;margin-top:12px;font:400 13px/18px ${sans}">${terms}</div>
    ${address ? `<div class="mh-fine" style="color:#c4d5c9;margin-top:6px;font:400 13px/18px ${sans};overflow-wrap:anywhere">${e(name)} · ${e(address)}</div>` : ""}
  </td></tr>`;
}

const responsive = `<style>
  table{border-spacing:0;mso-table-lspace:0;mso-table-rspace:0}
  img{-ms-interpolation-mode:bicubic}
  /* Keep the inline type small enough for narrow readers without stylesheets. */
  @media only screen and (min-width:611px){
    .mh-name{font-size:17px!important;line-height:20px!important}
    .mh-variant{font-size:13.7px!important}
    .mh-prices{font-size:18px!important}
  }
  @media only screen and (min-width:501px) and (max-width:610px){
    .mh-name{font-size:14px!important}
    .mh-variant{font-size:12px!important}
    .mh-prices{font-size:16px!important}
    .mh-heading{font-size:33px!important}
  }
  @media only screen and (max-width:500px){
    .mh-desktop,.mh-shop-desktop{display:none!important;max-height:0!important;overflow:hidden!important}
    .mh-mobile,.mh-shop-mobile{display:block!important;max-height:none!important}
    .mh-inset{padding:0 4.35%!important}
    .mh-header{padding:25px 0 18px!important}
    .mh-heading{font-size:28px!important}
    .mh-row-2 .mh-heading{font-size:26px!important}
    .mh-grid{padding:0 1% 23px!important}
    .mh-between{padding-bottom:18px!important}
    .mh-shop-row{padding-bottom:30px!important}
    .mh-shop{width:54.872%!important}
    .mh-name{font-size:13px!important;letter-spacing:-.014em!important;line-height:15px!important;padding-top:9px!important}
    .mh-variant{font-size:11px!important;line-height:13px!important}
    .mh-prices{padding-top:5px!important;font-size:13.6px!important;line-height:18px!important}
    .mh-cell{width:31.2%!important}
    .mh-gap{width:3.2%!important}
    .mh-was{font-size:11px!important}
    .mh-footer{padding:24px 2% 23px!important;font-size:13.4px!important;line-height:15px!important}
    .mh-brand{font-size:11px!important;line-height:14px!important}
    .mh-fine{font-size:11px!important;line-height:15px!important}
  }
  @media only screen and (max-width:374px){
    .mh-inset{padding:0 3.8%!important}
    .mh-header{padding:21px 0 14px!important}
    .mh-cell{width:31.6%!important}
    .mh-gap{width:2.6%!important}
    .mh-grid{padding:0 .5% 18px!important}
    .mh-row-2 .mh-heading{font-size:21.6px!important}
    .mh-name{font-size:11.5px!important;letter-spacing:-.02em!important;padding-top:9px!important}
    .mh-variant{font-size:10px!important;padding-top:3px!important}
    .mh-prices{font-size:12px!important;padding-top:4px!important}
    .mh-was{font-size:10px!important}
    .mh-footer{padding:19px 2%!important;font-size:12px!important}
    .mh-brand{letter-spacing:.15em!important}
  }
</style>`;

export function renderMacroHolidayEmail(c: Content, options: Options) {
  const { assetBaseUrl, unsubscribe, address, organizationName } = options;
  const base = assetBaseUrl.replace(/\/$/, "");
  const assets = base + "/api/marketing/macro-holiday-assets/";
  const design = c.macroHoliday!;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light only">
  <meta name="supported-color-schemes" content="light only">
  <title>Macroalgae Farms · Holiday Sale</title>
  ${lightStyles}
  <style>
    @font-face{font-family:Cormorant;font-weight:400 700;font-style:normal;src:url('${e(assets)}cormorant-v1.woff2') format('woff2')}
    @font-face{font-family:Jost;font-weight:400 700;font-style:normal;src:url('${e(assets)}jost-v1.woff2') format('woff2')}
  </style>
  ${responsive}</head>
  <body class="mh-canvas" style="margin:0;padding:0;background-color:#edece5;color-scheme:only light;supported-color-schemes:light only;-webkit-text-size-adjust:100%">
    <div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${e(c.preview || "")}</div>
    <table ${table} class="mh-canvas" bgcolor="#edece5" style="background-color:#edece5"><tr><td align="center">
      <!--[if mso]><table role="presentation" width="640" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
      <table ${table} class="mh-paper" align="center" bgcolor="${paper}" style="background-color:${paper};table-layout:fixed;max-width:640px;margin:auto">
        ${panel(assets, "hero", hero, MACRO_HOLIDAY_SALE)}
        ${panel(assets, "offer", offer, MACRO_HOLIDAY_ALGAE)}
        ${panel(assets, "fern", feature + " " + fern.variantLabel + " " + fern.salePrice + ", was " + fern.compareAtPrice + ". Shop Red Fern.", fern.url)}
        ${section(design.sections[0], 1, base, assets)}
        ${shopMacroalgae(assets)}
        ${section(design.sections[1], 2, base, assets)}
        ${panel(assets, "closing", "Shop all holiday deals · Happy holidays!", MACRO_HOLIDAY_SALE)}
        ${footer(assets, unsubscribe, design.showPostalAddress ? address : "", organizationName)}
      </table><!--[if mso]></td></tr></table><![endif]-->
    </td></tr></table>
  </body></html>`;
}
