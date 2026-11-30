import crypto from "node:crypto";

function equal(left: string, right: string) {
  const a = Buffer.from(left); const b = Buffer.from(right);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function areDashboardCredentialsValid(username: string, password: string) {
  const expectedUser = process.env.DASHBOARD_USERNAME;
  const expectedPassword = process.env.DASHBOARD_PASSWORD;
  return !!expectedUser && !!expectedPassword && equal(username, expectedUser) && equal(password, expectedPassword);
}

export function isDashboardRequestAuthorized(request: { headers: Pick<Headers, "get"> }, { allowDisabled = true } = {}) {
  if (allowDisabled && process.env.DASHBOARD_AUTH_DISABLED === "true") return true;
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Basic ")) return false;
  try {
    const decoded = Buffer.from(authorization.slice(6), "base64").toString("utf8");
    const separator = decoded.indexOf(":");
    if (separator < 0) return false;
    return areDashboardCredentialsValid(decoded.slice(0, separator), decoded.slice(separator + 1));
  } catch { return false; }
}

export function isDashboardMutationAuthorized(request: Request) {
  if (!isDashboardRequestAuthorized(request)) return false;
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}
