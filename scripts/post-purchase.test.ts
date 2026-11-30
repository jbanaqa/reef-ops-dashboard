import assert from "node:assert/strict";
import { test } from "node:test";
import { loadApprovedProducts, type CatalogProduct } from "../lib/post-purchase/catalog";
import { readToken, signToken } from "../lib/post-purchase/checkout-token";
import { handlePostPurchase, preflight } from "../lib/post-purchase/route";
import { readPostPurchaseConfigs } from "../lib/post-purchase/offers";

const secret = "local-post-purchase-test-secret";
const referenceId = "test-checkout-41321";
const started = Date.UTC(2026, 10, 28, 20, 10, 29);
const alreadyPurchased = 100;
const firstProduct = 200;
const firstVariant = 2001;
const secondVariant = 2002;
const soldOut = 300;
const secondProduct = 400;
const extraProduct = 500;
const env = {
  REEF_OPS_POST_PURCHASE_ENABLED: "true",
  REEF_OPS_POST_PURCHASE_SHOP: "reef-test.myshopify.com",
  REEF_OPS_POST_PURCHASE_CLIENT_ID: "reef-test-app",
  REEF_OPS_POST_PURCHASE_CLIENT_SECRET: secret,
  REEF_OPS_POST_PURCHASE_PRODUCTS: JSON.stringify([alreadyPurchased, firstProduct, soldOut, firstProduct, secondProduct, extraProduct]),
};
const historyEnv = {
  ...env,
  REEF_OPS_POST_PURCHASE_RECOMMENDATIONS_ENABLED: "true",
  REEF_OPS_POST_PURCHASE_PRODUCTS: undefined,
};

const macroShop = "macroalgaefarms.myshopify.com";
const macroAdminShop = "coralsanonymouswholesale.myshopify.com";

function product(id: number, variants: number[]): CatalogProduct {
  return { productId: id, productTitle: `Product ${id}`, variants: variants.map(variantId => ({ variantId })) };
}

function pricedProduct(id: number, prices: [variantId: number, amount: string, currencyCode?: string][]): CatalogProduct {
  return {
    ...product(id, []),
    variants: prices.map(([variantId, amount, currencyCode = "USD"]) => ({ variantId, price: { amount, currencyCode } })),
  };
}

const stock = [product(alreadyPurchased, [1001, 1002]), product(firstProduct, [firstVariant, secondVariant]),
  product(soldOut, []), product(secondProduct, [4001]), product(extraProduct, [5001])];

type RecommendationLoader = (
  shopDomain: string,
  now: number,
) => Promise<ReadonlyMap<number, ReadonlyMap<number, number>> | undefined>;

function shopToken(productIds: number[] = [alreadyPurchased], {
  issuer = "shopify", reference = referenceId, time = Math.floor(started / 1000),
  key = secret, domain = env.REEF_OPS_POST_PURCHASE_SHOP, country = "US", phase = "Render",
}: { issuer?: string; reference?: string; time?: number; key?: string; domain?: string; country?: string | null; phase?: string } = {}) {
  return signToken({ iss: issuer, sub: reference, iat: time, input_data: {
    shop: { domain },
    extensionPoint: `Checkout::PostPurchase::${phase}`,
    initialPurchase: { referenceId: reference, destinationCountryCode: country,
      lineItems: productIds.map(id => ({ product: { id } })) },
  } }, key);
}

function request(body: object, token = shopToken()) {
  return new Request("https://reef.test/api/shopify/post-purchase", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ referenceId, ...body }),
  });
}

function makeHandler(initialStock = stock, recommendations?: RecommendationLoader,
  settings: (shop: string) => Promise<{ paused: boolean }> = async () => ({ paused: false })) {
  let now = started + 1000;
  let catalogProducts = initialStock;
  const catalogCalls: number[][] = [];
  const countries: (string | undefined)[] = [];
  return {
    call: (kind: "offer" | "accept", req: Request, useEnv: Record<string, string | undefined> = env) => handlePostPurchase(req, kind, {
      env: useEnv,
      now: () => now,
      recommendations,
      settings,
      catalog: async (shop, ids, country) => {
        assert.equal(shop, useEnv.REEF_OPS_POST_PURCHASE_SHOP);
        catalogCalls.push([...ids]);
        countries.push(country);
        return catalogProducts.filter(item => ids.includes(item.productId)).reverse();
      },
    }),
    catalogCalls,
    countries,
    advance: (millis: number) => { now += millis; },
    setStock: (products: CatalogProduct[]) => { catalogProducts = products; },
  };
}

test("pausing new offers does not block completion of an already-issued ticket", async () => {
  let paused = false;
  let reads = 0;
  const { call, catalogCalls } = makeHandler(stock, undefined, async shop => {
    reads++;
    assert.equal(shop, env.REEF_OPS_POST_PURCHASE_SHOP);
    return { paused };
  });
  const { offers: [offer] } = await (await call("offer", request({}))).json();
  paused = true;
  const catalogBefore = catalogCalls.length;
  assert.deepEqual(await (await call("offer", request({}))).json(), { offers: [] });
  assert.equal(catalogCalls.length, catalogBefore, "paused checkouts avoid catalog traffic");
  const accepted = await call("accept", request({ offerId: offer.id, variantId: firstVariant, quantity: 1 }));
  assert.equal(accepted.status, 200);
  assert.equal(reads, 2, "acceptance must not depend on the paused setting or its availability");
  paused = false;
  assert.equal((await (await call("offer", request({}))).json()).offers.length, 2);
});

