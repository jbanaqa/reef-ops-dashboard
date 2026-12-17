import { isDashboardRequestAuthorized } from "@/lib/dashboard-request-auth";
import {
  recoveryConfig, RecoveryUnavailable, sendCartRefresh, checkConfirmation, isThemeId,
} from "@/lib/cart-recovery";

function reply(status: number, body: Record<string, unknown>, extra?: Record<string, string>) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store", ...extra } });
}

export async function POST(request: Request) {
  if (!isDashboardRequestAuthorized(request, { allowDisabled: false }))
    return reply(401, { error: "Sign in to Reef Ops to continue." });
  const config = recoveryConfig();
  if (!config) return reply(503, { error: "Cart recovery is disabled." });

  // Railway can expose an internal request URL. Only trust the configured
  // dashboard origin. Require a non-simple browser request, never a form POST.
  const site = request.headers.get("sec-fetch-site");
  if (request.headers.get("origin") !== config.origin || (site && site !== "same-origin") ||
      request.headers.get("x-reef-ops-action") !== config.confirm)
    return reply(403, { error: "Reopen Cart recovery from Reef Ops to verify the current target." });
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
    return reply(415, { error: "Expected a JSON request." });
  const body = await request.json().catch(() => null);
  if (new URL(request.url).search || !body || body.confirm !== config.confirm ||
      Object.keys(body).length !== 3 || !Object.hasOwn(body, "passphrase") || !isThemeId(body.expectedThemeId))
    return reply(400, { error: "Reload this page and confirm the current refresh target." });
  const confirmation = checkConfirmation(body.passphrase);
  if (confirmation.retry) return reply(429, { error: "Too many failed attempts.", remaining: confirmation.retry },
    { "Retry-After": String(confirmation.retry) });
  if (!confirmation.valid) return reply(403, { error: `Check the ${config.credentialLabel.toLowerCase()}.` });

  try {
    const result = await sendCartRefresh(config, body.expectedThemeId);
    if (!result.sent) return reply(429, { error: "A refresh was already requested.", remaining: result.remaining },
      { "Retry-After": String(result.remaining) });
    return reply(200, result);
  } catch (error) {
    if (error instanceof RecoveryUnavailable) return reply(409, { error: error.message });
    return reply(502, { error: "Could not confirm the refresh with Shopify. Check the last request before retrying." });
  }
}
