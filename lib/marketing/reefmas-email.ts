import { escapeHtml as e, type CampaignEmailProduct, type Content } from "./rules";
import { REEFMAS_BUNDLE, REEFMAS_SALE } from "./reefmas";
import { reefmasPhotoUrl } from "./reefmas-photo-url";
import { lastCallPlainText, renderLastCallEmail } from "./last-call-email";
import { newYearPlainText, renderNewYearEmail } from "./new-year-2027-email";
import { renderSnowglobeEmail, snowglobePlainText } from "./snowglobe-email";

type Options = { assetBaseUrl: string; unsubscribe: string; address: string; organizationName: string };
const table = 'role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0"';
const sans = "DM,Arial,sans-serif";
const serif = "Fraunces,Georgia,serif";
const gift = "A Reefmas gift for you. $50 gift card when you spend $500+ or $100 when you spend $1,000+. One gift card per order, for use on a future purchase.";
const pack = "Reefmas exclusive bundle. Red Coral and Codium in one limited-time macroalgae pack. 2 colonies for $74.99, was $99.99. Extra 20% off macroalgae with code DECKMYTANK.";

// Gmail and Apple Mail use the light-only declarations in the head. Also
// restore matching foregrounds and backgrounds in clients that expose a dark
// preference or annotate recolored nodes (Outlook). Keep these rules separate
// from the responsive CSS so clients that discard them keep the mobile layout.
const lightPalette = {
  canvas: "background-color:#e7ede7!important",
  paper: "background-color:#fff7e6!important",
  art: "color:#073e2e!important",
  grid: "background-color:#fff9eb!important",
  card: "background-color:#fffdf4!important;border-color:#edd8b4!important",
  copy: "background-color:#fffdf4!important;color:#163f30!important",
  photo: "color:#163f30!important",
  product: "color:#163f30!important",
  variant: "color:#716448!important",
  price: "color:#a10e26!important",
  original: "color:#806e5c!important",
  link: "border-top-color:#e8d8ba!important",
  shop: "color:#15533e!important",
  footer: "background-color:#093929!important;border-top-color:#ecc06a!important;color:#f4e9ca!important",
  name: "color:#f4e9ca!important",
  address: "color:#f4e9ca!important",
  nav: "color:#f0dfbf!important",
  star: "color:#f2c068!important",
};

const colors = Object.entries(lightPalette);
const lightStyles = `<style>
    :root{color-scheme:only light;supported-color-schemes:light only}
    @media (prefers-color-scheme:light),(prefers-color-scheme:dark){
      .rm-footer{background-image:linear-gradient(105deg,#0b3626,#06432d,#0b3626)}
    }
    @media (prefers-color-scheme:dark){
      ${colors.map(([name, rules]) => `.rm-${name}{${rules}}`).join("\n      ")}
    }
  </style>
  <style>
    ${colors.map(([name, rules]) => {
      const cls = ".rm-" + name;
      return `[data-ogsc] ${cls},[data-ogsb] ${cls},${cls}[data-ogsc],${cls}[data-ogsb]{${rules}}`;
    }).join("\n    ")}
  </style>`;

function prices(product: CampaignEmailProduct) {
  const price = product.salePrice || "";
  const compare = product.compareAtPrice || "";
  const amount = (v: string) => /^\$[\d,]+(?:\.\d\d)?$/.test(v) ? Number(v.replace(/[$,]/g, "")) : 0;
  const now = amount(price);
  const was = amount(compare);
  const cheaper = now > 0 && was > now;
  return { price, original: cheaper ? compare : "", discount: cheaper ? Math.round(100 * (was - now) / was) : 0 };
}

