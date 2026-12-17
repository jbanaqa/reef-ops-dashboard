import { NextRequest, NextResponse } from "next/server";
import { isDashboardRequestAuthorized } from "@/lib/dashboard-request-auth";
import { RESTOCK_UNSUBSCRIBE_PATH } from "@/lib/restock-message";
import { accessConfig } from "@/lib/wholesale/access";
import { embedOrigin, signupOrigin, signupPath } from "@/lib/wholesale/signup";

export function proxy(request: NextRequest) {
  const publicOrigin = process.env.MARKETING_UNSUBSCRIBE_ORIGIN;
  const requestHost = request.headers.get("host")?.split(":", 1)[0]?.toLowerCase();
  const path = request.nextUrl.pathname;
  if (publicOrigin && requestHost === new URL(publicOrigin).hostname.toLowerCase()) {
    if (embedOrigin() && (signupPath(path) || path === "/api/wholesale/apply")) {
      const res = NextResponse.next();
      res.headers.set("Content-Security-Policy", "frame-ancestors 'self' https://coralsanonymous.com https://www.coralsanonymous.com");
      res.headers.set("Referrer-Policy", "no-referrer");
      return res;
    }
    if (path !== "/api/marketing/unsubscribe" && path !== RESTOCK_UNSUBSCRIBE_PATH)
      return new NextResponse("Not found", { status: 404 });
    return NextResponse.next();
  }
  const customerOrigin = signupOrigin();
  if (customerOrigin && requestHost === new URL(customerOrigin).hostname) {
    if (path === "/") return NextResponse.redirect(new URL("/wholesale/apply", customerOrigin));
    if (!signupPath(path) && path !== "/api/wholesale/apply") {
      return new NextResponse("Not found", {status:404});
    }
    return NextResponse.next();
  }
  if (path.startsWith("/api/")) return NextResponse.next();
  if (signupPath(path)) return NextResponse.next();
  // The Wholesale page handles its own passwordless entry. Its API routes
  // always check staff access, even when the rest of the dashboard is open.
  const privateWholesale = path === "/wholesale" || path.startsWith("/wholesale/");
  const recovery = path === "/cart-recovery" || path.startsWith("/cart-recovery/");
  if (isDashboardRequestAuthorized(request, {allowDisabled: !recovery && (!privateWholesale || !!accessConfig())})) {
    const response = NextResponse.next();
    if (recovery) {
      response.headers.set("Content-Security-Policy", "frame-ancestors 'none'");
      response.headers.set("Cache-Control", "private, no-store");
    }
    return response;
  }

  if (!process.env.DASHBOARD_USERNAME || !process.env.DASHBOARD_PASSWORD) {
    return new NextResponse("Dashboard login is not configured.", { status: 503 });
  }

  return new NextResponse("Login required.", {
    status: 401,
    headers: {
      "WWW-Authenticate": 'Basic realm="Reef Ops"',
    },
  });
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico).*)",
  ],
};
