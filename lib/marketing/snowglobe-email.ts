import { escapeHtml as e, type CampaignEmailProduct, type Content } from "./rules";
import { REEFMAS_SALE } from "./reefmas";
import { holidayDiscountPercent } from "./holiday-prices";
import { snowglobePhotoUrl } from "./snowglobe-photo-url";

type Options = { assetBaseUrl: string; unsubscribe: string; address: string };
const table = 'role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0"';
const sans = "DM,Arial,sans-serif";
const store = "https://coralsanonymous.com/discount/DECKMYTANK?redirect=";
const wysiwyg = store + encodeURIComponent("/collections/wysiwyg");
const macroalgae = store + encodeURIComponent("/collections/macroalgae");
const hero = "Mega Reefmas Sale · Up to 75% off · Shop all deals";
const rewards = "Reefmas Rewards · Spend $500+ for a $50 gift card or $1,000+ for a $100 gift card. One gift card per order, for a future purchase.";
const offer = "Extra 20% off WYSIWYG and macroalgae with code DECKMYTANK.";

export function snowglobePlainText(c: Content, unsubscribe: string, address: string) {
  return [
    hero, REEFMAS_SALE, rewards, offer, "Reefmas Best Sellers",
    ...(c.reefmas?.products ?? []).map(p => {
      const discount = holidayDiscountPercent(p);
      return [p.title, p.variantLabel, p.salePrice, discount && `Was ${p.compareAtPrice} (${discount}% off)`, p.url].filter(Boolean).join(" · ");
    }),
    "Shop all deals: " + REEFMAS_SALE,
    "Shop WYSIWYG: " + wysiwyg, "Shop Macroalgae: " + macroalgae,
    "Corals Anonymous", c.reefmas?.showPostalAddress && address, "Unsubscribe: " + unsubscribe,
  ].filter(Boolean).join("\n\n");
}

// The desktop version is fluid and complete on clients that discard media queries.
// Keep photos and tags together, with editable product info rendered as live text.
function images(desktop: string, mobile: string, alt: string, width = 680) {
  const style = `border:0;width:100%;height:auto;color:#001d4a;font:14px/1.25 ${sans};`;
  if (!mobile) return `<img src="${e(desktop)}" width="${width}" alt="${e(alt)}" style="display:block;${style}">`;
  return `<img class="sg-desktop" src="${e(desktop)}" width="${width}" alt="${e(alt)}" style="display:block;${style}"><!--[if !mso]><!--><img class="sg-mobile" src="${e(mobile)}" width="${width === 680 ? 390 : 195}" alt="${e(alt)}" style="display:none;mso-hide:all;max-height:0;overflow:hidden;${style}"><!--<![endif]-->`;
}

function panel(base: string, name: string, text: string, link?: string) {
  const ext = name === "hero" || name === "rewards" ? "jpg" : "png";
  const src = (size: string) => base + "snow-" + name + "-" + size + "-v1." + ext;
  const art = images(src("desktop"), name === "hero" ? "" : src("mobile"), text);
  return `<tr><td colspan="2" style="padding:0;font-size:0;line-height:0">${link ? `<a href="${e(link)}" style="display:block">${art}</a>` : art}</td></tr>`;
}

// Preserve the approved line breaks for these titles in any slot. Let new titles wrap.
const titleLines = new Map([
  ["Aussie Blue Duncan", "Aussie Blue"],
  ["Red and White Coco Worm", "Red and White"],
  ["Rose Gold Branching Hammer", "Rose Gold"],
]);

function item(product: CampaignEmailProduct, index: number, base: string) {
  const right = index % 2 === 1;
  const href = e(product.url);
  const discount = holidayDiscountPercent(product);
  const photo = (mobile: boolean) => snowglobePhotoUrl(base, product.image!, discount, right, mobile);
  const label = discount ? product.title + " · " + discount + "% OFF" : product.title;
  const ornament = `<td width="50%" valign="middle" class="sg-ice" bgcolor="#f1f7ff" style="padding:0;background-color:#f1f7ff;line-height:0;font-size:0"><a style="display:block" href="${href}">${images(photo(false), photo(true), label, 340)}</a></td>`;
  const firstLine = titleLines.get(product.title);
  const title = firstLine ? e(firstLine) + " <br>" + e(product.title.slice(firstLine.length + 1)) : e(product.title);
  const compare = discount ? ` <s class="sg-was" style="color:#5d6b81;font-size:.58em;font-weight:500;letter-spacing:0;white-space:nowrap">${e(product.compareAtPrice!)}</s>` : "";
  const copy = `<td width="50%" valign="middle" align="center" bgcolor="#f1f7ff" class="sg-ice" style="background-color:#f1f7ff;text-align:center;overflow-wrap:anywhere;word-break:break-word">
    <div style="padding:10px ${right ? "2% 10px 12%" : "12% 10px 2%"}">
      <a class="sg-product" href="${href}" style="display:block;text-decoration:none;color:#001d4a;font:620 28px/1.06 Fraunces,Georgia,serif;letter-spacing:-.035em">${title}</a>
      ${product.variantLabel ? `<div class="sg-variant" style="font:540 15px/1.15 ${sans};margin-top:9px;color:#375b84">${e(product.variantLabel)}</div>` : ""}
      <div class="sg-price" style="margin-top:16px;font:800 31px/1.07 ${sans};color:#032355;letter-spacing:-.045em"><span style="white-space:nowrap">${e(product.salePrice!)}</span>${compare}</div>
      <a href="${href}" class="sg-shop" style="display:inline-block;background-color:#011c49;background-image:linear-gradient(#173d72,#011c49);border-radius:60px;margin-top:17px;padding:12px 0;width:61%;color:#fff;text-decoration:none;white-space:nowrap;font:780 16px/1.1 ${sans}">Shop now &nbsp;→</a>
    </div>
  </td>`;
  return `<tr class="sg-item">${right ? copy + ornament : ornament + copy}</tr>`;
}

