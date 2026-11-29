import assert from "node:assert/strict";
import test from "node:test";
import { scanBrokenLinks } from "../lib/broken-links/crawl";

const STORE = "https://coralsanonymous.com";
const storeUrl = (path: string) => new URL(path, STORE).href;
const html = (inner: string, head = "") => new Response(`<!doctype html><html><head>${head}</head><body>${inner}</body></html>`, {
  headers: { "content-type": "text/html; charset=utf-8" },
});
const sitemap = (paths: string[], index = false) => {
  const root = index ? "sitemapindex" : "urlset";
  const entry = index ? "sitemap" : "url";
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><${root} xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map((path) => `<${entry}><loc>${storeUrl(path)}</loc></${entry}>`).join("")}</${root}>`, {
    headers: { "content-type": "application/xml; charset=utf-8" },
  });
};
const redirect = (location: string) => new Response(null, { status: 301, headers: { location } });
const status = (code: number) => new Response(null, { status: code });

function fakeStore(routes: Record<string, () => Response>) {
  const visited: Array<{ url: URL; method: string; redirect: RequestRedirect | undefined; cookie: string | null; authorization: string | null; hasBody: boolean }> = [];
  const unexpected: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : undefined;
    const url = new URL(request?.url ?? String(input));
    const headers = new Headers(init?.headers ?? request?.headers);
    visited.push({ url, method: init?.method ?? request?.method ?? "GET", redirect: init?.redirect ?? request?.redirect, cookie: headers.get("cookie"), authorization: headers.get("authorization"), hasBody: (init?.body ?? request?.body) != null });
    const requested = url.pathname + url.search;
    const handler = Object.prototype.hasOwnProperty.call(routes, requested) ? routes[requested] : undefined;
    if (!handler || (url.origin !== STORE && url.origin !== "https://www.coralsanonymous.com")) {
      unexpected.push(url.href);
      return status(500);
    }
    return handler();
  };
  return { fetch, visited, unexpected };
}

test("reports confirmed missing URLs once with all distinct internal pages that link to them", async () => {
  const shop = fakeStore({
    "/": () => html(`<nav><a href="/collections/reef">Reef</a></nav>
      <a href="/products/old-fish?utm_source=home&amp;utm_campaign=fall#details">Old fish</a>
      <a href="/products/old-fish#reviews">Old fish reviews</a>
      <!-- <a href="/products/not-a-link">commented out</a> -->
      <script>const sample = '<a href="/products/not-a-link">not markup</a>';</script>`),
    "/sitemap.xml": () => sitemap(["/sitemap_pages_1.xml"], true),
    "/sitemap_pages_1.xml": () => sitemap(["/pages/care-guide"]),
    "/collections/reef": () => html(`<a href="../../products/old-fish">Old fish</a><a href="/products/gone-fish">Gone fish</a>`),
    "/pages/care-guide": () => html(`<a href="/products/old-fish">Old fish</a>`),
    "/products/old-fish": () => status(404),
    "/products/gone-fish": () => status(410),
  });
  const report = await scanBrokenLinks({ fetch: shop.fetch });
  assert.deepEqual(shop.unexpected, []);
  const missing = report.issues.find((issue) => issue.url === storeUrl("/products/old-fish"));
  assert.ok(missing);
  assert.equal(missing.status, 404);
  assert.equal(missing.sourceCount, 3);
  assert.deepEqual([...missing.sources].sort(), [storeUrl("/"), storeUrl("/collections/reef"), storeUrl("/pages/care-guide")].sort());
  const gone = report.issues.find((issue) => issue.url === storeUrl("/products/gone-fish"));
  assert.equal(gone?.status, 410);
  assert.deepEqual(gone?.sources, [storeUrl("/collections/reef")]);
  assert.equal(report.issues.length, 2);
  assert.equal(report.unverified, 0);
  assert.equal(report.incomplete, false);
  assert.ok(report.pagesScanned >= 3);
  assert.ok(report.linksChecked >= 2);
  assert.ok(shop.visited.filter(({ url }) => url.pathname === "/products/old-fish").length === 1);
});

test("keeps working redirects out of issues and reports the linked URL when its redirect ends missing", async () => {
  const shop = fakeStore({
    "/": () => html(`<a href="/old-sale">Sale</a><a href="/old-care">Care guide</a>`),
    "/sitemap.xml": () => sitemap([]),
    "/old-sale": () => redirect("/collections/sale"),
    "/collections/sale": () => html("Seasonal sale"),
    "/old-care": () => redirect("/pages/missing-care"),
    "/pages/missing-care": () => status(410),
  });
  const report = await scanBrokenLinks({ fetch: shop.fetch });
  assert.deepEqual(shop.unexpected, []);
  assert.deepEqual(report.issues, [{ url: storeUrl("/old-care"), status: 410, sourceCount: 1, sources: [storeUrl("/")] }]);
  assert.equal(report.unverified, 0);
  assert.ok(shop.visited.some(({ url }) => url.pathname === "/collections/sale"));
  assert.ok(shop.visited.some(({ url }) => url.pathname === "/pages/missing-care"));
});

test("never fetches offsite, private or action links, including through redirects", async () => {
  const shop = fakeStore({
    "/": () => html(`<a href="https://other.example/products/fish">External shop</a>
      <a href="//coralsanonymous.com.other.example/products/fish">Other shop</a>
      <a href="//127.0.0.1/pages/debug">Not storefront</a>
      <a href="https://www.coralsanonymous.com/products/safe-fish">Alias storefront link</a>
      <a href="/cart/add?id=123&amp;quantity=1">Add to cart</a><a href="/cart">Cart</a>
      <a href="/checkout">Checkout</a><a href="/discount/SAVE10">Discount</a>
      <a href="/account">Account</a><a href="/admin">Admin</a>
      <a href="/apps">App</a><a href="/services">Service</a>
      <a href="/products%2F../cart/add">Encoded action-looking path</a>
      <a href="javascript:void(0)">JS</a><a href="mailto:info@example.com">Email</a>
      <a href="tel:5550100">Call</a><a href="#content">Jump</a>
      <a href="/external-move">Moved offsite</a><a href="/unsafe-move">Moved to cart</a>`),
    "/sitemap.xml": () => sitemap([]),
    "/products/safe-fish": () => html("Valid page"),
    "/external-move": () => redirect("https://other.example/closed"),
    "/unsafe-move": () => redirect("/cart/add?id=123"),
  });
  const report = await scanBrokenLinks({ fetch: shop.fetch });
  assert.deepEqual(shop.unexpected, []);
  assert.deepEqual(report.issues, []);
  assert.ok(report.unverified >= 2, "blocked redirect destinations are not treated as confirmed working");
  assert.ok(shop.visited.some(({ url }) => url.pathname === "/products/safe-fish"));
  for (const { method, redirect, cookie, authorization, hasBody, url } of shop.visited) {
    assert.equal(method, "GET");
    assert.equal(redirect, "manual");
    assert.equal(cookie, null);
    assert.equal(authorization, null);
    assert.equal(hasBody, false);
    assert.ok(url.origin === STORE || url.origin === "https://www.coralsanonymous.com");
  }
});

test("redirect loops, timeouts and server or rate-limit errors are unverified, not broken", async () => {
  const shop = fakeStore({
    "/": () => html(`<a href="/loop-one">Loop</a><a href="/pages/limited">Limited</a>
      <a href="/pages/unavailable">Unavailable</a><a href="/pages/timed-out">Timed out</a>`),
    "/sitemap.xml": () => sitemap([]),
    "/loop-one": () => redirect("/loop-two"),
    "/loop-two": () => redirect("/loop-one"),
    "/pages/limited": () => status(429),
    "/pages/unavailable": () => status(503),
    "/pages/timed-out": () => { throw new DOMException("mock request timed out", "TimeoutError"); },
  });
  const report = await scanBrokenLinks({ fetch: shop.fetch });
  assert.deepEqual(shop.unexpected, []);
  assert.deepEqual(report.issues, []);
  assert.ok(report.unverified >= 4);
  assert.ok(shop.visited.filter(({ url }) => url.pathname.startsWith("/loop-")).length < 8);
});

test("limits page and target work and marks the report incomplete when the scan cannot cover all work", async () => {
  const targets = Array.from({ length: 8 }, (_, index) => `/products/sample-${index + 1}`);
  const shop = fakeStore({
    "/": () => html(`<nav>${targets.map((path) => `<a href="${path}">${path}</a>`).join("")}</nav>`),
    "/sitemap.xml": () => sitemap(targets),
    ...Object.fromEntries(targets.map((path) => [path, () => status(404)])),
  });
  const report = await scanBrokenLinks({ fetch: shop.fetch, maxPages: 1, maxTargets: 2 });
  assert.deepEqual(shop.unexpected, []);
  assert.equal(report.incomplete, true);
  assert.ok(report.pagesScanned <= 1);
  assert.ok(report.linksChecked <= 2);
  assert.ok(report.issues.length > 0 && report.issues.length <= 2);
  assert.ok(shop.visited.filter(({ url }) => targets.includes(url.pathname)).length <= 2);
});

test("preserves the full distinct source count while limiting the URLs shown in the report", async () => {
  const sourcePaths = Array.from({ length: 14 }, (_, index) => `/pages/guide-${index + 1}`);
  const shop = fakeStore({
    "/": () => html(`<a href="/products/missing">Missing product</a>`),
    "/sitemap.xml": () => sitemap(sourcePaths),
    ...Object.fromEntries(sourcePaths.map((path) => [path, () => html(`<a href="/products/missing">Missing product</a> <a href="/products/missing#review">Repeat</a>`)])),
    "/products/missing": () => status(404),
  });
  const report = await scanBrokenLinks({ fetch: shop.fetch });
  assert.deepEqual(shop.unexpected, []);
  assert.equal(report.incomplete, false);
  assert.equal(report.issues.length, 1);
  assert.equal(report.issues[0].sourceCount, sourcePaths.length + 1);
  assert.equal(report.issues[0].sources.length, 12);
  assert.equal(new Set(report.issues[0].sources).size, 12);
});

test("does not treat sitemap image metadata or links relative to an offsite HTML base as storefront pages", async () => {
  const shop = fakeStore({
    "/": () => html(`<a href="/pages/guide">Guide</a>`),
    "/sitemap.xml": () => new Response(`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"><url><loc>${storeUrl("/pages/guide")}</loc><image:image><image:loc>${storeUrl("/products/not-a-real-page")}</image:loc></image:image></url></urlset>`, { headers: { "content-type": "application/xml" } }),
    "/pages/guide": () => html(`<a href="/products/not-a-store-link">Offsite link</a><a href="${storeUrl("/pages/honest-missing")}">Absolute store link</a>`, `<base href="https://outside.example/">`),
    "/pages/honest-missing": () => status(404),
  });
  const report = await scanBrokenLinks({ fetch: shop.fetch });
  assert.deepEqual(shop.unexpected, []);
  assert.deepEqual(report.issues, [{ url: storeUrl("/pages/honest-missing"), status: 404, sourceCount: 1, sources: [storeUrl("/pages/guide")] }]);
});

