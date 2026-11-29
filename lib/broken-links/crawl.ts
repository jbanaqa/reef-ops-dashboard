import { parse, parseFragment, type DefaultTreeAdapterTypes } from "parse5";
import { BROKEN_LINK_STORE_ORIGIN as STOREFRONT, type BrokenLinkReport } from "./types";

const LIMITS = {
  sources: 100,
  targets: 250,
  requests: 475,
  sitemaps: 8,
  redirects: 5,
  concurrent: 4,
  totalMs: 55_000,
  requestMs: 4_000,
  htmlBytes: 2 * 1024 * 1024,
  xmlBytes: 4 * 1024 * 1024,
  displayedSources: 12,
  pageAnchors: 2_000,
  uniqueAnchors: 20_000,
} as const;

const STOREFRONT_HOSTS = new Set(["coralsanonymous.com", "www.coralsanonymous.com"]);
const SYSTEM_PATHS = new Set([
  "a", "account", "accounts", "admin", "ajax", "api", "apps", "auth", "authentication", "b", "cart", "carts", "cdn", "challenge",
  "checkout", "checkouts", "community", "contact", "customer", "customers", "discount", "discounts", "gift_cards", "localization", "login",
  "logout", "oauth", "order", "orders", "password", "payment", "payments", "polaris", "recommendations", "redirect", "redirects", "s", "search",
  "services", "shop", "tool", "tools", "unsubscribe", "v1", "wallet", "wallets", "webhooks", "wpm",
]);
const SLUG = /^[a-z0-9][a-z0-9_-]{0,179}$/i;
const CHILD_SITEMAP = /^\/sitemap_(products|collections|blogs|pages)_[1-9]\d{0,4}\.xml$/;
const REDIRECT = new Set([301, 302, 303, 307, 308]);

function sameStore(value: string, base: string) {
  if (!value || value.length > 2_048 || /[\\\s\x00-\x1f\x7f]/.test(value)) return null;
  try {
    const url = new URL(value, base);
    if (url.protocol !== "https:" || !STOREFRONT_HOSTS.has(url.hostname) || url.port || url.username || url.password) return null;
    url.hash = "";
    return url;
  } catch { return null; }
}

function allowedPagePath(path: string) {
  if (path === "/") return true;
  if (path.length > 320) return false;
  const parts = path.slice(1).replace(/\/$/, "").split("/");
  if (parts.some((part) => !SLUG.test(part))) return false;
  const section = parts[0].toLowerCase();
  if (SYSTEM_PATHS.has(section)) return false;
  if (section === "products" || section === "pages" || section === "policies") return parts.length === 2;
  if (section === "collections") return parts.length === 1 || parts.length === 2 || (parts.length === 4 && parts[2] === "products");
  if (section === "blogs") return parts.length === 2 || parts.length === 3 || (parts.length === 4 && parts[2] === "tagged");
  // One-segment legacy URLs are often Shopify redirects (e.g. /sale).
  // Require a slug and exclude every storefront action/proxy prefix above.
  return parts.length === 1;
}

function storePage(value: string, base: string) {
  const url = sameStore(value, base);
  if (!url || !allowedPagePath(url.pathname)) return null;
  // Tracking, preview flags, session details and mutating query parameters must
  // never be sent by the monitor or exposed in the report.
  url.search = "";
  return url;
}

function canonicalPage(url: URL) { return STOREFRONT + url.pathname; }

function sitemapUrl(value: string, base: string, allowRoot: boolean) {
  const url = sameStore(value, base);
  if (!url) return null;
  if (allowRoot && url.pathname === "/sitemap.xml" && !url.search) return url;
  if (!CHILD_SITEMAP.test(url.pathname)) return null;
  if (!url.search) return url;
  // Shopify-generated partitioned sitemaps use numeric range selectors.
  const entries = [...url.searchParams];
  if (entries.length !== 2 || !["from", "to"].every((key) =>
    url.searchParams.getAll(key).length === 1 && /^\d{1,20}$/.test(url.searchParams.get(key) ?? ""))) return null;
  return url;
}

function elements(nodes: DefaultTreeAdapterTypes.ChildNode[]) {
  return nodes.filter((node): node is DefaultTreeAdapterTypes.Element => "tagName" in node);
}

