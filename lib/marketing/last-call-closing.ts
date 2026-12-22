import { escapeHtml as e } from "./rules";
import { REEFMAS_SALE } from "./reefmas";

type FooterOptions = { unsubscribe: string; address: string; organizationName: string };
const shop = "https://coralsanonymous.com/";
const discount = shop + "discount/DECKMYTANK?redirect=";
const macro = discount + encodeURIComponent("/collections/macroalgae");
const wysiwyg = discount + encodeURIComponent("/collections/wysiwyg");
const table = 'role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0"';
const sans = "DM,Arial,sans-serif";
const serif = "Fraunces,Georgia,serif";
const terms = "Ends Dec 25 at 11:30 p.m. PT · One use per customer";
const giftTerms = "One gift card per qualifying order, for a future purchase.";

// Match the email's inline colors in clients that add dark mode attributes.
const colors = {
  ice: "background-color:#e1f1fe!important;border-color:#bdd9ec!important",
  cut: "background-color:#e1f1fe!important",
  ink: "color:#082b50!important",
  terms: "color:#1d4260!important",
  offer: "background-color:#062652!important;color:#fff!important",
  percent: "color:#ffebaa!important",
  stub: "background-color:#ffe198!important;color:#051c35!important",
  tear: "background-color:#ffe198!important;border-color:#965618!important",
  gifts: "background-color:#fffcf6!important",
  title: "color:#003f32!important",
  note: "color:#365149!important",
  deadline: "color:#ad0618!important",
  gold: "color:#bd8025!important",
  star: "color:#ffda84!important",
  cta: "background-color:#b60a1e!important;color:#fff!important",
  footer: "background-color:#00352f!important;color:#daeee7!important",
  nav: "color:#fff9e8!important",
};

function darkRules(outlook: boolean) {
  return Object.entries(colors).map(([key, rule]) => {
    const cls = ".lcf-" + key;
    const selector = outlook ? `[data-ogsc] ${cls},[data-ogsb] ${cls},${cls}[data-ogsc],${cls}[data-ogsb]` : cls;
    return selector + "{" + rule + "}";
  }).join("\n");
}

export const closingStyles = `<style>
  @media only screen and (min-width:601px){
    .lcf-offerline{font-size:31px!important}
    .lcf-only{font-size:18px!important}
    .lcf-label{font-size:17px!important}
    .lcf-code{font-size:29px!important}
    .lcf-choice{font-size:20px!important}
    .lcf-fine{font-size:17px!important}
    .lcf-heading{font-size:48px!important}
    .lcf-tier{font-size:25px!important}
    .lcf-cta{font-size:23px!important;padding:18px 40px!important}
    .lcf-name{font-size:25px!important}
  }
  @media only screen and (max-width:600px){
    .lcf-ice{padding:6vw 4% 3vw!important}
    .lcf-offer,.lcf-stub{padding:3.45vw 0!important}
    .lcf-offerline{font-size:17px!important;font-size:4.8vw!important}
    .lcf-only{font-size:11px!important;font-size:2.95vw!important}
    .lcf-label{font-size:11px!important;font-size:3.05vw!important}
    .lcf-code{font-size:16px!important;font-size:4.36vw!important}
    .lcf-fine{font-size:12px!important;font-size:3.15vw!important;margin-top:3.6vw!important}
    .lcf-choice{font-size:14px!important;font-size:3.65vw!important;padding:10px 0!important}
    .lcf-gifts{padding:6.7vw 5% 7.7vw!important}
    .lcf-deadline{font-size:13px!important;font-size:3.4vw!important}
    .lcf-heading{font-size:28px!important;font-size:7.5vw!important;margin:2vw 0 4.6vw!important}
    .lcf-tier{font-size:16px!important;font-size:4.32vw!important;margin-top:2.7vw!important}
    .lcf-cta{font-size:16px!important;font-size:4.2vw!important;padding:3.25vw 7vw!important;margin-top:5vw!important}
    .lcf-footer{padding:21px 12px 16px!important;font-size:12px!important}
    .lcf-name{font-size:20px!important}
  }
  @media only screen and (max-width:355px){
    .lcf-fine{font-size:11px!important}
    .lcf-only{font-size:10px!important}
    .lcf-code{font-size:14px!important}
  }
</style>
<style>@media (prefers-color-scheme:dark){${darkRules(false)}}</style>
<style>${darkRules(true)}</style>`;

