import { isDashboardRequestAuthorized } from "@/lib/dashboard-request-auth";
import { embedOrigin, signupOrigin } from "./signup";

export const privateHeaders = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
};

export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: privateHeaders });
}

export class RequestError extends Error {
  constructor(message: string, readonly status = 400, readonly field?: string) {
    super(message);
  }
}

function allowedOrigin(request: Request, publicSignup: boolean) {
  const origin = request.headers.get("origin");
  if (!origin || request.headers.get("sec-fetch-site") === "cross-site") return false;
  if (publicSignup && (origin === signupOrigin() || origin === embedOrigin())) return true;
  const railway = [process.env.RAILWAY_PUBLIC_DOMAIN, process.env.RAILWAY_SERVICE_REEF_OPS_DASHBOARD_URL]
    .filter(Boolean).map(domain => "https://" + domain);
  return [request.url, process.env.REEF_OPS_PUBLIC_URL, process.env.APP_BASE_URL, ...railway]
    .some(url => {
      if (!url) return false;
      try {
        const parsed = new URL(url);
        return /^https?:$/.test(parsed.protocol) && parsed.origin === origin;
      } catch { return false; }
    });
}

export async function handle(request: Request, run: () => Promise<Response>, publicSignup = false) {
  if (!publicSignup && !isDashboardRequestAuthorized(request, { allowDisabled: false })) {
    return json({ error: "Sign in to Reef Ops to view wholesale applications." }, 401);
  }
  if (request.method === "POST" && !allowedOrigin(request, publicSignup)) {
    return json({ error: "Please reload this page and try again." }, 403);
  }
  try {
    return await run();
  } catch (error) {
    if (error instanceof RequestError) return json({ error: error.message, field: error.field }, error.status);
    // Never include submitted fields, file contents or query parameters in logs.
    console.error("[wholesale] Request failed", request.method, error instanceof Error ? error.name : "error");
    return json({ error: "Unable to complete the request. Please try again." }, 503);
  }
}

// Bound the actual stream as well as Content-Length, including chunked requests.
export async function limitedBody(request: Request, max: number) {
  const tooLarge = () => new RequestError("The upload is too large. Please use a file up to 10 MB.", 413);
  if (Number(request.headers.get("content-length")) > max) throw tooLarge();
  const reader = request.body?.getReader();
  if (!reader) throw new RequestError("Missing request body.");
  let size = 0;
  const parts: Uint8Array[] = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel().catch(() => {});
      throw tooLarge();
    }
    parts.push(value);
  }
  return Buffer.concat(parts, size);
}
