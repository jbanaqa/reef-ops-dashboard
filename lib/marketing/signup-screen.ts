import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { atomic, shop } from "./store";

type Submission = {
  anonymousId?: unknown; signupTicket?: unknown; turnstileToken?: unknown;
  timezone?: unknown; elapsedMs?: unknown;
};
type Rejection = { status: number; body: { error: string; refreshSignup?: boolean; challengeRequired?: boolean } };
type Challenge = { site: string; secret: string; signing: string; host: string };
const expired: Rejection = { status: 409, body: { error: "Please refresh the signup form and try again.", refreshSignup: true } };
const denied: Rejection = { status: 403, body: { error: "Please complete the signup check and try again.", challengeRequired: true } };
const slower: Rejection = { status: 429, body: { error: "Please wait before requesting another signup email." } };
const offline: Rejection = { status: 503, body: { error: "Signup verification is temporarily unavailable. Please try again shortly.", challengeRequired: true } };

function settings(origin: string): Challenge | "unavailable" | null {
  const site = process.env.TURNSTILE_SITE_KEY, secret = process.env.TURNSTILE_SECRET;
  const signing = process.env.MARKETING_SIGNUP_TICKET_SECRET;
  const hosts = process.env.TURNSTILE_HOSTNAMES?.split(",").map(h => h.trim().toLowerCase());
  // No new deployment or partial configuration may silently remove the check on the live store.
  if (!site && !secret && !signing && !hosts && process.env.NODE_ENV !== "production") return null;
  const url = new URL(origin), host = url.hostname;
  if (!site || !secret || !signing || signing.length < 32 || !hosts?.includes(host) ||
      url.protocol !== "https:" || origin !== process.env.MARKETING_STOREFRONT_ORIGIN ||
      ["localhost", "127.0.0.1", "[::1]"].includes(host)) return "unavailable";
  return { site, secret, signing, host };
}

function signature(key: string, ...values: string[]) {
  return createHmac("sha256", key).update(JSON.stringify(values)).digest("base64url");
}
function visitor(b: Submission) {
  return typeof b.anonymousId === "string" && /^[\w-]{10,100}$/.test(b.anonymousId) ? b.anonymousId : "";
}
export function signupConfig(origin: string, b: Submission) {
  const conf = settings(origin);
  if (!conf) return {};
  const id = visitor(b);
  if (conf === "unavailable" || !id) return null;
  const prefix = Date.now() + "." + randomUUID();
  return { turnstileSiteKey: conf.site, signupTicket: prefix + "." +
    signature(conf.signing, "popup", conf.host, id, prefix) };
}

export async function validSignupChallenge(token: string, secret: string, expectedHost: string) {
  const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(9000),
    body: new URLSearchParams({ secret, response: token }),
  });
  if (!response.ok) throw new Error("Signup verification unavailable");
  const result = await response.json();
  return result?.success === true && result.action === "signup" && result.hostname === expectedHost;
}

// This alias grouping applies only to short-lived counters. Never merge customer identities.
function mailbox(address: string) {
  const [name, domain] = address.split("@");
  return domain === "gmail.com" || domain === "googlemail.com"
    ? name.split("+")[0].replaceAll(".", "") + "@gmail.com" : address;
}
async function allowedRate(conf: Challenge, request: Request, address: string, id: string, rapid: boolean) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const checks: [string,string,number,number][] = [
    ["visitor", id, 900000, rapid ? 2 : 5],
    ["mailbox", mailbox(address), 86400000, 4],
  ];
  if (ip) checks.push(["network", ip, 3600000, 20]);
  const now = Date.now();
  return atomic(async tx => {
    for (const [kind, value, period, max] of checks) {
      const key = "signup:" + kind + ":" + signature(conf.signing, kind, value, String(Math.floor(now / period)));
      const where = { shop: shop(), kind: "RATE", key };
      const row = await tx.marketingResource.findUnique({ where: { shop_kind_key: where }, select: { data: true } });
      const count = Number((row?.data as { count?: number } | undefined)?.count || 0);
      if (count >= max) return false;
      const data = { count: count + 1 };
      await tx.marketingResource.upsert({ where: { shop_kind_key: where }, create: { ...where, name: "Signup rate", data }, update: { data } });
    }
    return true;
  });
}

/** Protect only email signup. Analytics, checkout, orders and wholesale do not call this. */
export async function signupRejection(request: Request, origin: string, b: Submission, address: string): Promise<Rejection | null> {
  const conf = settings(origin);
  if (!conf) return null;
  if (conf === "unavailable") return offline;
  const id = visitor(b);
  const ticket = typeof b.signupTicket === "string" && b.signupTicket.match(/^(\d{13})\.([a-f0-9-]{36})\.([a-zA-Z0-9_-]{43})$/);
  if (!id || !ticket) return expired;
  const age = Date.now() - Number(ticket[1]);
  const expected = signature(conf.signing, "popup", conf.host, id, ticket[1] + "." + ticket[2]);
  if (age < -30000 || age > 86400000 || !timingSafeEqual(Buffer.from(expected), Buffer.from(ticket[3]))) return expired;
  if (typeof b.turnstileToken !== "string" || !b.turnstileToken || b.turnstileToken.length > 2048) return denied;
  // The observed submission cluster used a literally quoted, identical browser string
  // from many networks. Neither timezone nor browser alone disqualifies anybody.
  const agent = request.headers.get("user-agent") || "";
  if (b.timezone === "Europe/Moscow" &&
      agent === '"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36"') return denied;
  try {
    if (!await validSignupChallenge(b.turnstileToken, conf.secret, conf.host)) return denied;
    // Very fast autofill is valid. Only repeated fast submissions tighten the visitor limit.
    const rapid = age < 1000 || (typeof b.elapsedMs === "number" && b.elapsedMs >= 0 && b.elapsedMs < 450);
    if (!await allowedRate(conf, request, address, id, rapid)) return slower;
  } catch {
    return offline;
  }
  return null;
}