test("unavailable or stalled pause state fails safely without querying recommendations or catalog", async () => {
  for (const settings of [async () => { throw new Error("Settings unavailable"); },
    () => new Promise<{ paused: boolean }>(() => {})]) {
    let recommendationCalls = 0;
    const { call, catalogCalls } = makeHandler(stock, async () => {
      recommendationCalls++;
      return new Map([[alreadyPurchased, new Map([[firstProduct, 3]])]]);
    }, settings);
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    try {
      const response = await Promise.race([
        call("offer", request({}), historyEnv),
        new Promise<never>((_, reject) => { watchdog = setTimeout(() => reject(new Error("Settings lookup blocked checkout")), 1200); }),
      ]);
      assert.deepEqual(await response.json(), { offers: [] });
      assert.equal(recommendationCalls, 0);
      assert.deepEqual(catalogCalls, []);
    } finally {
      clearTimeout(watchdog);
    }
  }
});

test("pause lookup trusts only the authenticated configured tenant and is skipped on acceptance", async () => {
  const configured = { ...historyEnv, REEF_OPS_POST_PURCHASE_ADDITIONAL_SHOP: macroShop };
  const reads: string[] = [];
  let failReads = false;
  const call = (action: "offer" | "accept", req: Request) => handlePostPurchase(req, action, {
    env: configured, now: () => started + 1000,
    settings: async shop => {
      reads.push(shop);
      if (failReads) throw new Error("Settings unavailable");
      return { paused: shop === macroShop };
    },
    recommendations: async () => new Map([[alreadyPurchased, new Map([[firstProduct, 3]])]]),
    catalog: async (_shop, ids) => stock.filter(item => ids.includes(item.productId)),
  });
  const ca = (await (await call("offer", request({ shop: macroShop, paused: true }))).json()).offers[0];
  assert.ok(ca);
  assert.deepEqual(await (await call("offer", request({ shop: env.REEF_OPS_POST_PURCHASE_SHOP, paused: false },
    shopToken([alreadyPurchased], { domain: macroAdminShop })))).json(), { offers: [] });
  assert.equal((await call("offer", request({}, shopToken([alreadyPurchased], { domain: "third.myshopify.com" })))).status, 401);
  assert.equal((await call("offer", request({}, shopToken([alreadyPurchased], { key: "wrong-secret" })))).status, 401);
  assert.deepEqual(reads, [env.REEF_OPS_POST_PURCHASE_SHOP, macroShop]);
  failReads = true;
  assert.equal((await call("accept", request({ offerId: ca.id, variantId: firstVariant, quantity: 1 }))).status, 200);
  assert.equal(reads.length, 2);
});

test("two configured stores share checkout credentials while signed tenants keep offers and tickets separate", async () => {
  const configured = { ...historyEnv, REEF_OPS_POST_PURCHASE_ADDITIONAL_SHOP: macroAdminShop };
  const seen: string[] = [];
  const catalogShops: string[] = [];
  const call = (action: "offer" | "accept", req: Request, useEnv = configured) => handlePostPurchase(req, action, {
    env: useEnv, now: () => started + 1000,
    settings: async () => ({ paused: false }),
    recommendations: async shop => {
      seen.push(shop);
      assert.ok(shop === env.REEF_OPS_POST_PURCHASE_SHOP || shop === macroShop);
      return new Map([[alreadyPurchased, new Map([[shop === macroShop ? secondProduct : firstProduct, 4]])]]);
    },
    catalog: async (shop, ids, country) => {
      catalogShops.push(shop);
      assert.equal(country, "US");
      const eligible = shop === macroShop ? secondProduct : firstProduct;
      return ids.includes(eligible) ? stock.filter(item => item.productId === eligible) : [];
    },
  });
  const caResponse = await call("offer", request({ shop: macroShop, purchasedProductIds: [firstProduct] }));
  const ca = (await caResponse.json()).offers[0];
  assert.equal(ca.productId, firstProduct, "untrusted request fields cannot select the Macro tenant");
  assert.equal(readToken(ca.id, secret)?.shop, env.REEF_OPS_POST_PURCHASE_SHOP);
  const macroOffers = [];
  for (const domain of [macroShop, macroAdminShop]) {
    const response = await call("offer", request({}, shopToken([alreadyPurchased], { domain })));
    assert.equal(response.status, 200);
    const offered = (await response.json()).offers[0];
    assert.equal(offered.productId, secondProduct);
    assert.equal(readToken(offered.id, secret)?.shop, macroShop);
    macroOffers.push(offered);
  }
  assert.deepEqual(seen, [env.REEF_OPS_POST_PURCHASE_SHOP, macroShop, macroShop]);
  assert.deepEqual(catalogShops, seen);
  const acceptMacro = { offerId: macroOffers[0].id, variantId: 4001, quantity: 2 };
  assert.equal((await call("accept", request(acceptMacro))).status, 409);
  assert.equal((await call("accept", request({ offerId: ca.id, variantId: firstVariant, quantity: 1 },
    shopToken([alreadyPurchased], { domain: macroAdminShop })))).status, 409);
  const accepted = await call("accept", request(acceptMacro, shopToken([alreadyPurchased], { domain: macroAdminShop })));
  assert.equal(accepted.status, 200, "the two proven aliases identify the same configured Macro tenant");
  const claims = readToken((await accepted.json()).token, secret);
  assert.equal(claims?.iss, env.REEF_OPS_POST_PURCHASE_CLIENT_ID);
  assert.deepEqual(claims?.changes, [{ type: "add_variant", variantId: 4001, quantity: 2 }]);
  for (const token of [shopToken([alreadyPurchased], { domain: "third.myshopify.com" }),
    shopToken([alreadyPurchased], { domain: macroShop, key: "unrelated-secret" })]) {
    assert.equal((await call("offer", request({ shop: macroShop }, token))).status, 401);
  }
});