// Each half of the cutout is part of a table cell. The borders and tear
// line stay in place even when the email app removes shadows and images.
function ticketEdge(edge: "top" | "bottom") {
  const top = edge === "top";
  const inside = top ? "bottom" : "top";
  const gap = "font-size:0;line-height:0;height:10px;";
  const rim = (side: "left" | "right", bg: string, rule: string, width: string) =>
    `<td ${width} bgcolor="${bg}" valign="${inside}" style="${gap}background-color:${bg}">
       <div style="height:4px;font-size:0;line-height:0;border-${edge}:1px solid ${rule};border-${side}:1px solid ${rule};border-${edge}-${side}-radius:4px">&nbsp;</div>
    </td>`;
  const notch = (side: "left" | "right", bg: string) =>
    `<td width="10" bgcolor="${bg}" style="${gap}background-color:${bg}">
       <div class="lcf-cut" style="${gap}background-color:#e1f1fe;border-${inside}-${side}-radius:10px">&nbsp;</div>
    </td>`;
  return `<tr aria-hidden="true">
    <td width="5" bgcolor="#062652" style="${gap}background-color:#062652;border-${edge}-left-radius:6px">&nbsp;</td>
    ${rim("left", "#062652", "#f4cc80", 'width="49%"')}
    ${notch("left", "#062652")}${notch("right", "#ffe198")}
    ${rim("right", "#ffe198", "#a8661c", "")}
    <td width="5" bgcolor="#ffe198" style="${gap}background-color:#ffe198;border-${edge}-right-radius:6px">&nbsp;</td>
  </tr>`;
}

function ticket() {
  return `<table ${table} class="lcf-ticket" style="table-layout:fixed;border-collapse:separate;border-spacing:0">
    ${ticketEdge("top")}
    <tr>
      <td bgcolor="#062652" style="font-size:0;line-height:0;background-color:#062652">&nbsp;</td>
      <td colspan="2" align="center" valign="middle" bgcolor="#062652" class="lcf-offer" style="padding:20px 0;background-color:#062652;color:#fff;border-left:1px solid #f4cc80">
        <div class="lcf-offerline" style="font:800 16px/1.04 BoldCA,Arial,sans-serif;text-transform:uppercase;letter-spacing:-.025em">Extra <span class="lcf-percent" style="font-size:1.14em;color:#ffebaa">20%</span> off</div>
        <div class="lcf-only" style="font:700 10px/1.2 ${sans};margin-top:6px">Macroalgae &amp; WYSIWYG only</div>
      </td>
      <td bgcolor="#ffe198" class="lcf-tear" style="font-size:0;line-height:0;background-color:#ffe198;border-right:2px dashed #965618">&nbsp;</td>
      <td align="center" valign="middle" bgcolor="#ffe198" class="lcf-stub" style="padding:20px 0;background-color:#ffe198;color:#051c35;border-right:1px solid #a8661c">
        <div class="lcf-label" style="font:850 11px/1.1 ${sans};letter-spacing:.14em;text-transform:uppercase"><span aria-hidden="true">✦&nbsp;</span> Use code <span aria-hidden="true">&nbsp;✦</span></div>
        <strong class="lcf-code" style="display:block;margin-top:5px;font:800 14px/1.1 Tall,Arial,sans-serif;letter-spacing:-.015em;user-select:all">DECKMYTANK</strong>
      </td>
      <td bgcolor="#ffe198" style="font-size:0;line-height:0;background-color:#ffe198">&nbsp;</td>
    </tr>
    ${ticketEdge("bottom")}
  </table>`;
}

function reward(base: string, value: 50 | 100) {
  const src = base + "/api/marketing/reefmas-assets/reward-" + value + "-v1.jpg";
  return `<td width="48%" align="center" valign="top">
    <a href="${REEFMAS_SALE}" style="display:block;color:#003f32;text-decoration:none" class="lcf-title">
      <img width="293" src="${e(src)}" alt="$${value} Reefmas gift card" style="width:100%;height:auto;display:block;border:0;border-radius:12px;outline:1px solid #d7b26d;box-shadow:0 4px 10px #44261525;font:700 16px/1.35 ${sans}">
      <span class="lcf-tier lcf-title" style="display:block;color:#003f32;margin-top:15px;font:600 16px/1.2 ${sans};letter-spacing:-.025em">Spend <strong style="font-weight:900">${value === 50 ? "$500+" : "$1,000+"}</strong></span>
    </a>
  </td>`;
}

