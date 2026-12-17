import { RESTOCK_UNSUBSCRIBE_ORIGIN, restockMessage, type RestockMessage } from "./restock-message";

type SendRestockEmailInput = RestockMessage & {
  subscriptionId: string;
  to: string;
};

function getEmailConfig() {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;
  // The public host must be routed by proxy.ts. Never fall back to the staff URL.
  const origin = process.env.MARKETING_UNSUBSCRIBE_ORIGIN?.replace(/\/$/, "");
  if (!apiKey || !from || origin !== RESTOCK_UNSUBSCRIBE_ORIGIN) return null;
  return { apiKey, from };
}

export function isRestockEmailConfigured() {
  return Boolean(getEmailConfig());
}

export async function sendRestockEmail(input: SendRestockEmailInput) {
  const config = getEmailConfig();

  if (!config) {
    return {
      sent: false,
      skippedReason: "restock_email_not_configured",
    };
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": `restock-${input.subscriptionId}`,
    },
    body: JSON.stringify({
      from: config.from,
      to: input.to,
      ...restockMessage(input),
    }),
  });

  if (!response.ok) {
    throw new Error("Failed to send restock email.");
  }

  return {
    sent: true,
    data: await response.json().catch(() => null),
  };
}