test("adding a history tenant preserves existing Corals tickets and deterministic changeset IDs", async () => {
  const { call } = makeHandler(stock, async () => new Map([[alreadyPurchased, new Map([[firstProduct, 3]])]]));
  const original = (await (await call("offer", request({}), historyEnv)).json()).offers[0];
  const selection = { offerId: original.id, variantId: firstVariant, quantity: 1 };
  const before = readToken((await (await call("accept", request(selection), historyEnv)).json()).token, secret);
  const configured = { ...historyEnv, REEF_OPS_POST_PURCHASE_ADDITIONAL_SHOP: macroShop };
  const after = readToken((await (await call("accept", request(selection), configured)).json()).token, secret);
  assert.equal(after?.jti, before?.jti);
  assert.deepEqual(after?.changes, before?.changes);
  assert.equal((await call("offer", request({}, shopToken([alreadyPurchased], { domain: macroAdminShop })), historyEnv)).status, 401);
});

test("additional stores are explicit history-only configuration and aliases deduplicate", async () => {
  assert.equal(readPostPurchaseConfigs({ ...historyEnv, REEF_OPS_POST_PURCHASE_ADDITIONAL_SHOP: "https://third.myshopify.com" }).length, 1);
  assert.equal(readPostPurchaseConfigs({ ...historyEnv, REEF_OPS_POST_PURCHASE_SHOP: macroShop,
    REEF_OPS_POST_PURCHASE_ADDITIONAL_SHOP: macroAdminShop }).length, 1);
  assert.equal(readPostPurchaseConfigs({ ...env, REEF_OPS_POST_PURCHASE_ADDITIONAL_SHOP: macroShop }).length, 1);
  const { call } = makeHandler();
  const pool = { ...env, REEF_OPS_POST_PURCHASE_ADDITIONAL_SHOP: macroShop };
  assert.equal((await call("offer", request({}, shopToken([alreadyPurchased], { domain: macroShop })), pool)).status, 401);
  assert.deepEqual((await (await call("offer", request({}), pool)).json()).offers.map((item: CatalogProduct) => item.productId),
    [firstProduct, secondProduct]);
});

test("Macro insurance and gift certificates cannot seed, be offered, or be signed through either shop alias", async () => {
  const serviceProducts = [9349484708099, 9349484740867, 9719403118851];
  const configured = { ...historyEnv, REEF_OPS_POST_PURCHASE_ADDITIONAL_SHOP: macroShop };
  let lookups = 0;
  const call = (action: "offer" | "accept", req: Request) => handlePostPurchase(req, action, {
    env: configured, now: () => started + 1000,
    settings: async () => ({ paused: false }),
    recommendations: async () => {
      lookups++;
      return new Map([[alreadyPurchased, new Map([...serviceProducts.map(id => [id, 1000] as const), [firstProduct, 3]])]]);
    },
    catalog: async (_shop, ids) => [...stock, ...serviceProducts.map(id => product(id, [id + 1]))]
      .filter(item => ids.includes(item.productId)),
  });
  for (const domain of [macroShop, macroAdminShop]) {
    const token = shopToken([alreadyPurchased], { domain });
    const offers = (await (await call("offer", request({}, token))).json()).offers;
    assert.deepEqual(offers.map((offer: CatalogProduct) => offer.productId), [firstProduct]);
    for (const productId of serviceProducts) {
      const offerId = signToken({ iss: "reef-ops-recommended-offer", sub: referenceId, shop: macroShop,
        productId, expiresAt: started + 300000 }, secret);
      assert.equal((await call("accept", request({ offerId, variantId: productId + 1, quantity: 1 }, token))).status, 409);
      assert.deepEqual(await (await call("offer", request({}, shopToken([productId], { domain })))).json(), { offers: [] });
    }
  }
  assert.equal(lookups, 2);
});