function collection(url: string, label: string) {
  return `<td width="49%" align="center"><a href="${e(url)}" class="lcf-choice lcf-ink" style="display:block;color:#082b50;text-decoration:none;font:700 12px/1.2 ${sans};padding:14px 0">${label} &nbsp;→</a></td>`;
}

export function lastCallClosing({ assetBaseUrl, organizationName, address, unsubscribe }: FooterOptions & { assetBaseUrl: string }) {
  const nav = (url: string, label: string) => `<a class="lcf-nav" href="${e(url)}" style="display:inline-block;padding:8px 4px;font-weight:650;text-underline-offset:3px;color:#fff9e8;text-decoration:underline">${label}</a>`;
  const star = '<span aria-hidden="true" class="lcf-star" style="color:#ffda84">&nbsp; ✦ &nbsp;</span>';
  return `<tr><td align="center" class="lcf-ice" bgcolor="#e1f1fe" style="background-color:#e1f1fe;border-top:1px solid #bdd9ec;border-bottom:1px solid #bdd9ec;padding:36px 4% 18px">
    ${ticket()}
    <div class="lcf-fine lcf-terms" style="margin-top:21px;color:#1d4260;text-wrap:balance;font:550 13px/1.4 ${sans}">${terms}</div>
    <table ${table} style="margin-top:6px;table-layout:fixed"><tr>
      ${collection(macro, "Shop macroalgae")}
      <td width="2%" valign="middle" align="center"><div style="background-color:#8eafc7;width:1px;height:19px;font-size:0;line-height:0">&nbsp;</div></td>
      ${collection(wysiwyg, "Shop WYSIWYG")}
    </tr></table>
  </td></tr>
  <tr><td align="center" class="lcf-gifts" bgcolor="#fffcf6" style="padding:39px 5% 45px;background-color:#fffcf6">
    <div class="lcf-deadline" style="font:880 18px/1.1 ${sans};letter-spacing:.12em;text-transform:uppercase;color:#ad0618"><span class="lcf-gold" style="color:#bd8025">✦</span> &nbsp; Ends Dec 25 &nbsp; <span class="lcf-gold" style="color:#bd8025">✦</span></div>
    <h2 class="lcf-heading lcf-title" style="font:800 27px/1.08 ${serif};letter-spacing:-.04em;color:#003f32;margin:10px 0 28px">Reefmas rewards</h2>
    <table ${table} style="table-layout:fixed"><tr>
      ${reward(assetBaseUrl, 50)}<td width="4%"></td>${reward(assetBaseUrl, 100)}
    </tr></table>
    <div class="lcf-fine lcf-note" style="text-wrap:balance;font:550 13px/1.4 ${sans};margin-top:16px;color:#365149">${giftTerms}</div>
    <a class="lcf-cta" href="${REEFMAS_SALE}" style="display:inline-block;margin-top:27px;padding:14px 19px;color:#fff;background-color:#b60a1e;border-radius:60px;border-bottom:3px solid #7a0413;text-decoration:none;font:750 16px/1.12 ${sans}">Shop all Reefmas deals &nbsp;→</a>
  </td></tr>
  <tr><td align="center" bgcolor="#00352f" class="lcf-footer" style="color:#daeee7;background-color:#00352f;border-top:3px solid #d6a654;text-align:center;font:500 14px/1.45 ${sans};padding:28px 20px 21px">
    <div class="lcf-name lcf-nav" style="font:750 18px/1.2 ${serif};letter-spacing:-.025em;color:#fff9e8">${star}${e(organizationName)}${star}</div>
    ${address ? `<div class="lcf-address" style="margin-top:8px">${e(address)}</div>` : ""}
    <div style="margin-top:7px">${nav(shop, "Visit our store")}${star}${nav(unsubscribe, "Unsubscribe")}</div>
  </td></tr>`;
}

export function lastCallClosingText({ unsubscribe, organizationName, address }: FooterOptions) {
  return [
    "Extra 20% off macroalgae and WYSIWYG only with code DECKMYTANK.",
    terms,
    "Shop macroalgae " + macro,
    "Shop WYSIWYG " + wysiwyg,
    "Reefmas rewards end Dec 25. Spend $500+ for a $50 gift card or $1,000+ for a $100 gift card.",
    giftTerms,
    "Shop all Reefmas deals " + REEFMAS_SALE,
    organizationName,
    address,
    "Visit our store " + shop,
    "Unsubscribe " + unsubscribe,
  ].filter(Boolean).join("\n\n");
}
