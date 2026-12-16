import { createHmac, randomBytes } from "node:crypto";
import type { PrismaClient } from "@/app/generated/prisma/client";
import { isDashboardRequestAuthorized } from "@/lib/dashboard-request-auth";

type HeadersLike = Pick<Headers, "get">;
export const sessionSeconds = 30 * 24 * 3600;

// A separate signing key shared by the web and alert workers. Changing the
// mailbox, dashboard URL or secret revokes existing links and browser sessions.
export function accessConfig() {
  const secret = process.env.WHOLESALE_ACCESS_SECRET?.trim();
  const recipient = process.env.WHOLESALE_ADMIN_EMAIL?.trim();
  const base = process.env.REEF_OPS_PUBLIC_URL || process.env.APP_BASE_URL;
  if (!secret || secret.length < 32 || !base || !recipient) return null;
  let url: URL;
  try { url = new URL(base); } catch { return null; }
  const secure = url.protocol === "https:";
  if (!secure && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) return null;
  const digest = (purpose: string, value: string) => createHmac("sha256", secret)
    .update(JSON.stringify(["wholesale:v1", url.origin, recipient, purpose, value])).digest("base64url");
  return { origin: url.origin, secure, digest, cookie: secure ? "__Host-reef_wholesale" : "reef_wholesale" };
}

type Config = NonNullable<ReturnType<typeof accessConfig>>;
const valid = (value: string) => /^[a-zA-Z0-9_-]{43}$/.test(value);
const sessionKey = (config: Config, value: string) => "staff-session:" + config.digest("session", value);
const linkKey = (config: Config, value: string) => "staff-link:" + config.digest("link", value);

// Use the existing expiring counters, with disjoint prefixes. Cron only cleans
// up old rows; access always checks expiry itself. Never store the raw tokens.
export async function issueLink(db: PrismaClient, config: Config, url: URL, alert?: {id: string; submittedAt: Date}) {
  // The same Resend idempotency key must always have the same email body.
  const token = alert ? config.digest("alert", alert.id + ":" + alert.submittedAt.toISOString())
    : randomBytes(32).toString("base64url");
  const expiresAt = new Date(alert ? +alert.submittedAt + 86400_000 : Date.now() + 900_000);
  await db.wholesaleLimit.createMany({
    data: [{key: linkKey(config, token), attempts: 0, expiresAt}], skipDuplicates: true,
  });
  // Fragments stay out of HTTP request logs and aren't redeemed by GET.
  url.hash = "access=" + token;
}

export async function exchangeLink(db: PrismaClient, config: Config, token: string) {
  if (!valid(token)) return null;
  const value = randomBytes(32).toString("base64url");
  return db.$transaction(async tx => {
    const claimed = await tx.wholesaleLimit.updateMany({
      where: {key: linkKey(config, token), attempts: 0, expiresAt: {gt: new Date()}},
      data: {attempts: 1},
    });
    if (!claimed.count) return null;
    await tx.wholesaleLimit.create({data: {
      key: sessionKey(config, value), attempts: 1, expiresAt: new Date(Date.now() + sessionSeconds * 1000),
    }});
    return value;
  });
}

export function browserKey(headers: HeadersLike, config: Config) {
  const prefix = config.cookie + "=";
  const value = headers.get("cookie")?.split(";").map(part => part.trim())
    .find(part => part.startsWith(prefix))?.slice(prefix.length);
  return value && valid(value) ? sessionKey(config, value) : null;
}

export async function wholesaleAccess(headers: HeadersLike) {
  const config = accessConfig();
  const key = config && browserKey(headers, config);
  if (key) {
    const { prisma } = await import("./db");
    const row = await prisma.wholesaleLimit.findUnique({where: {key}, select: {expiresAt: true}});
    if (row && row.expiresAt > new Date()) return "session";
  }
  // Preserve explicitly authenticated API clients without a browser challenge.
  return isDashboardRequestAuthorized({headers}, {allowDisabled: false}) ? "basic" : null;
}