test("two approved products are offered in pool order, skipping already-purchased products and all their variants", async () => {
  const { call, catalogCalls, countries } = makeHandler();
  const response = await call("offer", request({ purchasedProductIds: [firstProduct] }, shopToken([alreadyPurchased, alreadyPurchased], {
    country: "CA", phase: "ShouldRender",
  })));
  assert.equal(response.status, 200);
  const { offers } = await response.json();
  assert.deepEqual(catalogCalls, [[firstProduct, soldOut, secondProduct, extraProduct]]);
  assert.deepEqual(countries, ["CA"]);
  assert.deepEqual(offers.map((offer: CatalogProduct) => offer.productId), [firstProduct, secondProduct]);
  assert.deepEqual(offers[0].variants.map((variant: {variantId: number}) => variant.variantId), [firstVariant, secondVariant]);
  assert.ok(offers[0].expiresAt > started);
});

test("one eligible product yields one offer, and a fully excluded pool avoids a catalog request", async () => {
  const { call, catalogCalls } = makeHandler();
  const purchased = [alreadyPurchased, firstProduct, secondProduct];
  const { offers } = await (await call("offer", request({}, shopToken(purchased)))).json();
  assert.equal(offers.length, 1);
  assert.equal(offers[0].productId, extraProduct);
  const none = await call("offer", request({}, shopToken([...purchased, soldOut, extraProduct])));
  assert.deepEqual(await none.json(), { offers: [] });
  assert.equal(catalogCalls.length, 1);
});

test("co-purchase ranking uses the signed original basket and finds available products without an approved list", async () => {
  const otherPurchased = 700;
  const outsideOldPool = 999;
  const untrustedSource = 888;
  let recommendationCalls = 0;
  const recommendations: RecommendationLoader = async (shop, now) => {
    recommendationCalls++;
    assert.equal(shop, env.REEF_OPS_POST_PURCHASE_SHOP);
    assert.equal(now, started + 1000);
    return new Map([
      [alreadyPurchased, new Map([
        [firstProduct, 4], [secondProduct, 2], [extraProduct, 3],
        [soldOut, 1000], [outsideOldPool, 9], [alreadyPurchased, 1000],
      ])],
      [otherPurchased, new Map([[extraProduct, 10], [secondProduct, 3]])],
      [untrustedSource, new Map([[firstProduct, 10000]])],
    ]);
  };
  const { call, catalogCalls } = makeHandler([...stock, product(outsideOldPool, [9991])], recommendations);
  for (const oldPool of [undefined, "invalid legacy pool", JSON.stringify([firstProduct])]) {
    const response = await call("offer", request({
      purchasedProductIds: [untrustedSource, extraProduct],
    }, shopToken([alreadyPurchased, otherPurchased, alreadyPurchased])), {
      ...historyEnv, REEF_OPS_POST_PURCHASE_PRODUCTS: oldPool,
    });
    assert.equal(response.status, 200);
    const { offers } = await response.json();
    assert.deepEqual(offers.map((offer: CatalogProduct) => offer.productId), [extraProduct, outsideOldPool]);
    assert.deepEqual(catalogCalls.at(-1), [soldOut, extraProduct, outsideOldPool, secondProduct, firstProduct]);
  }
  assert.equal(recommendationCalls, 3);
});

test("ranking ties are stable and weak or unrelated product pairings never become offers", async () => {
  const { call, catalogCalls } = makeHandler(stock, async () => new Map([
    [alreadyPurchased, new Map([[secondProduct, 5], [firstProduct, 5], [extraProduct, 1]])],
    [888, new Map([[extraProduct, 0]])],
  ]));
  const response = await call("offer", request({}), historyEnv);
  assert.deepEqual((await response.json()).offers.map((offer: CatalogProduct) => offer.productId),
    [firstProduct, secondProduct]);
  const noMatch = await call("offer", request({}, shopToken([888])), historyEnv);
  assert.deepEqual(await noMatch.json(), { offers: [] });
  assert.deepEqual(catalogCalls, [[firstProduct, secondProduct]]);
});

test("history mode prioritizes products under US$30 in co-purchase order and defaults to an affordable variant", async () => {
  const weakMatch = 600;
  const mixedPriceProduct = pricedProduct(secondProduct, [[4001, "45.00"], [4002, "29.99"]]);
  mixedPriceProduct.variants[1].compareAtPrice = { amount: "59.99", currencyCode: "USD" };
  const { call, catalogCalls } = makeHandler([
    pricedProduct(firstProduct, [[firstVariant, "30.00"]]), mixedPriceProduct,
    pricedProduct(extraProduct, [[5001, "8.00"]]), pricedProduct(weakMatch, [[6001, "5.00"]]),
  ], async () => new Map([[alreadyPurchased, new Map([
    [firstProduct, 20], [secondProduct, 8], [extraProduct, 4], [weakMatch, 1],
  ])]]));

  const { offers } = await (await call("offer", request({}), historyEnv)).json();
  assert.deepEqual(catalogCalls, [[firstProduct, secondProduct, extraProduct]]);
  assert.deepEqual(offers.map((offer: CatalogProduct) => offer.productId), [secondProduct, extraProduct]);
  assert.equal(offers[0].defaultVariantId, 4002);
  assert.deepEqual(offers[0].variants.map(({ variantId }: { variantId: number }) => variantId), [4001, 4002]);
});

