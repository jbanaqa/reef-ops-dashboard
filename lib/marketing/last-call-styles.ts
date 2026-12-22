import { escapeHtml as e } from "./rules";
import { closingStyles } from "./last-call-closing";

const dark = {
  outer: "background-color:#07131b",
  paper: "background-color:#102628",
  pine: "background-color:#00362e",
  ivory: "color:#fff6df",
  honey: "color:#ffdb80",
  "grid-title": "color:#ffdc87",
  name: "color:#fff4dc",
  photo: "color:#f8f2e0",
  muted: "color:#c4dbd8",
  price: "color:#ff9c99",
  badge: "background-color:#ad071a;color:white",
  salebar: "background-color:#ab0716",
  sale: "background-color:#fff6db;color:#073e30",
  gold: "background-color:#ffdb80;color:#093726",
  green: "background-color:#136153;color:#fff",
};

function palette(outlook = false) {
  return Object.entries(dark).map(([name, style]) => {
    const c = ".lc-" + name;
    const selectors = outlook ? `[data-ogsc] ${c},[data-ogsb] ${c},${c}[data-ogsc],${c}[data-ogsb]` : c;
    return selectors + "{" + style.split(";").map(value => value + "!important").join(";") + "}";
  }).join("\n");
}

export function lastCallStyles(base: string, brand: string) {
  // Keep content sized for small screens inline. Put layout rules before
  // optional color overrides and fonts in case a client truncates head CSS.
  // The CSS root restores custom dark mode in clients that understand it.
  return `<style>
  :root{color-scheme:light dark;supported-color-schemes:light dark}
  table{border-spacing:0;mso-table-lspace:0;mso-table-rspace:0}
  img{-ms-interpolation-mode:bicubic}
  </style>
  <style>
  .lc-sale{font-size:24px!important;padding:15px 8%!important}
  .lc-band{font-size:26px!important}
  .lc-hero-title{font-size:34px!important}
  .lc-was{font-size:22px!important;margin-top:12px!important}
  .lc-now{font-size:76px!important}
  .lc-now.lc-long{font-size:48px!important}
  .lc-save{font-size:24px!important}
  .lc-feature-detail{font-size:19px!important;padding:7px 0 16px!important}
  .lc-grid-title{font-size:42px!important}
  .lc-name{font-size:26px!important}
  .lc-detail{font-size:17px!important}
  .lc-price{font-size:34px!important;padding:9px 0 15px!important}
  .lc-cta{font-size:19px!important;padding:13px 8%!important}
  .lc-badge{font-size:16px!important;line-height:18px!important;padding:8px 15px!important;margin-top:-34px!important}
  @media only screen and (max-width:679px){
    .lc-sale{font-size:17px!important;font-size:4.3vw!important;padding:2.8vw 7vw!important}
    .lc-band{font-size:15px!important;font-size:4vw!important}
    .lc-hero-title{font-size:21px!important;font-size:5.15vw!important}
    .lc-was{margin-top:2vw!important;font-size:3.8vw!important}
    .lc-now{font-size:42px!important;font-size:12vw!important}
    .lc-now.lc-long{font-size:7.4vw!important}
    .lc-save{font-size:4vw!important}
    .lc-feature-detail{font-size:3.5vw!important;padding:1.2vw 0 2.8vw!important}
    .lc-grid-title{font-size:24px!important;font-size:6.35vw!important}
    .lc-name{font-size:17px!important;font-size:4.08vw!important}
    .lc-detail{font-size:12px!important;font-size:3.16vw!important;padding-top:1.4vw!important}
    .lc-price{font-size:21px!important;font-size:5.55vw!important;padding:1.6vw 0 2.45vw!important}
    .lc-cta{font-size:14px!important;font-size:3.5vw!important;padding:2.35vw 3.1vw!important}
    .lc-feature .lc-cta{font-size:3.78vw!important;padding:2.8vw 3.2vw!important}
    .lc-badge{font-size:3.2vw!important;line-height:3.8vw!important;padding:1.1vw 2.5vw!important;margin-top:-6vw!important}
  }
  @media only screen and (max-width:359px){
    .lc-detail{font-size:11px!important}
    .lc-cta{font-size:11.8px!important;padding-left:1.5vw!important;padding-right:1.5vw!important;letter-spacing:-.02em!important}
    .lc-price{font-size:18px!important}
    .lc-name{font-size:14px!important}
  }
  </style>
  ${closingStyles}
  <style>
  .lcf-fine a,.lcf-address a,a[x-apple-data-detectors]{color:inherit!important;text-decoration:inherit!important;font:inherit!important}
  @media (prefers-color-scheme:dark){${palette()}}
  </style>
  <style>${palette(true)}</style>
  <style>
  @media (prefers-color-scheme:light),(prefers-color-scheme:dark){
    .lc-band{background-image:linear-gradient(95deg,#efb64c,#fff0b1,#efb64c)}
    .lcf-offer{background-image:linear-gradient(125deg,#104676,#031b40)}
    .lcf-stub{background-image:linear-gradient(125deg,#ffce65,#ffeda9,#ffd574)}
    .lcf-cta{background-image:linear-gradient(#cf1524,#aa0219)}
  }
  </style>
  <style>
  @font-face{font-family:Fraunces;src:url('${e(base)}fraunces-v1.woff2') format('woff2');font-weight:500 900}
  @font-face{font-family:DM;src:url('${e(base)}dm-sans-v1.woff2') format('woff2');font-weight:400 900}
  @font-face{font-family:BoldCA;src:url('${e(brand)}barlow-italic-900-v1.woff2') format('woff2');font-weight:900}
  @font-face{font-family:Tall;src:url('${e(brand)}barlow-normal-800-v1.woff2') format('woff2');font-weight:800}
  </style>`;
}
