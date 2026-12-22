import { escapeHtml as e } from "./rules";
import { closingStyles } from "./last-call-closing";

// Reassert the inline brand colors in clients that try to recolor messages.
// Use separate selectors wherever the original surfaces or text differ.
const colors = {
  outer: "background-color:#ecefe9",
  paper: "background-color:#fff5df",
  logo: "background-color:#002e27",
  pine: "background-color:#003d32",
  ivory: "color:#fff6df",
  honey: "color:#ffdc80",
  "grid-title": "color:#b40319",
  name: "color:#003f32",
  photo: "color:#003f32",
  "feature-photo": "color:#fff5df",
  muted: "color:#254d42",
  "was-grid": "color:#375b51",
  price: "color:#b40319",
  band: "background-color:#ffda7a;color:#063828",
  gold: "background-color:#ffdb80;color:#093726",
  green: "background-color:#003f32;color:#fff",
};

function palette(outlook = false) {
  return Object.entries(colors).map(([name, style]) => {
    const c = ".lc-" + name;
    const selectors = outlook ? `[data-ogsc] ${c},[data-ogsb] ${c},${c}[data-ogsc],${c}[data-ogsb]` : c;
    return selectors + "{" + style.split(";").map(value => value + "!important").join(";") + "}";
  }).join("\n");
}

export function lastCallStyles(base: string, brand: string) {
  // Keep content sized for small screens inline. Put layout rules before
  // optional color overrides and fonts in case a client truncates head CSS.
  return `<style>
  :root{color-scheme:only light;supported-color-schemes:light only}
  table{border-spacing:0;mso-table-lspace:0;mso-table-rspace:0}
  img{-ms-interpolation-mode:bicubic}
  </style>
  <style>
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
  @media only screen and (max-width:679px){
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