test("remaining slots follow co-purchase rank and only valid USD prices get priority", async () => {
  const missingPriceProduct = 600;
  const { call } = makeHandler([
    pricedProduct(firstProduct, [[firstVariant, "4.00", "CAD"]]),
    pricedProduct(secondProduct, [[4001, "0x10"]]), pricedProduct(extraProduct, [[5001, "19.00"]]),
    product(missingPriceProduct, [6001]),
  ], async () => new Map([[alreadyPurchased, new Map([
    [firstProduct, 10], [secondProduct, 9], [missingPriceProduct, 8], [extraProduct, 2],
  ])]]));

  const { offers } = await (await call("offer", request({}), historyEnv)).json();
  assert.deepEqual(offers.map((offer: CatalogProduct) => offer.productId), [extraProduct, firstProduct]);
  assert.equal(offers[0].defaultVariantId, 5001);
  assert.equal(offers[1].defaultVariantId, undefined);

  const { offers: manualOffers } = await (await call("offer", request({}), {
    ...env, REEF_OPS_POST_PURCHASE_PRODUCTS: JSON.stringify([firstProduct, extraProduct]),
  })).json();
  assert.deepEqual(manualOffers.map((offer: CatalogProduct) => offer.productId), [firstProduct, extraProduct]);
  assert.equal(manualOffers[1].defaultVariantId, undefined);
});

test("history ranking limits live catalog lookups to the best sixteen candidates", async () => {
  const candidates = Array.from({ length: 20 }, (_, index) => 1000 + index);
  const counts = new Map(candidates.map((id, index) => [id, candidates.length + 2 - index]));
  const { call, catalogCalls } = makeHandler(candidates.slice(14).map(id => product(id, [id * 10])),
    async () => new Map([[alreadyPurchased, counts]]));
  const { offers } = await (await call("offer", request({}), historyEnv)).json();
  assert.deepEqual(offers.map((offer: CatalogProduct) => offer.productId), candidates.slice(14, 16));
  assert.deepEqual(catalogCalls, [candidates.slice(0, 16)]);
});

test("recommendation history is not consulted unless its feature flag is exactly enabled", async () => {
  let recommendationCalls = 0;
  const { call } = makeHandler(stock, async () => {
    recommendationCalls++;
    return new Map([[alreadyPurchased, new Map([[extraProduct, 100]])]]);
  });
  for (const flag of [undefined, "false", "TRUE"]) {
    const configured = { ...env, REEF_OPS_POST_PURCHASE_RECOMMENDATIONS_ENABLED: flag };
    const response = await call("offer", request({}), configured);
    assert.deepEqual((await response.json()).offers.map((offer: CatalogProduct) => offer.productId),
      [firstProduct, secondProduct]);
  }
  assert.equal(recommendationCalls, 0);
});

test("missing or failed recommendation history skips offers instead of using the old pool", async () => {
  const loaders: RecommendationLoader[] = [
    async () => undefined,
    async () => { throw new Error("Recommendation snapshot unavailable"); },
  ];
  for (const recommendations of loaders) {
    const { call, catalogCalls } = makeHandler(stock, recommendations);
    const response = await call("offer", request({}), { ...historyEnv, REEF_OPS_POST_PURCHASE_PRODUCTS: env.REEF_OPS_POST_PURCHASE_PRODUCTS });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { offers: [] });
    assert.deepEqual(catalogCalls, []);
  }
});

test("a stalled recommendation lookup cannot hold up the offer response", async () => {
  const { call, catalogCalls } = makeHandler(stock, () => new Promise(() => {}));
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  try {
    const response = await Promise.race([
      call("offer", request({}), historyEnv),
      new Promise<never>((_, reject) => {
        watchdog = setTimeout(() => reject(new Error("Offer waited for stalled recommendation history")), 1200);
      }),
    ]);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { offers: [] });
    assert.deepEqual(catalogCalls, []);
  } finally {
    clearTimeout(watchdog);
  }
});

test("recommendation history is never requested for an unauthenticated or ineligible checkout", async () => {
  let recommendationCalls = 0;
  const { call } = makeHandler(stock, async () => {
    recommendationCalls++;
    return undefined;
  });
  assert.equal((await call("offer", request({}, shopToken([], { key: "unrelated-secret" })), historyEnv)).status, 401);
  assert.equal((await call("offer", request({ referenceId: "unrelated-checkout" }), historyEnv)).status, 400);
  assert.deepEqual(await (await call("offer", request({}, shopToken([alreadyPurchased], { country: null })), historyEnv)).json(), { offers: [] });
  assert.deepEqual(await (await call("offer", request({}, shopToken([])), historyEnv)).json(), { offers: [] });
  assert.equal(recommendationCalls, 0);
});

