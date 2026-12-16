import assert from "node:assert/strict";
import test from "node:test";
import { shop, type RetailSnapshot } from "../lib/reef-search/catalog";
import { createPublicSearch } from "../lib/reef-search/public";

const origin = "https://coralsanonymous.com";
function request(query = "q=gold+torch", site = origin) {
  return new Request("https://example.com/api/public/reef-search?" + query, {
    headers: site ? { origin: site } : {},
  });
}

function product(id: number, title: string, price: number, available = true, type = "TORCH") {
  return {
    title, type, image: null, id: String(id), handle: "product-" + id, tags: [],
    variants: [{ id: String(id + 1000), title: "Default Title", price, available, sku: "private" }],
  };
}

function sample(...products: ReturnType<typeof product>[]): RetailSnapshot {
  return { shop, capturedAt: new Date().toISOString(), products };
}

const snapshot = sample(
  product(1, "Gold Torch", 1099),
  product(2, "Gold Torch XL", 1200, false),
  product(3, "Blue Torch", 500),
  product(4, "Gold Torch Mini", 799, true, "LPS"),
  product(5, "Green Torch", 400, false),
);
const noRefresh = () => assert.fail("Unexpected background work");

test("public candidates contain only IDs and type, separating live, sold and related", async () => {
  const search = createPublicSearch(async () => snapshot);
  const res = await search(request(), noRefresh);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), origin);
  assert.equal(res.headers.get("Access-Control-Allow-Credentials"), null);
  assert.equal(res.headers.get("Set-Cookie"), null);
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await res.json(), {
    v: 1,
    groups: {
      match: [["1", "1001", "TORCH"], ["4", "1004", "LPS"]],
      sold: [["2", "1002", "TORCH"]],
      related: [["3", "1003", "TORCH"]],
    },
  });
  const clean = await search(request("q=doesnotexist", ""), noRefresh);
  assert.equal(clean.headers.get("Access-Control-Allow-Origin"), null);
  assert.deepEqual(await clean.json(), { v: 1, groups: { match: [], sold: [], related: [] } });
});

test("multi-type, retail price bounds in dollars, independent group sort and full pagination", async () => {
  const search = createPublicSearch(async () => snapshot);
  const get = async (params: string) => (await (await search(request("q=gold+torch&" + params), noRefresh)).json()).groups;
  const filtered = await get("filter.p.product_type=TORCH&filter.v.price.gte=10.99&filter.v.price.lte=11");
  assert.deepEqual(filtered, { match: [["1", "1001", "TORCH"]], sold: [], related: [] });
  const asc = await get("filter.p.product_type=torch&filter.p.product_type=lps&sort_by=price-ascending");
  assert.deepEqual(asc.match.map((a: string[]) => a[0]), ["4", "1"]);
  const desc = await get("sort_by=price-descending&filter.v.availability=1");
  assert.deepEqual(desc.match.map((a: string[]) => a[0]), ["1", "4"]);
  assert.equal(desc.sold.length, 1);
  const indexed = createPublicSearch(async () =>
    sample(...Array.from({ length: 261 }, (_, i) => product(i, "Gold Torch " + i, 999))),
  );
  const body = await (await indexed(request(), noRefresh)).json();
  assert.equal(body.groups.match.length, 261);
  assert.equal(new Set(body.groups.match.map((item: string[]) => item[0])).size, 261);
});

test("reject unknown browser origins and invalid inputs before loading the catalog", async () => {
  let loads = 0;
  const search = createPublicSearch(async () => { loads++; return snapshot; });
  for (const bad of ["null", origin + ".example.com", "http://coralsanonymous.com"]) {
    const res = await search(request("q=fish", bad), noRefresh);
    assert.equal(res.status, 403);
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), null);
  }
  for (const query of ["", "q=", "q=x&q=y", "q=" + "x".repeat(121), "q=x&filter.v.price.gte=-2",
    "q=x&filter.v.price.gte=3&filter.v.price.lte=2", "q=x&sort_by=bad", "q=x&filter.v.price.lte=0.001"]) {
    assert.equal((await search(request(query), noRefresh)).status, 400);
  }
  assert.equal(loads, 0);
});

test("single-flight refresh swaps the entire index without blocking stale readers", async () => {
  let clock = 0, loads = 0;
  const refreshes: Promise<void>[] = [];
  const run = () => search(request(), (work) => refreshes.push(work));
  let release!: (data: RetailSnapshot) => void;
  const loading = new Promise<RetailSnapshot>((done) => { release = done; });
  const search = createPublicSearch(async () => (++loads === 1 ? snapshot : loading), () => clock);
  const cold = await Promise.all([run(), run(), run()]);
  assert(cold.every((r) => r.ok));
  assert.equal(loads, 1);
  clock += 120001;
  const active = await Promise.all([run(), run(), run()]);
  assert.equal((await active[0].json()).groups.match.length, 2);
  assert.equal(refreshes.length, 1);
  assert.equal(loads, 2);
  release(sample(product(11, "Gold Torch", 1299)));
  await Promise.all(refreshes);
  assert.deepEqual((await (await run()).json()).groups.match, [["11", "1011", "TORCH"]]);
});

test("failed scans back off and recover without exposing errors or serving an expired index", async () => {
  let clock = 0, loads = 0;
  const search = createPublicSearch(async () => {
    if (++loads % 2) throw new Error("internal failure detail");
    return snapshot;
  }, () => clock);
  const run = () => search(request(), noRefresh);
  const initial = await run();
  assert.equal(initial.status, 503);
  assert.deepEqual(await initial.json(), { error: 503 });
  assert.equal((await run()).status, 503);
  assert.equal(loads, 1);
  clock += 16000;
  assert.equal((await run()).status, 200);
  clock += 600001;
  assert.equal((await run()).status, 503);
  clock += 16000;
  assert.equal((await run()).status, 200);
});