test("an unavailable homepage cannot be mistaken for a complete scan with no broken links", async () => {
  const shop = fakeStore({ "/": () => status(503), "/sitemap.xml": () => sitemap([]) });
  const report = await scanBrokenLinks({ fetch: shop.fetch });
  assert.deepEqual(shop.unexpected, []);
  assert.equal(report.incomplete, true);
  assert.equal(report.pagesScanned, 0);
  assert.equal(report.linksChecked, 0);
  assert.deepEqual(report.issues, []);
});

test("the storefront request limit counts sitemap calls and redirect hops", async () => {
  const shop = fakeStore({
    "/": () => html('<a href="/old-sale">Sale</a>'),
    "/sitemap.xml": () => sitemap([]),
    "/old-sale": () => redirect("/collections/sale"),
  });
  const report = await scanBrokenLinks({ fetch: shop.fetch, maxRequests: 3 });
  assert.deepEqual(shop.unexpected, []);
  assert.equal(shop.visited.length, 3);
  assert.equal(report.linksChecked, 0);
  assert.equal(report.unverified, 1);
  assert.equal(report.incomplete, true);
});

test("an exhausted scan deadline prevents even its first outbound request", async () => {
  const shop = fakeStore({});
  const report = await scanBrokenLinks({ fetch: shop.fetch, budgetMs: 0 });
  assert.deepEqual(shop.visited, []);
  assert.equal(report.incomplete, true);
  assert.equal(report.linksChecked, 0);
});
