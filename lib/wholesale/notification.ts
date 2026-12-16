import type { PrismaClient } from "@/app/generated/prisma/client";
import { accessConfig, issueLink } from "./access";
import { signupOrigin } from "./signup";

export function intakeEnabled() {
  return process.env.WHOLESALE_APPLICATIONS_ENABLED === "true" && !!notificationSettings() && signupOrigin() !== null &&
    !!process.env.DASHBOARD_USERNAME && !!process.env.DASHBOARD_PASSWORD;
}

export function notificationSettings() {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.RESEND_FROM_EMAIL?.trim();
  const recipient = process.env.WHOLESALE_ADMIN_EMAIL?.trim();
  const base = process.env.REEF_OPS_PUBLIC_URL || process.env.APP_BASE_URL;
  if (!apiKey || !from || !base || !recipient || !/^[^<>,;\s@]+@[^<>,;\s@]+\.[^<>,;\s@]+$/.test(recipient)) return null;
  try {
    const url = new URL(base);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) return null;
    return { apiKey, from, recipient, origin: url.origin };
  } catch { return null; }
}

// A pending application is its own outbox record. Claim it before contacting
// Resend, then retry on the normal scheduler if the web process is interrupted.
export async function notifyApplication(db: PrismaClient, id: string, send = fetch, now = new Date()) {
  const settings = notificationSettings();
  if (!settings) return;
  const lease = new Date(+now + 120_000);
  const claim = await db.wholesaleApplication.updateMany({
    where: {id, legacyNumber: null, notification: "pending", notifyAfter: {lte: now}},
    data: {notifyAfter: lease, notifyAttempts: {increment: 1}},
  });
  if (!claim.count) return;
  const { number, notifyAttempts, submittedAt, email, companyName } = await db.wholesaleApplication.findUniqueOrThrow({
    where: {id}, select: {number: true, notifyAttempts: true, submittedAt: true, email: true, companyName: true},
  });
  // A controlled launch test uses a reserved, undeliverable example address.
  // Never put an applicant's name, address or uploaded document into the email.
  const test = email === "workflow-check@example.invalid" && companyName === "[TEST] Reef Ops workflow check";
  let delivered = false;
  // Stop automatic retries before the provider's 24-hour idempotency window expires.
  const expired = notifyAttempts > 1 && +now - +submittedAt >= 23 * 3600_000;
  if (!expired) {
    const review = new URL("/wholesale", settings.origin);
    review.searchParams.set("id", id);
    try {
      const config = accessConfig();
      if (config) await issueLink(db, config, review, {id, submittedAt});
      const response = await send("https://api.resend.com/emails", {
        method: "POST", signal: AbortSignal.timeout(8000), redirect: "error",
        headers: { Authorization: "Bearer " + settings.apiKey, "Content-Type": "application/json",
          "Idempotency-Key": "wholesale-application-" + id },
        body: JSON.stringify({
          from: settings.from, to: [settings.recipient],
          subject: test ? "[TEST] Reef Ops wholesale signup — no action needed" :
            "Wholesale application W-" + number + " is ready for review",
          text: (test ? "This is a test of the new wholesale application workflow. No action is needed." :
            "A new wholesale application and reseller permit are ready for staff review in Reef Ops.") + "\n\n" + review.href +
            (config ? "\n\nPrivate staff link. Do not forward. Opens once within 24 hours and remembers this browser for 30 days." : ""),
        }),
      });
      delivered = response.ok && !!(await response.json()).id;
    } catch { /* Leave the saved application available even when email fails. */ }
  }
  const final = expired || notifyAttempts >= 7;
  const notification = delivered ? "sent" : final ? "failed" : "pending";
  await db.wholesaleApplication.updateMany({
    where: {id, notification: "pending", notifyAfter: lease},
    data: {notification, notifyAfter: new Date(+now + 300_000 * 2 ** Math.min(notifyAttempts - 1, 6))},
  });
  if (notification === "failed") console.error("[wholesale] Staff alert failed. Check the wholesale inbox.");
}

export async function retryNotifications(db: PrismaClient) {
  const now = new Date();
  await db.wholesaleLimit.deleteMany({where: {expiresAt: {lt: now}}});
  if (!notificationSettings()) return;
  const rows = await db.wholesaleApplication.findMany({
    where: {notification: "pending", legacyNumber: null, notifyAfter: {lte: now}},
    orderBy: {notifyAfter: "asc"}, select: {id:true}, take: 3,
  });
  await Promise.all(rows.map(({id}) => notifyApplication(db, id)));
}
