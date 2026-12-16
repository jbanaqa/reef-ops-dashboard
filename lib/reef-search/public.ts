import { cents, retailSnapshot } from "./catalog";
import { createIndex } from "./engine";
import type { SearchHit, SearchOptions } from "./types";

const storefronts = new Set([
  "https://coralsanonymous.com",
  "https://www.coralsanonymous.com",
  "https://corals-anonymous.myshopify.com",
]);
const refreshMs = 120_000;
const expireMs = 600_000;

type Candidate = [productId: string, variantId: string, productType: string];
type Groups = Record<SearchHit["group"], Candidate[]>;
type Catalog = ReturnType<typeof createIndex>;

function readInput(params: URLSearchParams) {
  function single(key: string) {
    const values = params.getAll(key);
    if (values.length > 1) throw new Error("Duplicate parameter");
    return values[0]?.trim() || "";
  }
  const q = single("q");
  const types = params.getAll("filter.p.product_type").map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (!q || q.length > 120 || types.length > 100 || types.some((t) => t.length > 255)) return;
  const low = single("filter.v.price.gte");
  const high = single("filter.v.price.lte");
  const sort = single("sort_by");
  if (sort && !["relevance", "price-ascending", "price-descending"].includes(sort)) return;
  const options: SearchOptions = {
    sort: sort === "price-ascending" ? "price-asc" : sort === "price-descending" ? "price-desc" : "relevance",
    minPrice: low ? cents(low) : undefined,
    maxPrice: high ? cents(high) : undefined,
  };
  if (low && high && options.minPrice! > options.maxPrice!) return;
  return { q, options, types: new Set(types) };
}

async function loadCatalog() {
  // This scan is independent of the caller. No shopper headers, credentials, query or company context.
  const deadline = AbortSignal.timeout(40_000);
  return retailSnapshot((input, init) =>
    fetch(input, {
      ...init,
      credentials: "omit",
      signal: init?.signal ? AbortSignal.any([deadline, init.signal]) : deadline,
    }),
  );
}

// Keep one public index per process. No per-search cache or stored buyer data.
// Shopify still decides which cards to render and the actual prices and inventory.
export function createPublicSearch(load = loadCatalog, now = Date.now) {
  let current: { index: Catalog; built: number } | undefined;
  let refreshing: Promise<void> | undefined;
  let retryAt = 0;
  let backoff = 15_000;
  let waiting = 0;

  function refresh() {
    if (!refreshing && now() >= retryAt) {
      refreshing = Promise.resolve()
        .then(load)
        .then(({ products }) => {
          if (!products.length) throw new Error("Empty catalog");
          current = { index: createIndex(products), built: now() };
          backoff = 15_000;
        })
        .catch(() => {
          retryAt = now() + backoff;
          backoff = Math.min(120_000, 2 * backoff);
        })
        .finally(() => {
          refreshing = undefined;
        });
    }
    return refreshing;
  }

  async function getIndex(defer: (task: Promise<void>) => void) {
    if (current && now() - current.built < expireMs) {
      if (now() - current.built >= refreshMs && !refreshing) {
        const work = refresh();
        if (work) defer(work);
      }
      return current.index;
    }
    // Bound requests waiting for a cold index. Other requests use native Shopify search.
    if (waiting >= 8) return;
    const work = refresh();
    if (!work) return;
    waiting++;
    try {
      await work;
      if (current && now() - current.built < expireMs) return current.index;
    } finally {
      waiting--;
    }
  }

  return async function search(request: Request, defer: (task: Promise<void>) => void) {
    const origin = request.headers.get("origin");
    const headers = new Headers({
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex",
      Vary: "Origin",
    });
    const error = (status: number) => Response.json({ error: status }, { status, headers });
    if (origin !== null) {
      if (!storefronts.has(origin)) return error(403);
      headers.set("Access-Control-Allow-Origin", origin);
    }
    if (request.url.length > 8192) return error(400);
    let input;
    try {
      input = readInput(new URL(request.url).searchParams);
    } catch {
      return error(400);
    }
    if (!input) return error(400);

    try {
      const index = await getIndex(defer);
      if (!index) return error(503);
      const { q, options, types } = input;
      const groups: Groups = { match: [], sold: [], related: [] };
      for (const { product, variant, group } of index.searchAll(q, options).items) {
        if (types.size && !types.has(product.type.trim().toLowerCase())) continue;
        groups[group].push([product.id, variant.id, product.type]);
      }
      return Response.json({ v: 1, groups }, { headers });
    } catch {
      return error(503);
    }
  };
}
