import { NextResponse } from "next/server";
import { accessConfig, browserKey, exchangeLink, issueLink, sessionSeconds } from "@/lib/wholesale/access";
import { prisma } from "@/lib/wholesale/db";
import { handle, json, limitedBody, privateHeaders, RequestError } from "@/lib/wholesale/http";
import { notificationSettings } from "@/lib/wholesale/notification";

// A single fixed staff mailbox, never a caller-supplied recipient. Throttle
// globally, independently of customer intake and without invalidating old links.
async function requestLink(id: unknown) {
  const settings = notificationSettings();
  const config = accessConfig();
  const unavailable = new RequestError("Could not send a link. Try again later.", 503);
  if (!settings || !config) throw unavailable;
  for (const [windowMs, max] of [[60_000, 1], [3600_000, 6]]) {
    const bucket = Math.floor(Date.now() / windowMs);
    const key = "staff-mail:" + windowMs + ":" + bucket;
    const row = await prisma.wholesaleLimit.upsert({
      where: {key}, create: {key, attempts: 1, expiresAt: new Date((bucket + 1) * windowMs)},
      update: {attempts: {increment: 1}},
    });
    if (row.attempts > max) throw new RequestError("A link was requested recently. Check the admin inbox or try again later.", 429);
  }
  const url = new URL("/wholesale", config.origin);
  if (typeof id === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(id)) url.searchParams.set("id", id);
  await issueLink(prisma, config, url);
  const sent = await fetch("https://api.resend.com/emails", {
    method: "POST", signal: AbortSignal.timeout(8000), redirect: "error",
    headers: {Authorization: "Bearer " + settings.apiKey, "Content-Type": "application/json"},
    body: JSON.stringify({
      from: settings.from, to: [settings.recipient], subject: "Open Wholesale in Reef Ops",
      text: "Use this private link on a trusted staff computer. Do not forward it.\n\n" +
        url.href + "\n\nIt works once within 15 minutes and remembers this browser for 30 days. " +
        "If you didn’t request it, ignore this email.",
    }),
  });
  if (!sent.ok || !(await sent.json()).id) throw unavailable;
  return json({ok: true});
}

export function POST(request: Request) {
  return handle(request, async () => {
    const config = accessConfig();
    if (!config || request.headers.get("origin") !== config.origin) return json({error: "Use the staff dashboard."}, 403);
    const payload = await limitedBody(request, 1024);
    let body;
    try { body = JSON.parse(payload.toString("utf8")); } catch { throw new RequestError("Invalid request."); }
    if (body?.action === "request") return requestLink(body.id);

    const key = browserKey(request.headers, config);
    let value = "";
    if (body?.action === "exchange" && typeof body.token === "string") {
      const session = await exchangeLink(prisma, config, body.token);
      if (!session) return json({error: "This link expired or was already used. Request a new link below."}, 401);
      value = session;
    } else if (body?.action === "forget") {
      if (key) await prisma.wholesaleLimit.deleteMany({where: {key}});
    } else {
      throw new RequestError("Invalid request.");
    }
    const response = NextResponse.json({ok: true}, {headers: privateHeaders});
    response.cookies.set(config.cookie, value, {
      httpOnly: true, secure: config.secure, sameSite: "lax", path: "/", maxAge: value ? sessionSeconds : 0,
    });
    return response;
  }, "access");
}