function sitemapEntries(xml: string) {
  if (/<!DOCTYPE\b/i.test(xml)) return null;
  // HTML parsing here is deliberately restricted to Shopify's simple sitemap
  // structure. Strict closing-tag checks prevent malformed XML from silently
  // yielding an apparently complete set of pages. Only direct <loc> is read.
  const fragment = parseFragment(xml, { sourceCodeLocationInfo: true });
  const roots = elements(fragment.childNodes);
  if (roots.length !== 1) return null;
  const root = roots[0];
  const index = root.tagName === "sitemapindex";
  if ((!index && root.tagName !== "urlset") || !root.sourceCodeLocation?.endTag) return null;
  const entries: string[] = [];
  for (const entry of elements(root.childNodes)) {
    if (entry.tagName !== (index ? "sitemap" : "url") || !entry.sourceCodeLocation?.endTag) return null;
    const locations = elements(entry.childNodes).filter((element) => element.tagName === "loc");
    if (locations.length !== 1 || !locations[0].sourceCodeLocation?.endTag) return null;
    const children = locations[0].childNodes;
    if (children.length !== 1 || !("value" in children[0])) return null;
    const location = children[0].value.trim();
    if (!location) return null;
    entries.push(location);
  }
  return { index, entries };
}

type PageLinks = { links: Set<string>; navigation: Set<string>; limited: boolean };

function linksInHtml(html: string, page: URL): PageLinks {
  const document = parse(html);
  const nodes = elements(document.childNodes).reverse().map((node) => ({ node, nav: false }));
  const anchors: { href: string; isNav: boolean }[] = [];
  let rawBase: string | undefined;
  let limited = false;
  while (nodes.length) {
    const { node, nav } = nodes.pop()!;
    if (["template", "script", "style", "noscript"].includes(node.tagName)) continue;
    const isNav = nav || ["nav", "header", "footer"].includes(node.tagName);
    if (node.tagName === "base" && rawBase === undefined) {
      rawBase = node.attrs.find((attribute) => attribute.name === "href")?.value;
    }
    if (node.tagName === "a" || node.tagName === "area") {
      const href = node.attrs.find((attribute) => attribute.name === "href")?.value.trim();
      if (href && !href.startsWith("#")) {
        if (anchors.length < LIMITS.pageAnchors) anchors.push({ href, isNav });
        else limited = true;
      }
    }
    for (const child of elements(node.childNodes).reverse()) nodes.push({ node: child, nav: isNav });
  }

  // The first HTML <base href> controls relative links across the document.
  // It can point away from the store, but we never request that location.
  let base = page.href;
  try {
    if (rawBase && rawBase.length <= 2_048) {
      const parsed = new URL(rawBase, base);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") base = parsed.href;
    }
  } catch { /* An invalid base leaves the document address as the fallback. */ }
  const sourceUrl = canonicalPage(page);
  const result: PageLinks = { links: new Set(), navigation: new Set(), limited };
  for (const { href, isNav } of anchors) {
    const url = storePage(href, base);
    const canonical = url && canonicalPage(url);
    if (canonical && canonical !== sourceUrl) {
      result.links.add(canonical);
      if (isNav) result.navigation.add(canonical);
    }
  }
  return result;
}

function between(value: number | undefined, defaultValue: number, minimum = 1) {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(defaultValue, Math.max(minimum, Math.floor(value))) : defaultValue;
}

type Probe = { kind: "ok"; url: URL; text: string | null } | { kind: "missing"; status: 404 | 410 } | { kind: "uncertain" };
type BodyKind = "html" | "xml";

function dropBody(response: Response) { void response.body?.cancel().catch(() => undefined); }

async function readBody(response: Response, kind: BodyKind) {
  const expected = kind === "html" ? /^(text\/html|application\/xhtml\+xml)$/i : /^(text\/xml|application\/xml)$/i;
  const mime = response.headers.get("content-type")?.split(";", 1)[0].trim() ?? "";
  const limit = kind === "html" ? LIMITS.htmlBytes : LIMITS.xmlBytes;
  if (!response.body || !expected.test(mime) || Number(response.headers.get("content-length")) > limit) {
    dropBody(response);
    return null;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const chunks: string[] = [];
  let bytes = 0;
  let complete = false;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) { complete = true; break; }
      bytes += next.value.byteLength;
      if (bytes > limit) return null;
      chunks.push(decoder.decode(next.value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return chunks.join("");
  } catch { return null; }
  finally {
    if (!complete) void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

async function forEachConcurrent<T>(items: T[], action: (item: T) => Promise<void>) {
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(LIMITS.concurrent, items.length) }, async () => {
    while (cursor < items.length) {
      const item = items[cursor++];
      await action(item);
    }
  }));
}