const palette = {
  canvas: "background-color:#e2eaf5!important",
  ice: "background-color:#f1f7ff!important",
  product: "color:#001d4a!important",
  variant: "color:#375b84!important",
  price: "color:#032355!important",
  was: "color:#5d6b81!important",
  shop: "background-color:#011c49!important;color:#ffffff!important",
  footer: "background-color:#06234b!important;color:#e5f1ff!important",
  nav: "color:#ffffff!important",
  star: "color:#f5cd7a!important",
};

function paletteCSS(outlook = false) {
  return Object.entries(palette).map(([key, rule]) => {
    const cls = ".sg-" + key;
    return (outlook ? `[data-ogsc] ${cls},[data-ogsb] ${cls},${cls}[data-ogsc],${cls}[data-ogsb]` : cls) + "{" + rule + "}";
  }).join("\n");
}

export function renderSnowglobeEmail(c: Content, { assetBaseUrl, address, unsubscribe }: Options) {
  const assets = assetBaseUrl + "/api/marketing/reefmas-assets/";
  const products = c.reefmas?.products ?? [];
  const nav = (url: string, name: string) => `<a class="sg-nav" href="${e(url)}" style="display:inline-block;color:#fff;text-decoration:none;font-weight:650;padding:4px">${name}</a>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only">
  <title>Reefmas Best Sellers</title>
  <style>
    :root{color-scheme:only light;supported-color-schemes:light only}
    @media (prefers-color-scheme:dark){${paletteCSS()}}
  </style>
  <style>${paletteCSS(true)}</style>
  <style>
    @font-face{font-family:Fraunces;src:url('${e(assets)}fraunces-v1.woff2') format('woff2');font-weight:500 900}
    @font-face{font-family:DM;src:url('${e(assets)}dm-sans-v1.woff2') format('woff2');font-weight:400 900}
  </style>
  <style>
    table{border-spacing:0;mso-table-lspace:0;mso-table-rspace:0}
    img{-ms-interpolation-mode:bicubic}
    @media only screen and (max-width:679px){
      .sg-product{font-size:21px!important;font-size:4.16vw!important}
      .sg-variant{font-size:13px!important;margin-top:1.35vw!important}
      .sg-price{font-size:23px!important;font-size:4.6vw!important;margin-top:2.35vw!important}
      .sg-shop{font-size:14px!important;font-size:2.5vw!important;margin-top:2.5vw!important;padding:1.8vw 0!important}
    }
    @media only screen and (max-width:490px){
      .sg-desktop{display:none!important;max-height:0!important;overflow:hidden!important}
      .sg-mobile{display:block!important;max-height:none!important}
      .sg-product{font-size:17px!important;font-size:4.55vw!important}
      .sg-variant{font-size:12px!important;margin-top:6px!important}
      .sg-price{font-size:20px!important;font-size:5.4vw!important;margin-top:10px!important}
      .sg-shop{font-size:12px!important;width:70%!important;margin-top:11px!important;padding:9px 0!important}
      .sg-footer{font-size:12px!important;padding:16px 6px!important}
    }
  </style></head>
  <body class="sg-canvas" style="margin:0;padding:0;color-scheme:only light;background-color:#e2eaf5;-webkit-text-size-adjust:100%">
  <div style="display:none;overflow:hidden;max-height:0;mso-hide:all">${e(c.preview || "")}</div>
  <table ${table} class="sg-canvas" bgcolor="#e2eaf5" style="background-color:#e2eaf5"><tr><td align="center" style="padding:0">
    <!--[if mso]><table role="presentation" width="680" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
    <table ${table} class="sg-ice" align="center" bgcolor="#f1f7ff" style="width:100%;max-width:680px;table-layout:fixed;background-color:#f1f7ff">
      ${panel(assets, "hero", hero, REEFMAS_SALE)}
      ${panel(assets, "rewards", rewards, REEFMAS_SALE)}
      ${panel(assets, "code", offer, wysiwyg)}
      ${panel(assets, "heading", "Reefmas Best Sellers")}
      ${products.map((product, i) => item(product, i, assetBaseUrl)).join(
        '<tr><td colspan="2" height="1" style="font-size:0;line-height:0;height:1px;background-image:linear-gradient(90deg,transparent,#c6dcf4,transparent)"></td></tr>'
      )}
      ${panel(assets, "shop", "Shop all deals", REEFMAS_SALE)}
      <tr><td colspan="2" align="center" bgcolor="#06234b" class="sg-footer" style="font:14px/1.5 ${sans};background-color:#06234b;background-image:linear-gradient(#06234b,#06234b);color:#e5f1ff;padding:22px 8px;text-align:center">
        ${nav(wysiwyg, "Shop WYSIWYG")} <span class="sg-star" style="color:#f5cd7a">&nbsp; ✦ &nbsp;</span> ${nav(macroalgae, "Shop Macroalgae")}
        <div style="margin-top:7px;font-size:.94em">Corals Anonymous &nbsp;·&nbsp; <a class="sg-nav" style="color:#fff;text-decoration:underline;text-underline-offset:2px" href="${e(unsubscribe)}">Unsubscribe</a></div>
        ${c.reefmas?.showPostalAddress && address ? `<div style="margin-top:6px">${e(address)}</div>` : ""}
      </td></tr>
    </table><!--[if mso]></td></tr></table><![endif]-->
  </td></tr></table></body></html>`;
}
