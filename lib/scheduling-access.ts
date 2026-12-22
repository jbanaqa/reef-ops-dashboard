import { isDashboardRequestAuthorized } from "./dashboard-request-auth";

type WithHeaders = { headers: Pick<Headers, "get"> };

// A deployment with generic staging/preview credentials must never be able
// to use the production destination, even if the feature flag is copied.
function dashboardOrigin() {
  const value = process.env.REEF_OPS_PUBLIC_URL;
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && url.origin === value && !url.host.includes("staging")) return url;
  } catch { return; }
}

export function schedulingBridge() {
  const env = process.env;
  if (env.REEF_SETTINGS_ENABLED !== "1" || env.REEF_OPS_SCHEDULING_ONLY ||
      env.REEF_OPS_ADMIN_VERIFIER || env.REEF_OPS_SETTINGS_BRIDGE ||
      env.RAILWAY_PROJECT_ID !== "c8b00acf-e963-4178-88c1-5fa4d9420006" ||
      env.RAILWAY_ENVIRONMENT_ID !== "fd424c12-c9a1-4acf-b8ed-749346048f30" ||
      env.RAILWAY_SERVICE_ID !== "a235cbb6-8d6c-42f6-985b-bc775e171465" ||
      !dashboardOrigin()) return;
  const key = env.REEF_OPS_PRODUCTION_BRIDGE;
  if (key && /^[a-f0-9]{64}$/.test(key) && key !== env.DASHBOARD_PASSWORD) return key;
}

export function dashboardHostAllowed(request: WithHeaders) {
  const site = dashboardOrigin();
  return Boolean(site && request.headers.get("host")?.toLowerCase() === site.host);
}

export function canManageScheduling(request: WithHeaders) {
  return isDashboardRequestAuthorized(request, { allowDisabled: false });
}

export function showScheduling(request: WithHeaders) {
  return Boolean(schedulingBridge()) && dashboardHostAllowed(request) && canManageScheduling(request);
}

export function schedulingOriginAllowed(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  const origin = dashboardOrigin();
  return Boolean(origin && (!site || site === "same-origin") &&
    request.headers.get("origin") === origin.origin && dashboardHostAllowed(request));
}
