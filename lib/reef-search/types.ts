/** All money fields are integer US cents. The index only sees one catalog. */
export type SearchVariant = { id: string; title: string; sku: string; available: boolean; price: number };
export type SearchProduct = {
  id: string;
  handle: string;
  title: string;
  type: string;
  image: string | null;
  variants: SearchVariant[];
  tags: string[];
};
export type SearchHit = {
  product: SearchProduct;
  variant: SearchVariant;
  group: "match" | "related" | "sold";
  reason: string;
};
export type SearchOptions = {
  page?: number;
  limit?: number;
  inStock?: boolean;
  sort?: "relevance" | "price-asc" | "price-desc";
  type?: string;
  minPrice?: number;
  maxPrice?: number;
};
export type SearchPage = {
  items: SearchHit[];
  total: number;
  matches: number;
  related: number;
  sold: number;
  page: number;
  limit: number;
  normalized: string;
};
export type CurrentRow = {
  query: string;
  shopifyTotal: number;
  elapsedMs: number;
  localRankMs?: number;
  items: {
    handle: string;
    title: string;
    image: string | null;
    price: number;
    available: boolean;
    group: "match" | "related" | "sold" | "more";
  }[];
};
export type CurrentSnapshot = { capturedAt: string; rows: CurrentRow[] };
export type Benchmark = { median: number; p95: number; shopifyMedian: number; queries: number };
export type CompareModel = {
  query: string;
  scope: "retail" | "wholesale";
  inStock: boolean;
  wholesaleLabel: string | null;
  capturedAt: string;
  indexed: number;
  examples: string[];
  current: CurrentRow | null;
  result: SearchPage;
  elapsedMs: number;
  baselineDate: string | null;
  benchmark: Benchmark | null;
};