test("a signed ranked offer binds to the shop and order and can be accepted after history goes offline", async () => {
  let recommendationCalls = 0;
  let historyAvailable = true;
  const { call, setStock, catalogCalls } = makeHandler(stock, async () => {
    recommendationCalls++;
    if (!historyAvailable) throw new Error("Recommendation snapshot unavailable");
    return new Map([[alreadyPurchased, new Map([[extraProduct, 100]])]]);
  });
  const { offers: [offer] } = await (await call("offer", request({}), historyEnv)).json();
  assert.equal(offer.productId, extraProduct);
  const claims = readToken(offer.id, secret);
  assert.equal(claims?.iss, "reef-ops-recommended-offer");
  assert.equal(claims?.shop, env.REEF_OPS_POST_PURCHASE_SHOP);
  assert.equal(claims?.sub, referenceId);
  historyAvailable = false;
  const selection = { offerId: offer.id, variantId: 5001, quantity: 2 };
  const otherShop = "another.myshopify.com";
  const otherOrder = "another-checkout";
  assert.equal((await call("accept", request(selection, shopToken([alreadyPurchased], { domain: otherShop })), {
    ...historyEnv, REEF_OPS_POST_PURCHASE_SHOP: otherShop,
  })).status, 409);
  assert.equal((await call("accept", request({ ...selection, referenceId: otherOrder }, shopToken([alreadyPurchased], { reference: otherOrder })),
    historyEnv)).status, 409);
  assert.equal((await call("accept", request(selection), env)).status, 409);
  const accepted = await call("accept", request(selection), historyEnv);
  assert.equal(accepted.status, 200);
  const { token } = await accepted.json();
  assert.deepEqual(readToken(token, secret)?.changes, [{ type: "add_variant", variantId: 5001, quantity: 2 }]);
  setStock([]);
  assert.equal((await call("accept", request(selection), historyEnv)).status, 409);
  assert.deepEqual(catalogCalls, [[extraProduct], [extraProduct], [extraProduct]]);
  assert.equal(recommendationCalls, 1);
});

test("acceptance signs the selected approved variant and quantity without an extra discount or shipping line", async () => {
  const { call } = makeHandler();
  const { offers: [offer] } = await (await call("offer", request({ purchasedProductIds: [alreadyPurchased] }))).json();
  const accepted = await call("accept", request({ offerId: offer.id, variantId: secondVariant, quantity: 15, price: 0.01 }));
  assert.equal(accepted.status, 200);
  const { token } = await accepted.json();
  const claims = readToken(token, secret);
  assert.equal(claims?.iss, env.REEF_OPS_POST_PURCHASE_CLIENT_ID);
  assert.equal(claims?.sub, referenceId);
  assert.ok(typeof claims?.iat === "number" && claims.iat > started);
  assert.deepEqual(claims?.changes, [{ type: "add_variant", variantId: secondVariant, quantity: 15 }]);
});

test("different variants of one product share a replay identifier while a second product can apply independently", async () => {
  const { call, advance } = makeHandler();
  const { offers: [offer, other] } = await (await call("offer", request({ purchasedProductIds: [alreadyPurchased] }))).json();
  const { token: first } = await (await call("accept", request({ offerId: offer.id, variantId: firstVariant, quantity: 1 }))).json();
  advance(10);
  const { token: duplicate } = await (await call("accept", request({ offerId: offer.id, variantId: secondVariant, quantity: 2 }))).json();
  const { token: second } = await (await call("accept", request({ offerId: other.id, variantId: 4001, quantity: 1 }))).json();
  assert.equal(readToken(first, secret)?.jti, readToken(duplicate, secret)?.jti);
  assert.notEqual(readToken(first, secret)?.jti, readToken(second, secret)?.jti);
  assert.equal(readToken(second, secret)?.sub, referenceId);
});

test("acceptance rejects removed products, sold-out variants, and choices outside the offered product", async () => {
  const { call, setStock } = makeHandler();
  const { offers: [offer] } = await (await call("offer", request({ purchasedProductIds: [alreadyPurchased] }))).json();
  const choose = (variantId: number, quantity: number) => request({ offerId: offer.id, variantId, quantity });
  assert.equal((await call("accept", choose(4001, 1))).status, 409);
  for (const quantity of [0, 1.5, 16]) assert.equal((await call("accept", choose(firstVariant, quantity))).status, 400);
  const revised = { ...env, REEF_OPS_POST_PURCHASE_PRODUCTS: JSON.stringify([secondProduct]) };
  assert.equal((await call("accept", choose(firstVariant, 1), revised)).status, 409);
  setStock([product(firstProduct, [firstVariant])]);
  assert.equal((await call("accept", choose(secondVariant, 1))).status, 409);
  assert.equal((await call("accept", choose(firstVariant, 1))).status, 200);
});

test("tickets from other checkouts, tampered tickets, and expired tickets are refused", async () => {
  const { call, advance } = makeHandler();
  const { offers: [offer] } = await (await call("offer", request({ purchasedProductIds: [alreadyPurchased] }))).json();
  const selection = { offerId: offer.id, variantId: firstVariant, quantity: 1 };
  const otherCheckout = "another-checkout";
  const otherSession = shopToken([], { reference: otherCheckout });
  assert.equal((await call("accept", request({ ...selection, referenceId: otherCheckout }, otherSession))).status, 409);
  assert.equal((await call("accept", request({ ...selection, offerId: offer.id + "a" }))).status, 409);
  advance(300001);
  assert.equal((await call("accept", request(selection))).status, 409);
});

