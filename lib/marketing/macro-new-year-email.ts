import { escapeHtml as e, type Content } from "./rules";
import { MACROALGAE_STOREFRONT as store } from "./macro-black-friday";
import { MACRO_HOLIDAY_ALGAE, MACRO_HOLIDAY_SALE, holidayDiscountPercent } from "./macro-holiday";
import { macroNewYearAsset, macroNewYearCollections, macroNewYearPicks } from "./macro-new-year";

type Options = { assetBaseUrl: string; unsubscribe: string; address: string; organizationName: string };
type Panel = { art: string; alt: string; href?: string };
const table = 'role="presentation" border="0" cellspacing="0" cellpadding="0" width="100%" style="width:100%;table-layout:fixed;border-collapse:collapse"';
const paper = "#fffcf4";
const ink = "#073f3b";

// Image links and the text alternative share a single ordered list of offers.
// The left/right exports let a product keep its own artwork when reordered.
function panels(c: Content, unsubscribe: string) {
  const cards = macroNewYearPicks(c).map(({ product: p, art, description }, index) => ({
    art: art + (index % 2 ? "-right" : "-left"),
    alt: `${p.title}. ${description} ${p.salePrice} (was ${p.compareAtPrice}). ${holidayDiscountPercent(p)}% off. Shop ${p.title}.`,
    href: p.url,
  }));
  const collections = macroNewYearCollections.map(([art, name, slug]) => ({
    art, alt: "Shop " + name, href: store + "/collections/" + slug,
  }));
  const rows: Panel[][] = [
    [{ art: "mast", alt: "Macroalgae Farms · New Year Sale 2027", href: store }],
    [{ art: "hero", alt: `Up to 55% off. ${c.heading} ${c.body} Shop the sale.`, href: MACRO_HOLIDAY_SALE }],
    [{ art: "favorites", alt: "Farm favorites on sale" }],
    ...cards.map(pick => [pick]),
    [{ art: "shop", alt: "Explore all macroalgae", href: MACRO_HOLIDAY_ALGAE }],
    [{ art: "collections", alt: "Shop by collection" }],
    collections.slice(0, 2), collections.slice(2),
  ];
  const farm = { art: "farm", alt: "Macroalgae Farms", href: store };
  const links = [
    { art: "contact", alt: "Contact us", href: store + "/pages/contact-macroalgae-farms" },
    { art: "shipping", alt: "Shipping & policies", href: store + "/pages/shipping-and-policies" },
    { art: "unsubscribe", alt: "Unsubscribe", href: unsubscribe },
  ];
  return { rows, farm, links };
}

export function macroNewYearPlainText(c: Content, unsubscribe: string, address: string, organizationName: string) {
  const { rows, farm, links } = panels(c, unsubscribe);
  return [
    ...[...rows.flat(), farm, ...links].map(({ alt, href }) => href ? alt + "\n" + href : alt),
    c.macroNewYear?.showPostalAddress && address && organizationName + " · " + address,
  ].filter(Boolean).join("\n\n");
}

// Every link has a full-size mobile fallback when clients strip head styles,
// picture or source. Avoid CSS backgrounds, image maps and position overlays.
function picture(base: string, panel: Panel, width: number) {
  const { art, alt, href } = panel;
  const src = e(base + macroNewYearAsset("mobile", art));
  const desktop = e(base + macroNewYearAsset("desktop", art));
  const image = `<picture style="display:block"><source media="(min-width:511px)" srcset="${desktop}"><img src="${src}" alt="${e(alt)}" width="${width}" border="0" style="display:block;width:100%;height:auto;vertical-align:top;border:0;color:${ink};font:14px/1.4 Arial,sans-serif;text-align:center"></picture>`;
  return href ? `<a href="${e(href)}" style="display:block;line-height:0;color:${ink};text-decoration:underline">${image}</a>` : image;
}

function cell(percent: number, body: string) {
  return `<td width="${percent}%" valign="top" style="width:${percent}%;padding:0;font-size:0;line-height:0;mso-line-height-rule:exactly">${body}</td>`;
}

export function renderMacroNewYearEmail(c: Content, opts: Options) {
  const base = opts.assetBaseUrl.replace(/\/$/, "") + "/api/marketing/macro-holiday-assets/";
  const { rows, farm, links } = panels(c, opts.unsubscribe);
  const content = rows.map(row => {
    const group = row.map(panel => cell(100 / row.length, picture(base, panel, 640 / row.length))).join("");
    return row.length === 1 ? `<tr>${group}</tr>` : `<tr>${cell(100, `<table ${table}><tr>${group}</tr></table>`)}</tr>`;
  }).join("\n");
  const nav = links.map(link => `<tr>${cell(100, picture(base, link, 384))}</tr>`).join("");
  const footer = `<table ${table}><tr>${cell(40, picture(base, farm, 256))}${cell(60, `<table ${table}>${nav}</table>`)}</tr></table>`;
  const address = c.macroNewYear?.showPostalAddress && opts.address
    ? `<tr><td align="center" class="maf-address" style="padding:12px 16px;color:${ink};font:13px/1.5 Arial,sans-serif">${e(opts.organizationName)} · ${e(opts.address)}</td></tr>` : "";
  return `<!doctype html>
<html lang="en" xmlns:o="urn:schemas-microsoft-com:office:office"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no,date=no,address=no,email=no">
<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only">
<title>New Year Sale 2027 | Macroalgae Farms</title>
<!--[if mso]><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml><![endif]-->
<style>
:root{color-scheme:only light;supported-color-schemes:light only}
table,td{border-spacing:0;mso-table-lspace:0pt;mso-table-rspace:0pt}
img{-ms-interpolation-mode:bicubic}
@media (prefers-color-scheme:dark){
.maf-letter,.maf-address{background-color:${paper}!important}
.maf-address{color:${ink}!important;-webkit-text-fill-color:${ink}!important}
}
[data-ogsb] .maf-letter,[data-ogsb] .maf-address,.maf-letter[data-ogsb]{background-color:${paper}!important}
[data-ogsc] .maf-address,.maf-address[data-ogsc]{color:${ink}!important}
</style></head>
<body style="margin:0;padding:0;color-scheme:only light;background-color:#f3f2ed;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${e(c.preview || "")}</div>
<table ${table}><tr><td style="padding:0" align="center">
<!--[if mso]><table role="presentation" width="640" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<div style="max-width:640px;width:100%;margin:0 auto">
<table ${table} class="maf-letter" bgcolor="${paper}">
${content}
<tr>${cell(100, footer)}</tr>
${address}
</table></div>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
}