export function reefmasPlainText(c: Content, unsubscribe: string, address: string, organizationName: string) {
  if (c.reefmas?.edition === "new-year-2027") return newYearPlainText(c, unsubscribe, address, organizationName);
  if (c.reefmas?.edition === "last-call") return lastCallPlainText(c, unsubscribe, address, organizationName);
  if (c.reefmas?.edition === "snowglobe") return snowglobePlainText(c, unsubscribe, address);
  return [
    "Mega Reefmas Sale · Up to 75% off",
    "Shop all deals: " + REEFMAS_SALE,
    gift,
    pack,
    "Choose your pack: " + REEFMAS_BUNDLE,
    "Reefmas picks",
    ...(c.reefmas?.products ?? []).map(p => {
      const { price, original } = prices(p);
      return [p.title, p.variantLabel, price, original && "Was " + original, p.url].filter(Boolean).join(" · ");
    }),
    "Shop all deals: " + REEFMAS_SALE,
    organizationName,
    c.reefmas?.showPostalAddress && address,
    "Unsubscribe: " + unsubscribe,
  ].filter(Boolean).join("\n\n");
}

// Default to a complete, fluid desktop image when a mail app strips media queries.
// Both versions of the rewards panel are original animated GIFs with a complete first frame.
function artwork(base: string, section: string, extension: string, alt: string, url?: string) {
  const image = (size: string) => e(base + section + "-" + size + "-v1." + extension);
  const label = e(alt);
  const images = `<img class="rm-desktop" src="${image("desktop")}" alt="${label}" width="680" style="display:block;width:100%;height:auto;border:0">
    <!--[if !mso]><!--><img class="rm-mobile" src="${image("mobile")}" alt="${label}" width="390" style="display:none;mso-hide:all;width:100%;height:auto;max-height:0;overflow:hidden;border:0"><!--<![endif]-->`;
  return `<tr><td class="rm-art" style="font:15px/1.4 ${sans};text-align:center;color:#073e2e;">${url ? `<a class="rm-art" href="${e(url)}" style="display:block;color:#073e2e;">${images}</a>` : images}</td></tr>`;
}

function pick(p: CampaignEmailProduct & ReturnType<typeof prices>, index: number, base: string, stackPrices: boolean) {
  const { price, original, discount } = p;
  const href = e(p.url);
  const photo = p.image && reefmasPhotoUrl(base, p.image, discount, index % 2 === 1);
  const label = discount ? p.title + " · " + discount + "% OFF" : p.title;
  const sale = original ? `<s class="rm-original" style="${stackPrices ? "display:block;" : "margin-left:3px;"}font-size:0.64em;font-weight:500;color:#806e5c;white-space:nowrap;letter-spacing:0;">${e(original)}</s>` : "";
  // A table cell's height is only a minimum. Bound the labels inside it even
  // when a mail client drops the style sheet or doesn't support line clamping.
  return `<div class="rm-column" style="width:33.32%;display:inline-block;vertical-align:top;">
    <table ${table} style="table-layout:fixed"><tr><td class="rm-gap${index >= 4 ? " rm-last" : ""}" style="padding:0 7px ${index >= 3 ? 0 : 19}px">
      <table ${table} class="rm-card" bgcolor="#fffdf4" style="background-color:#fffdf4;border:1px solid #edd8b4;border-radius:13px;box-shadow:0 2px 0 #dfc99a,0 4px 12px #59331014;table-layout:fixed;">
        <tr><td><a href="${href}" style="display:block;"><img class="rm-photo" src="${e(photo || p.image || "")}" alt="${e(label)}" width="195" style="border-radius:12px 12px 0 0;width:100%;height:auto;aspect-ratio:392/335;display:block;border:0;font:14px/18px ${sans};color:#163f30;"></a></td></tr>
        <tr><td class="rm-copy" bgcolor="#fffdf4" style="color:#163f30;background-color:#fffdf4;border-radius:0 0 12px 12px;padding:11px 11px 12px;text-align:left;overflow-wrap:anywhere;word-break:break-word;">
          <table ${table} style="table-layout:fixed;">
            <tr><td class="rm-title" valign="top" style="font:765 17.5px/19px ${serif};letter-spacing:-.026em;"><a class="rm-product" href="${href}" title="${e(p.title)}" style="display:block;height:57px;overflow:hidden;text-decoration:none;color:#163f30;">${e(p.title)}</a></td></tr>
            <tr><td class="rm-variant" style="font:13px/16px ${sans};color:#716448;padding:4px 0 10px;"><div style="height:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${p.variantLabel ? e(p.variantLabel) : "&nbsp;"}</div></td></tr>
            <tr><td class="rm-price" style="font:850 21px/1.1 ${sans};letter-spacing:-.04em;color:#a10e26;padding-bottom:5px;"><div style="height:${stackPrices ? "2.05" : "1.3"}em;white-space:nowrap;">${e(price)} ${sale}</div></td></tr>
            <tr><td class="rm-link" style="border-top:1px solid #e8d8ba;padding-top:8px;font:800 14px/18px ${sans};"><a class="rm-shop" href="${href}" style="display:block;white-space:nowrap;text-decoration:none;color:#15533e;"><span class="rm-shop" style="float:right;font-size:17px;">⟶</span>Shop now</a></td></tr>
          </table>
        </td></tr>
      </table>
    </td></tr></table>
  </div>`;
}