test("auth requires the signed checkout, shop, phase and original order lines", async () => {
  const { call, catalogCalls } = makeHandler();
  assert.equal((await call("offer", request({}))).status, 200);
  assert.equal((await call("offer", request({ referenceId: "another-checkout" }))).status, 400);
  const invalid = [
    shopToken([], { key: "unrelated-secret" }),
    shopToken([], { issuer: "reef-ops-pool-offer" }),
    shopToken([], { domain: "different-shop.myshopify.com" }),
    shopToken([], { phase: "Different" }),
    shopToken([], { time: started - 3660000 }),
    signToken({ iss: "shopify", sub: referenceId, iat: started }, secret),
  ];
  for (const token of invalid) assert.equal((await call("offer", request({}, token))).status, 401);
  assert.equal(catalogCalls.length, 1);
});

test("a pre-payment token cannot sign an add-on and a newly purchased product cannot reuse an offer", async () => {
  const { call, catalogCalls } = makeHandler();
  const { offers: [offer] } = await (await call("offer", request({}))).json();
  const selection = { offerId: offer.id, variantId: firstVariant, quantity: 1 };
  assert.equal((await call("accept", request(selection, shopToken([], { phase: "ShouldRender" })))).status, 401);
  assert.equal((await call("accept", request(selection, shopToken([alreadyPurchased, firstProduct])))).status, 409);
  assert.equal(catalogCalls.length, 1);
});

test("no shipping address means no offer or changeset signed", async () => {
  const { call, catalogCalls } = makeHandler();
  const { offers: [offer] } = await (await call("offer", request({}))).json();
  const noAddress = shopToken([], { country: null });
  assert.deepEqual(await (await call("offer", request({ destinationCountryCode: "US" }, noAddress))).json(), { offers: [] });
  const choice = { offerId: offer.id, variantId: firstVariant, quantity: 1 };
  assert.equal((await call("accept", request(choice, noAddress))).status, 409);
  assert.deepEqual(catalogCalls, [[firstProduct, soldOut, secondProduct, extraProduct]]);
});

test("a disabled or empty pool yields no offer and the routes handle preflight", async () => {
  const { call } = makeHandler();
  for (const disabled of [{ ...env, REEF_OPS_POST_PURCHASE_ENABLED: "false" }, { ...env, REEF_OPS_POST_PURCHASE_PRODUCTS: "[]" }]) {
    assert.deepEqual(await (await call("offer", request({}), disabled)).json(), { offers: [] });
  }
  assert.equal((await call("accept", request({}), { ...env, REEF_OPS_POST_PURCHASE_CLIENT_SECRET: "" })).status, 503);
  assert.equal(preflight().status, 204);
  assert.match(preflight().headers.get("Access-Control-Allow-Headers") ?? "", /Authorization/);
});

test("Corals Anonymous never offers or signs for its box fee or shipping protection", async () => {
  const domain = "corals-anonymous.myshopify.com";
  const serviceProducts = [8216362287330, 9275587821794, 8132094165218];
  let historyCalls = 0;
  const { call, catalogCalls } = makeHandler([
    ...serviceProducts.map(id => product(id, [id + 1])), ...stock,
  ], async () => {
    historyCalls++;
    return new Map([
      [alreadyPurchased, new Map([[firstProduct, 8], ...serviceProducts.map(id => [id, 80] as const)])],
      [serviceProducts[0], new Map([[extraProduct, 800]])],
    ]);
  });
  const pool = JSON.stringify([...serviceProducts, firstProduct]);
  const configured = { ...env, REEF_OPS_POST_PURCHASE_SHOP: domain, REEF_OPS_POST_PURCHASE_PRODUCTS: pool };
  const token = shopToken([], { domain });
  const { offers } = await (await call("offer", request({}, token), configured)).json();
  assert.deepEqual(offers.map((offer: CatalogProduct) => offer.productId), [firstProduct]);

  for (const productId of serviceProducts) {
    const offerId = signToken({ iss: "reef-ops-pool-offer", sub: referenceId, productId, expiresAt: started + 300000 }, secret);
    assert.equal((await call("accept", request({ offerId, variantId: productId + 1, quantity: 1 }, token), configured)).status, 409);
  }
  const dynamic = { ...historyEnv, REEF_OPS_POST_PURCHASE_SHOP: domain };
  const customer = shopToken([alreadyPurchased, serviceProducts[0]], { domain });
  const history = await (await call("offer", request({}, customer), dynamic)).json();
  assert.deepEqual(history.offers.map((offer: CatalogProduct) => offer.productId), [firstProduct]);
  assert.deepEqual(await (await call("offer", request({}, shopToken(serviceProducts, { domain })), dynamic)).json(), { offers: [] });
  assert.equal(historyCalls, 1);

  for (const productId of serviceProducts) {
    const offerId = signToken({ iss: "reef-ops-recommended-offer", sub: referenceId, shop: domain, productId,
      expiresAt: started + 300000 }, secret);
    assert.equal((await call("accept", request({ offerId, variantId: productId + 1, quantity: 1 }, customer), dynamic)).status, 409);
  }
  assert.deepEqual(catalogCalls, [[firstProduct], [firstProduct]]);

  const other = await call("offer", request({}), { ...env, REEF_OPS_POST_PURCHASE_PRODUCTS: pool });
  assert.deepEqual((await other.json()).offers.map((offer: CatalogProduct) => offer.productId), serviceProducts.slice(0, 2));
});