function sampleEvenly<T>(items: T[], count: number, offset: number) {
  if (count >= items.length) return items;
  return Array.from({ length: count }, (_, index) => items[(Math.floor(index * items.length / count) + offset) % items.length]);
}

function isProductLink(url: string) { return /\/products\//i.test(new URL(url).pathname); }

export async function scanBrokenLinks(options: {
  fetch?: typeof fetch;
  now?: () => number;
  budgetMs?: number;
  maxPages?: number;
  maxTargets?: number;
  maxRequests?: number;
} = {}): Promise<BrokenLinkReport> {
  const request = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const started = now();
  const day = Math.abs(Math.floor(started / 86_400_000));
  const deadline = started + between(options.budgetMs, LIMITS.totalMs, 0);
  const maxPages = between(options.maxPages, LIMITS.sources);
  const maxTargets = between(options.maxTargets, LIMITS.targets);
  const maxRequests = between(options.maxRequests, LIMITS.requests);
  let requests = 0;
  let throttled = false;
  let incomplete = false;
  const canRequest = () => !throttled && requests < maxRequests && now() < deadline;

  async function probe(initial: URL, kind?: BodyKind): Promise<Probe> {
    let url = initial;
    const hops = new Set<string>();
    for (let redirects = 0; redirects <= LIMITS.redirects; redirects++) {
      if (!canRequest() || hops.has(url.href)) return { kind: "uncertain" };
      requests++;
      hops.add(url.href);
      try {
        const response = await request(url.href, {
          method: "GET", redirect: "manual", credentials: "omit", cache: "no-store",
          signal: AbortSignal.timeout(Math.max(1, Math.min(LIMITS.requestMs, deadline - now()))),
          headers: { "User-Agent": "ReefOpsBrokenLinkMonitor/1.0", Accept: kind === "xml" ? "application/xml,text/xml" : "text/html,application/xhtml+xml,*/*;q=0.1" },
        });
        if (REDIRECT.has(response.status)) {
          dropBody(response);
          const location = response.headers.get("location");
          const next = !location ? null : kind === "xml" ? sitemapUrl(location, url.href, true) : storePage(location, url.href);
          if (!next) return { kind: "uncertain" };
          url = next;
          continue;
        }
        if (response.status >= 200 && response.status < 300) {
          const text = kind ? await readBody(response, kind) : null;
          if (!kind) dropBody(response);
          return { kind: "ok", url, text };
        }
        dropBody(response);
        if (response.status === 404 || response.status === 410) return { kind: "missing", status: response.status };
        if (response.status === 429) throttled = true;
        return { kind: "uncertain" };
      } catch { return { kind: "uncertain" }; }
    }
    return { kind: "uncertain" };
  }

  const outcomes = new Map<string, Probe>();
  const sources = new Map<string, PageLinks>();
  async function readPage(url: string) {
    if (outcomes.has(url)) return;
    const result = await probe(new URL(url), "html");
    outcomes.set(url, result.kind === "ok" ? { ...result, text: null } : result);
    if (result.kind === "ok" && result.text?.trim()) {
      const finalUrl = canonicalPage(result.url);
      if (!sources.has(finalUrl)) {
        const links = linksInHtml(result.text, result.url);
        if (links.limited) incomplete = true;
        sources.set(finalUrl, links);
      }
      if (!outcomes.has(finalUrl)) outcomes.set(finalUrl, { ...result, text: null });
    } else if (result.kind !== "missing") {
      incomplete = true;
    }
  }

  // A failed or restricted storefront home page still produces a partial
  // report. Never mistake a blocked crawl for an all-clear.
  const home = STOREFRONT + "/";
  await readPage(home);
  if (!sources.size) incomplete = true;
  const sitemapPages = new Set<string>();
  function addSitemapPages(entries: string[], base: URL) {
    for (const entry of entries) {
      const url = storePage(entry, base.href);
      if (url) sitemapPages.add(canonicalPage(url));
      else incomplete = true;
    }
  }
  const orderMaps = (url: URL) => url.pathname.startsWith("/sitemap_products_") ? 1 : 0;
  const root = await probe(new URL("/sitemap.xml", STOREFRONT), "xml");
  const index = root.kind === "ok" && root.text ? sitemapEntries(root.text) : null;
  if (root.kind !== "ok" || !index) incomplete = true;
  else if (!index.index) addSitemapPages(index.entries, root.url);
  else {
    const mapUrls = new Map<string, URL>();
    for (const entry of index.entries) {
      const url = sitemapUrl(entry, root.url.href, false);
      if (url) mapUrls.set(STOREFRONT + url.pathname + url.search, url);
      else incomplete = true;
    }
    const maps = [...mapUrls.values()].sort((a, b) => orderMaps(a) - orderMaps(b));
    if (!maps.length || maps.length > LIMITS.sitemaps) incomplete = true;
    const selected = maps.slice(0, LIMITS.sitemaps);
    const pageSets = new Map<string, { urls: string[]; url: URL }>();
    await forEachConcurrent(selected, async (map) => {
      const response = await probe(map, "xml");
      const sitemap = response.kind === "ok" && response.text ? sitemapEntries(response.text) : null;
      if (response.kind !== "ok" || !sitemap || sitemap.index) incomplete = true;
      else pageSets.set(map.href, { urls: sitemap.entries, url: response.url });
    });
    // Request completion order should not make the sample change day to day.
    for (const map of selected) {
      const found = pageSets.get(map.href);
      if (found) addSitemapPages(found.urls, found.url);
    }
  }

  const homeLinks = sources.values().next().value;
  const sourceSlots = maxPages - 1;
  const uniqueSources = [...new Set([...(homeLinks?.navigation ?? []), ...(homeLinks?.links ?? []), ...sitemapPages])]
    .filter((url) => url !== home && !sources.has(url));
  const productPages = uniqueSources.filter(isProductLink);
  const contentPages = uniqueSources.filter((url) => !isProductLink(url));
  const productQuota = Math.min(productPages.length, Math.floor(sourceSlots / 4));
  const priority = contentPages.slice(0, sourceSlots - productQuota);
  const chosenSources = [...priority, ...sampleEvenly(productPages, sourceSlots - priority.length, day)];
  if (chosenSources.length < uniqueSources.length) incomplete = true;
  await forEachConcurrent(chosenSources, readPage);

  const anchors = new Map<string, { sources: Set<string>; navigation: boolean }>();
  for (const [source, page] of [...sources].sort(([a], [b]) => a.localeCompare(b))) {
    for (const link of page.links) {
      const existing = anchors.get(link);
      if (!existing && anchors.size >= LIMITS.uniqueAnchors) { incomplete = true; continue; }
      const aggregate = existing ?? { sources: new Set(), navigation: false };
      aggregate.sources.add(source);
      aggregate.navigation ||= page.navigation.has(link);
      anchors.set(link, aggregate);
    }
  }
  const groups = new Map<number, [string, { sources: Set<string>; navigation: boolean }][]>();
  for (const target of anchors) {
    const [url, references] = target;
    // Keep checked navigation stable and prioritize already confirmed misses.
    // Cycle other equal-priority links so recurring scans don't always select
    // the alphabetically first product links in large collection grids.
    const tier = (references.navigation ? 1_000 : 0) + (outcomes.get(url)?.kind === "missing" ? 2_000 : 0) + references.sources.size;
    const group = groups.get(tier);
    if (group) group.push(target);
    else groups.set(tier, [target]);
  }
  const allTargets = [...groups].sort(([a], [b]) => b - a).flatMap(([, targets]) => {
    targets.sort(([a], [b]) => a.localeCompare(b));
    const [url, references] = targets[0];
    if (references.navigation || outcomes.get(url)?.kind === "missing") return targets;
    const offset = day % targets.length;
    return [...targets.slice(offset), ...targets.slice(0, offset)];
  });
  const chosenTargets = allTargets.slice(0, maxTargets);
  if (chosenTargets.length < allTargets.length) incomplete = true;
  const issues: BrokenLinkReport["issues"] = [];
  let linksChecked = 0;
  let unverified = 0;
  await forEachConcurrent(chosenTargets, async ([target, references]) => {
    const result = outcomes.get(target) ?? await probe(new URL(target));
    if (result.kind === "uncertain") { unverified++; return; }
    linksChecked++;
    if (result.kind === "missing") issues.push({
      url: target, status: result.status, sourceCount: references.sources.size,
      sources: [...references.sources].slice(0, LIMITS.displayedSources),
    });
  });
  issues.sort((a, b) => b.sourceCount - a.sourceCount || a.url.localeCompare(b.url));
  return {
    startedAt: new Date(started).toISOString(), finishedAt: new Date(Math.max(started, now())).toISOString(),
    pagesScanned: sources.size, linksChecked, unverified,
    incomplete: incomplete || unverified > 0 || !canRequest(), issues,
  };
}
