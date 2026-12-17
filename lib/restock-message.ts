// Also inlined into the standalone reef-variant-notifications Railway function.
export const RESTOCK_UNSUBSCRIBE_ORIGIN = "https://unsubscribe.coralsanonymous.com";
export const RESTOCK_UNSUBSCRIBE_PATH = "/api/restock-waitlist/unsubscribe";

export type RestockMessage = {
  productTitle: string;
  productUrl: string | null;
  unsubscribeToken: string;
};

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function restockMessage(input: RestockMessage) {
  const title = input.productTitle.replace(/[\r\n]+/g, " ");
  const unsubscribe = RESTOCK_UNSUBSCRIBE_ORIGIN + RESTOCK_UNSUBSCRIBE_PATH
    + "?token=" + encodeURIComponent(input.unsubscribeToken);
  const product = input.productUrl;
  const note = "Availability can change. This one-time alert is now complete.";
  return {
    subject: `${title} is available again`,
    text: [
      `Good news! ${title} is back in stock.`,
      product ? `View product: ${product}` : "",
      note,
      `Unsubscribe from this alert: ${unsubscribe}`,
    ].filter(Boolean).join("\n\n"),
    html: `
      <div style="max-width:520px;margin:0 auto;padding:24px 16px;font:16px/1.55 Arial,sans-serif;color:#173e57">
        <p style="margin:0 0 12px;font-weight:bold;color:#126b76">Corals Anonymous</p>
        <p style="margin:0 0 18px">Good news! <strong>${escapeHtml(title)}</strong> is back in stock.</p>
        ${product ? `<a href="${escapeHtml(product)}" style="display:inline-block;background:#174f64;color:#ffffff;font-weight:bold;padding:12px 22px;border-radius:8px;text-decoration:none">View product</a>` : ""}
        <p style="margin:22px 0 6px;font-size:14px;color:#52646d">${note}</p>
        <a href="${escapeHtml(unsubscribe)}" style="font-size:14px;color:#405d70;text-decoration:underline">Unsubscribe from this alert</a>
      </div>`,
  };
}