test("catalog errors skip offers and an offer expiring during lookup is not signed", async () => {
  const time = started + 1000;
  const failed = () => Promise.reject(new Error("Catalog unavailable"));
  const options = { env, now: () => time, catalog: failed, settings: async () => ({ paused: false }) };
  assert.deepEqual(await (await handlePostPurchase(request({}), "offer", options)).json(), { offers: [] });

  const { call } = makeHandler();
  const { offers: [offer] } = await (await call("offer", request({}))).json();
  const choice = () => request({ offerId: offer.id, variantId: firstVariant, quantity: 1 });
  assert.equal((await handlePostPurchase(choice(), "accept", options)).status, 409);

  let now = offer.expiresAt - 10;
  const expires = await handlePostPurchase(choice(), "accept", { env, now: () => now,
    catalog: async () => {
      now = offer.expiresAt;
      return stock;
    },
  });
  assert.equal(expires.status, 409);
});

test("catalog includes all available pages in the buyer's market and omits incomplete products", async (t) => {
  const variant = (id: number, flags = {}) => ({ id: `gid://shopify/ProductVariant/${id}`, title: `Variant ${id}`,
    availableForSale: true, currentlyNotInStock: false, requiresComponents: false, image: null,
    ...flags,
  });
  const page = (nodes: object[], endCursor: string | null = null) => ({ nodes,
    pageInfo: { hasNextPage: endCursor !== null, endCursor },
  });
  const makeNode = (id: string, variants: object, flags = {}) => ({ id, title: id,
    onlineStoreUrl: "https://reef.test/product", requiresSellingPlan: false, isGiftCard: false,
    featuredImage: null, variants, ...flags,
  });
  const next = "next-page";
  const initialPrice = { amount: "34.99", currencyCode: "CAD" };
  const nextPrice = { amount: "19.99", currencyCode: "CAD" };
  const compareAtPrice = { amount: "24.99", currencyCode: "CAD" };
  const selectedOptions = [{ name: "Size", value: "Large" }, { name: "Color", value: "Blue" }];
  const featuredImage = { url: "https://cdn.shopify.com/main.jpg", altText: "Front of coral" };
  const detailImage = { url: "https://cdn.shopify.com/detail.jpg", altText: "Detailed coral texture" };
  let sameCursor = false;
  const fetchMock = t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const { query, variables } = JSON.parse(String(init.body));
    assert.match(query, /@inContext\(country: \$country\)/);
    assert.match(query, /\bprice\s*\{\s*amount\s+currencyCode\s*\}/);
    assert.equal(variables.country, "CA");
    assert.equal(init.redirect, "error");
    if (variables.after) {
      assert.equal(variables.after, next);
      return Response.json({ data: { node: { variants: page(
        [variant(firstVariant, { price: initialPrice }), variant(secondVariant, { price: nextPrice, compareAtPrice, selectedOptions })], sameCursor ? next : null,
      ) } } });
    }
    const [stocked, outOfStock, hidden, giftCard] = variables.ids;
    return Response.json({ data: { nodes: [
      makeNode(stocked, page([variant(firstVariant, { price: initialPrice }), variant(2003, { requiresComponents: true })], next), {
        featuredImage, images: { nodes: [featuredImage, detailImage, { url: "http://example.com/insecure.jpg", altText: null }] },
      }),
      makeNode(outOfStock, page([variant(3001, { currentlyNotInStock: true })])),
      makeNode(hidden, page([variant(4001)]), { onlineStoreUrl: null }),
      makeNode(giftCard, page([variant(5001)]), { isGiftCard: true }),
    ] } });
  });
  const products = [firstProduct, soldOut, secondProduct, extraProduct, firstProduct];
  const result = await loadApprovedProducts("reef-test.myshopify.com", products, "CA");
  assert.deepEqual(result.map(item => item.productId), [firstProduct]);
  assert.deepEqual(result[0].variants.map(item => item.variantId), [firstVariant, secondVariant]);
  assert.deepEqual(result[0].variants.map(item => item.price), [initialPrice, nextPrice]);
  assert.deepEqual(result[0].variants[1].compareAtPrice, compareAtPrice);
  assert.deepEqual(result[0].variants[1].selectedOptions, selectedOptions);
  assert.deepEqual(result[0].images, [
    { url: featuredImage.url, alt: featuredImage.altText }, { url: detailImage.url, alt: detailImage.altText },
  ]);
  sameCursor = true;
  assert.deepEqual(await loadApprovedProducts("reef-test.myshopify.com", products, "CA"), []);
  assert.deepEqual(await loadApprovedProducts("reef-test.myshopify.com.invalid", products, "CA"), []);
  assert.equal(fetchMock.mock.callCount(), 4);
});
