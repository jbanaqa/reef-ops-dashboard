import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const POST_PURCHASE_DASHBOARD_COOKIE = "reef_ops_post_purchase_session";
export const DASHBOARD_SESSION_MAX_AGE_SECONDS = 8 * 60 * 60;

const PURPOSE = "reef-ops:post-purchase:dashboard-session:v1";
const VERSION = "v1";
const MAX_TOKEN_LENGTH = 1024;
const CLOCK_SKEW_SECONDS = 60;

export type DashboardSessionOptions = {
  env?: Record<string, string | undefined>;
  /** Epoch milliseconds, injectable for deterministic tests. */
  now?: number;
};

function signingKey(env: Record<string, string | undefined>) {
  const username = env.DASHBOARD_USERNAME;
  const password = env.DASHBOARD_PASSWORD;
  if (!username || !password) return null;
  // Existing dashboard credentials are the only authority. Including the exact
  // username also invalidates sessions when either credential is rotated.
  return createHmac("sha256", password).update(JSON.stringify([PURPOSE, "signing-key", username])).digest();
}

function timestamp(now: number) {
  const seconds = Math.floor(now / 1000);
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : null;
}

function signature(data: string, key: Buffer) {
  return createHmac("sha256", key).update(`${PURPOSE}\n${data}`).digest("base64url");
}

/** Call only after verifying the supplied dashboard username and password. */
export function createDashboardSession(
  { env = process.env, now = Date.now() }: DashboardSessionOptions = {},
): string | null {
  const key = signingKey(env);
  const issuedAt = timestamp(now);
  if (!key || issuedAt === null) return null;
  const payload = Buffer.from(JSON.stringify({
    aud: PURPOSE,
    iat: issuedAt,
    exp: issuedAt + DASHBOARD_SESSION_MAX_AGE_SECONDS,
    nonce: randomBytes(16).toString("base64url"),
  })).toString("base64url");
  const data = `${VERSION}.${payload}`;
  return `${data}.${signature(data, key)}`;
}

/** This session grants access only wherever the post-purchase page opts in. */
export function verifyDashboardSession(
  token: string | null | undefined,
  { env = process.env, now = Date.now() }: DashboardSessionOptions = {},
): boolean {
  if (typeof token !== "string" || token.length > MAX_TOKEN_LENGTH) return false;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== VERSION ||
      !/^[A-Za-z0-9_-]+$/.test(parts[1]) || !/^[A-Za-z0-9_-]{43}$/.test(parts[2])) return false;
  const key = signingKey(env);
  const current = timestamp(now);
  if (!key || current === null) return false;
  const expected = signature(`${parts[0]}.${parts[1]}`, key);
  if (!timingSafeEqual(Buffer.from(parts[2], "ascii"), Buffer.from(expected, "ascii"))) return false;

  try {
    const decoded = Buffer.from(parts[1], "base64url");
    if (decoded.toString("base64url") !== parts[1]) return false;
    const payload = JSON.parse(decoded.toString("utf8"));
    return payload !== null && typeof payload === "object" && !Array.isArray(payload) &&
      payload.aud === PURPOSE && Number.isSafeInteger(payload.iat) && payload.iat > 0 &&
      Number.isSafeInteger(payload.exp) && payload.exp - payload.iat === DASHBOARD_SESSION_MAX_AGE_SECONDS &&
      payload.iat <= current + CLOCK_SKEW_SECONDS && payload.exp > current &&
      typeof payload.nonce === "string" && /^[A-Za-z0-9_-]{22}$/.test(payload.nonce);
  } catch {
    return false;
  }
}