export function renderReefmasEmail(c: Content, options: Options) {
  if (c.reefmas?.edition === "new-year-2027") return renderNewYearEmail(c, options);
  if (c.reefmas?.edition === "last-call") return renderLastCallEmail(c, options);
  if (c.reefmas?.edition === "snowglobe") return renderSnowglobeEmail(c, options);
  const { assetBaseUrl, unsubscribe, address, organizationName } = options;
  const assets = assetBaseUrl + "/api/marketing/reefmas-assets/";
  const products = (c.reefmas?.products ?? []).map(product => ({ ...product, ...prices(product) }));
  // Keep the original two-line spacing for short names on wide cards. On
  // narrower cards, allow three lines even for the standard set of picks.
  const shortNames = products.every(p => p.title.length <= 26);
  // Reserve the same second price line for every card if a pair is wider
  // than "$99.99 $99.99", including cards without a comparison price.
  const stackPrices = products.some(({ price, original }) => original && (price.length > 6 || original.length > 6));
  const grid = products.map((product, index) => {
    const start = index % 3 === 0 ? "<tr>" : "";
    const end = index % 3 === 2 ? "</tr>" : "";
    return `<!--[if mso]>${start}<td width="212" valign="top"><![endif]-->${pick(product, index, assetBaseUrl, stackPrices)}<!--[if mso]></td>${end}<![endif]-->`;
  }).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light only">
  <meta name="supported-color-schemes" content="light only">
  <title>Mega Reefmas Sale</title>
  ${lightStyles}
  <style>
    @font-face{font-family:Fraunces;src:url('${e(assets)}fraunces-v1.woff2') format('woff2');font-weight:600 900}
    @font-face{font-family:DM;src:url('${e(assets)}dm-sans-v1.woff2') format('woff2');font-weight:400 900}
  </style>
  <style>
    table{border-spacing:0;mso-table-lspace:0;mso-table-rspace:0}
    img{-ms-interpolation-mode:bicubic}
    @media only screen and (min-width:561px) and (max-width:610px){
      .rm-title{font-size:15px!important;line-height:17px!important}
      .rm-product{height:51px!important}
      .rm-price{font-size:19px!important}
    }
    @media only screen and (max-width:560px){
      .rm-desktop{display:none!important;max-height:0!important;overflow:hidden!important}
      .rm-mobile{display:block!important;max-height:none!important}
      .rm-grid{padding:0 2.7%!important}
      .rm-column{width:49.99%!important}
      .rm-gap{padding:0 6px 14px!important}
      .rm-photo{aspect-ratio:1.12!important;object-fit:cover}
      .rm-copy{padding:10px 10px 9px!important}
      .rm-title{font-size:16px!important;line-height:17.5px!important}
      .rm-product{height:52.5px!important}
      .rm-variant{font-size:12px!important;line-height:15px!important;padding:4px 0 8px!important}
      .rm-price{font-size:20px!important;padding-bottom:4px!important}
      .rm-link{font-size:13px!important;padding-top:7px!important}
      .rm-footer{padding:21px 8px 23px!important}
      .rm-name{font-size:18px!important}
    }
    @media only screen and (max-width:365px){
      .rm-title{font-size:14px!important;line-height:16px!important}
      .rm-product{height:48px!important}
      .rm-price{font-size:17px!important}
      .rm-gap{padding:0 4px 12px!important}
      .rm-copy{padding:8px!important}
    }
    .rm-last{padding-bottom:0!important}
  </style>
  <style>
    .rm-product{display:-webkit-box!important;-webkit-box-orient:vertical;-webkit-line-clamp:3;}
    ${shortNames ? `@media only screen and (min-width:660px){
      .rm-product{height:39px!important;-webkit-line-clamp:2;}
    }
    @media only screen and (min-width:430px) and (max-width:560px){
      .rm-product{height:35px!important;-webkit-line-clamp:2;}
    }` : ""}
  </style></head>
  <body class="rm-canvas" style="color-scheme:only light;supported-color-schemes:light only;margin:0;padding:0;background:#e7ede7;-webkit-text-size-adjust:100%;">
    <div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${e(c.preview || "")}</div>
    <table ${table} class="rm-canvas" bgcolor="#e7ede7" style="background-color:#e7ede7;"><tr><td align="center">
      <!--[if mso]><table role="presentation" width="680" cellspacing="0" cellpadding="0"><tr><td><![endif]-->
      <table ${table} class="rm-paper" bgcolor="#fff7e6" style="background-color:#fff7e6;max-width:680px;table-layout:fixed;margin:auto">
        ${artwork(assets, "hero", "jpg", "Corals Anonymous · Mega Reefmas Sale · Up to 75% off · Shop all deals", REEFMAS_SALE)}
        ${artwork(assets, "rewards", "gif", gift, REEFMAS_SALE)}
        ${artwork(assets, "bundle", "jpg", pack + " Choose your pack.", REEFMAS_BUNDLE)}
        ${artwork(assets, "picks-heading", "png", "Reefmas picks")}
        <tr><td class="rm-grid" align="center" bgcolor="#fff9eb" style="background-color:#fff9eb;padding:0 3.25%;font-size:0;line-height:0;background-image:linear-gradient(#fff9eb,#fff6e0);">
          <!--[if mso]><table role="presentation" width="636" border="0" cellspacing="0" cellpadding="0"><![endif]-->${grid}<!--[if mso]></table><![endif]-->
        </td></tr>
        ${artwork(assets, "shop", "png", "Shop all deals", REEFMAS_SALE)}
        <tr><td class="rm-footer" align="center" bgcolor="#093929" style="background-color:#093929;padding:27px 20px 31px;border-top:3px solid #ecc06a;color:#f4e9ca;font:12px/18px ${sans};">
          <strong class="rm-name" style="color:#f4e9ca;display:block;font:700 20px/1.35 ${serif};letter-spacing:-.035em;margin-bottom:7px;">${e(organizationName)}</strong>
          <a class="rm-nav" style="color:#f0dfbf;text-decoration:underline;text-underline-offset:3px;" href="https://coralsanonymous.com/">Visit our store</a>
          <span class="rm-star" style="color:#f2c068;">&nbsp; ✦ &nbsp;</span>
          <a class="rm-nav" style="color:#f0dfbf;text-decoration:underline;text-underline-offset:3px;" href="${e(unsubscribe)}">Unsubscribe</a>
          ${c.reefmas?.showPostalAddress && address ? `<div class="rm-address" style="color:#f4e9ca;margin-top:7px;">${e(address)}</div>` : ""}
        </td></tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td></tr></table>
  </body></html>`;
}
