import { escapeHtml as e, type Content } from "./rules";
import { REEFMAS_SALE } from "./reefmas";
import { newYearAsset, newYearCards, newYearCollections, newYearOffer } from "./new-year-2027";

type Options = { assetBaseUrl: string; unsubscribe: string; address: string; organizationName: string };
type Tile = { art: string; alt: string; url?: string };
const store = "https://coralsanonymous.com/";
const contact = "HappyReefing@CoralsAnonymous.com";

// Use one set of destinations for the visual and plain-text alternatives.
function sections(c: Content): Tile[][] {
  const picks = newYearCards(c.reefmas?.products);
  const collections = newYearCollections.map(([art, label, slug]) => ({
    art, alt: "Shop " + label, url: store + "collections/" + slug,
  }));
  return [
    [{ art: "hero", url: REEFMAS_SALE, alt: `Corals Anonymous. 2027 New Year Grand Sale. ${newYearOffer}. Shop all deals. 6 picks at $30 or less.` }],
    picks.slice(0, 2), picks.slice(2, 4), picks.slice(4),
    [{ art: "shop", url: REEFMAS_SALE, alt: "Shop the full sale" }],
    [{ art: "collections", alt: "Shop by collection" }],
    collections.slice(0, 3), collections.slice(3),
    [{ art: "wave", alt: "Happy reefing! Corals Anonymous" }],
  ];
}

export function newYearPlainText(c: Content, unsubscribe: string, address: string, organizationName: string) {
  return [
    ...sections(c).flat().map(({ alt, url }) => url ? alt + "\n" + url : alt),
    store, contact,
    c.reefmas?.showPostalAddress && address && organizationName + " · " + address,
    "Unsubscribe: " + unsubscribe,
  ].filter(Boolean).join("\n\n");
}

// A mail client can drop the picture/source element and every head style.
// The fallback JPEG still contains the whole card and the same discount.
function tile(base: string, { art, alt, url }: Tile, count: number) {
  const percent = (100 / count).toFixed(6);
  const small = e(base + newYearAsset("mobile", art));
  const large = e(base + newYearAsset("desktop", art));
  const image = `<picture style="display:block"><source media="(min-width:480px)" srcset="${large}"><img width="${618 / count}" border="0" src="${small}" alt="${e(alt)}" style="width:100%;height:auto;vertical-align:top;border:0;display:block;color:#fff8eb;font:bold 14px/1.35 Arial,sans-serif;text-align:center"></picture>`;
  const linked = url ? `<a href="${e(url)}" style="display:block;border:0;text-decoration:none;line-height:0;font-size:0;color:#fff8eb">${image}</a>` : image;
  return `<td valign="top" align="center" width="${percent}%" style="width:${percent}%;font-size:0;line-height:0;padding:0;mso-line-height-rule:exactly">
${linked}
</td>`;
}

export function renderNewYearEmail(c: Content, options: Options) {
  const { address, assetBaseUrl, organizationName, unsubscribe } = options;
  const base = assetBaseUrl.replace(/\/$/, "") + "/api/marketing/reefmas-assets/";
  const rows = sections(c).map(group => `<tr><td valign="top" style="padding:0;line-height:0;font-size:0">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:collapse;width:100%;table-layout:fixed"><tr>
${group.map(item => tile(base, item, group.length)).join("")}
</tr></table>
</td></tr>`).join("");
  const postal = c.reefmas?.showPostalAddress && address
    ? `<div style="margin:10px 12px 0;color:#e6edff;font:normal 12px/1.5 Arial,sans-serif">${e(organizationName)} · ${e(address)}</div>` : "";
  return `<!DOCTYPE html>
<html lang="en" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no,date=no,address=no,email=no">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<title>New Year Grand Sale | Corals Anonymous</title>
<!--[if mso]><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml><![endif]-->
<style>
:root{color-scheme:only light;supported-color-schemes:light only}
table,td{border-spacing:0;mso-table-lspace:0pt;mso-table-rspace:0pt}
img{-ms-interpolation-mode:bicubic}
@media screen and (min-width:480px){.ny-nav{font-size:15px!important}}
</style>
<style>
@media (prefers-color-scheme:dark){
.ny-foot{background-color:#060f29!important}
.ny-nav,.ny-nav a{color:#e6edff!important;-webkit-text-fill-color:#e6edff!important}
.ny-star{color:#ffdb80!important;-webkit-text-fill-color:#ffdb80!important}
.ny-paper{background-color:#081a43!important}
}
[data-ogsc] .ny-nav,[data-ogsc] .ny-nav a,[data-ogsb] .ny-nav a,.ny-nav a[data-ogsc]{color:#e6edff!important}
[data-ogsb] .ny-foot,.ny-foot[data-ogsb]{background-color:#060f29!important}
[data-ogsb] .ny-paper,.ny-paper[data-ogsb]{background-color:#081a43!important}
[data-ogsc] .ny-star{color:#ffdb80!important}
</style>
</head>
<body style="color-scheme:only light;supported-color-schemes:light only;margin:0;padding:0;background-color:#f0f3fa;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${e(c.preview || "")}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;table-layout:fixed"><tr><td align="center" style="padding:0">
<!--[if mso]><table role="presentation" width="618" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<div class="ny-message" style="width:100%;max-width:618px;margin:0 auto">
<table role="presentation" class="ny-paper" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="#081a43" style="width:100%;border-collapse:collapse;table-layout:fixed;background-color:#081a43">
${rows}
<tr><td align="center" class="ny-foot ny-nav" bgcolor="#060f29" style="padding:6px 4px 24px;text-align:center;font:bold 12px/1.6 Arial,sans-serif;color:#e6edff;background-color:#060f29;background-image:linear-gradient(#060f29,#060f29)">
<a href="${store}" style="color:#e6edff;text-decoration:underline">Visit our store</a>&nbsp; <span class="ny-star" style="color:#ffdb80">✦</span> &nbsp;<a href="mailto:${contact}" style="color:#e6edff;text-decoration:underline">Contact us</a>&nbsp; <span class="ny-star" style="color:#ffdb80">✦</span> &nbsp;<a href="${e(unsubscribe)}" style="color:#e6edff;text-decoration:underline">Unsubscribe</a>
${postal}
</td></tr></table>
</div>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
}
