// Optional dedicated, customer-facing host on this same service.
// Only the signup page, its assets and its submission route belong there.
export function signupOrigin() {
  const raw = process.env.WHOLESALE_SIGNUP_ORIGIN?.trim();
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" ||
        url.search || url.hash || url.port) return null;
    // A typo here must not turn the dashboard or unsubscribe host into the public form.
    for (const reserved of [process.env.REEF_OPS_PUBLIC_URL || process.env.APP_BASE_URL, process.env.MARKETING_UNSUBSCRIBE_ORIGIN]) {
      if (reserved && new URL(reserved).hostname === url.hostname) return null;
    }
    return url.origin;
  } catch { return null; }
}

export function signupPath(path: string) {
  return path === "/wholesale/apply" || path === "/wholesale-assets/logo.png" ||
    path === "/wholesale-assets/banner.png";
}

// Reuse the isolated public web host for a storefront embed. The existing
// subscription handler stays on its own path, with no dashboard access.
export function embedOrigin() {
  return process.env.WHOLESALE_STOREFRONT_EMBED === "true" &&
    process.env.MARKETING_UNSUBSCRIBE_ORIGIN?.replace(/\/$/, "") === "https://unsubscribe.coralsanonymous.com"
    ? "https://unsubscribe.coralsanonymous.com" : undefined;
}
