import { canManageScheduling, dashboardHostAllowed, schedulingBridge, schedulingOriginAllowed } from "@/lib/scheduling-access";
import page from "@/lib/scheduling-page.json";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const upstream = "https://reef-scheduling-production.up.railway.app/ops-settings";
const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "X-Robots-Tag": "noindex, nofollow",
  "Cross-Origin-Resource-Policy": "same-origin",
};
function problem(error: string, status: number) {
  return Response.json({ ok: false, error }, {
    status,
    headers: { ...privateHeaders, ...(status === 401 && { "WWW-Authenticate": 'Basic realm="Reef Ops", charset="UTF-8"' }) },
  });
}

function command(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return;
  const { action, revision, policy, checkout } = input as Record<string, unknown>;
  if (action === "load") return { action };
  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) return;
  if (action === "restorePreview") return { action, revision };
  if (action === "save" && typeof checkout === "boolean" && policy &&
      typeof policy === "object" && !Array.isArray(policy)) return { action, revision, policy, checkout };
}

async function settings(request: Request) {
  const key = schedulingBridge();
  if (!key || !dashboardHostAllowed(request)) return problem("Scheduling is not connected.", 404);
  if (!canManageScheduling(request)) return problem("Dashboard login required.", 401);
  if (new URL(request.url).search) return problem("Use the scheduling page without query parameters.", 400);
  if (request.method === "GET" || request.method === "HEAD") {
    return new Response(page.lines.join("\n"), { headers: {
      ...privateHeaders, "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; connect-src 'self'; style-src 'unsafe-inline'; script-src 'sha256-" + page.hash + "'",
    } });
  }
  if (request.method !== "POST" || !schedulingOriginAllowed(request) || request.headers.get("x-reef-shop") !== "1" ||
      !/^application\/json(?:;\s*charset=utf-8)?$/i.test(request.headers.get("content-type") ?? "")) {
    return problem("Open scheduling in the dashboard and try again.", 403);
  }
  if (Number(request.headers.get("content-length")) > 50000) return problem("Settings are too large.", 413);
  let body: string;
  try {
    const input = await request.arrayBuffer();
    if (input.byteLength > 50000) return problem("Settings are too large.", 413);
    const data = command(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(input)));
    if (!data) return problem("Invalid scheduling action.", 400);
    body = JSON.stringify(data);
  } catch { return problem("Invalid scheduling request.", 400); }

  // No browser credentials, cookies, query parameters or forwarded headers.
  // Never retry a save automatically if the response is lost.
  const unavailable = () => problem("Scheduling is temporarily unavailable. Reload to check the saved version.", 502);
  try {
    const result = await fetch(upstream, {
      method: "POST", body,
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json", "X-Reef-Shop": "1" },
      cache: "no-store", redirect: "error", credentials: "omit", signal: AbortSignal.timeout(12000),
    });
    const mime = result.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (mime !== "application/json" || ![200, 400, 409, 413, 429].includes(result.status)) return unavailable();
    const data = await result.json();
    if (result.status === 200 && data?.ok === true && data.store === "corals-anonymous.myshopify.com" &&
        typeof data.checkout === "boolean" && (data.policy || data.candidate)) {
      const { policy, candidate, history, revision, at, used, through, sync, checkout } = data;
      return Response.json({ ok: true, policy, candidate, history, revision, at, used, through, sync, checkout },
        { headers: privateHeaders });
    }
    if (!result.ok && typeof data?.error === "string") return problem(data.error, result.status);
    return unavailable();
  } catch { return unavailable(); }
}

export function GET(request: Request) { return settings(request); }
export function POST(request: Request) { return settings(request); }
