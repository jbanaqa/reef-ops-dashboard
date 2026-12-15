import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { createReefmasCard, readReefmasAccess, type ReefmasCardRequest } from "../lib/reefmas/gift-card";
import { coralsShop } from "../lib/reefmas/program";

const request: ReefmasCardRequest = {
  orderId: "gid://shopify/Order/101", customerId: "gid://shopify/Customer/7",
  amountCents: 5000, code: "REEF50A123B456C789", templateSuffix: "reefmas-2026",
};
const giftCardId = "gid://shopify/GiftCard/123";
function cardFor(row = request) {
  return {
    id: giftCardId, customer: { id: row.customerId }, enabled: true, expiresOn: null,
    initialValue: { currencyCode: "USD", amount: String(row.amountCents / 100) },
    note: "Reefmas 2026 | " + row.orderId,
    lastCharacters: row.code.slice(-4).toLowerCase(), templateSuffix: row.templateSuffix,
  };
}

function mockShopify(t: TestContext) {
  const queries: string[] = [];
  const mutations: { query: string; variables: Record<string, unknown> }[] = [];
  const fixture = {
    shop: coralsShop, currency: "USD", scopes: ["write_gift_cards", "write_customers"],
    access: (): Response | undefined => undefined,
    create: () => Response.json({ data: { giftCardCreate: { giftCard: cardFor(), userErrors: [] } } }),
  };
  // Replace the transport before installing any test credentials.
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/oauth/access_token")) return Response.json({ access_token: "synthetic", expires_in: 3600 });
    const { query, variables } = JSON.parse(String(init.body));
    if (query.startsWith("mutation")) {
      mutations.push({ query, variables });
      return fixture.create();
    }
    queries.push(query);
    return fixture.access() ?? Response.json({ data: {
      shop: { myshopifyDomain: fixture.shop, currencyCode: fixture.currency },
      currentAppInstallation: { accessScopes: fixture.scopes.map(handle => ({ handle })) },
    } });
  });
  for (const [key, value] of Object.entries({
    SHOPIFY_SHOP_DOMAIN: coralsShop, SHOPIFY_CLIENT_ID: "reefmas-test", SHOPIFY_CLIENT_SECRET: "synthetic",
    REEFMAS_ISSUANCE_ENABLED: "true", REEFMAS_NOTIFICATIONS_ENABLED: "true",
  })) {
    const before = process.env[key];
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
    process.env[key] = value;
  }
  return { fixture, queries, mutations };
}

const rejected = (row = request) => assert.rejects(createReefmasCard(row), (error: Error) => {
  assert.equal(error.message, "Reefmas gift card creation could not be confirmed.");
  assert.equal(error.cause, undefined);
  assert.deepEqual(Object.keys(error), []);
  return true;
});

test("read-only preflight reports actual app access even while issuance is disabled", async t => {
  const { fixture, queries, mutations } = mockShopify(t);
  delete process.env.REEFMAS_ISSUANCE_ENABLED;
  const expected = { shop: coralsShop, currency: "USD", canRead: true, canIssue: true };
  assert.deepEqual(await readReefmasAccess(), expected);
  fixture.scopes = ["read_gift_cards", "write_customers"];
  assert.deepEqual(await readReefmasAccess(), { ...expected, canIssue: false });
  fixture.scopes = ["write_gift_cards", "read_customers"];
  assert.deepEqual(await readReefmasAccess(), { ...expected, canIssue: false });
  fixture.scopes = ["write_customers"];
  assert.deepEqual(await readReefmasAccess(), { ...expected, canIssue: false, canRead: false });
  assert.equal(queries.length, 4);
  for (const query of queries) {
    assert.match(query, /currentAppInstallation/);
    assert.match(query, /myshopifyDomain currencyCode/);
    assert.doesNotMatch(query, /mutation/);
  }
  assert.equal(mutations.length, 0);
});

test("direct issuance fails closed for flags, shop identity, USD and runtime scopes", async t => {
  const { fixture, queries, mutations } = mockShopify(t);
  delete process.env.REEFMAS_ISSUANCE_ENABLED;
  await rejected();
  for (const flag of ["false", "1", "True", "true "]) {
    process.env.REEFMAS_ISSUANCE_ENABLED = flag;
    await rejected();
  }
  process.env.REEFMAS_ISSUANCE_ENABLED = "true";
  delete process.env.REEFMAS_NOTIFICATIONS_ENABLED;
  await rejected();
  process.env.REEFMAS_NOTIFICATIONS_ENABLED = "false";
  await rejected();
  process.env.REEFMAS_NOTIFICATIONS_ENABLED = "true";
  process.env.SHOPIFY_SHOP_DOMAIN = "other.myshopify.com";
  await rejected();
  assert.equal(queries.length, 0);
  process.env.SHOPIFY_SHOP_DOMAIN = coralsShop;
  fixture.shop = "other.myshopify.com";
  await rejected();
  fixture.shop = coralsShop;
  fixture.currency = "CAD";
  await rejected();
  fixture.currency = "USD";
  for (const scopes of [[], ["read_gift_cards", "write_customers"], ["write_gift_cards", "read_customers"]]) {
    fixture.scopes = scopes;
    await rejected();
  }
  fixture.scopes = ["write_gift_cards", "write_customers"];
  fixture.access = () => { delete process.env.REEFMAS_ISSUANCE_ENABLED; return undefined; };
  await rejected();
  assert.equal(mutations.length, 0);
});

test("invalid IDs, tier and secret code fail before accessing Shopify", async t => {
  const { queries, mutations } = mockShopify(t);
  for (const override of [
    { orderId: request.customerId }, { customerId: "" }, { orderId: request.orderId + " | extra" },
    { amountCents: 10000 as const }, { code: "REEF100A123B456C789" },
    { code: "REEF50-001" }, { code: request.code.toLowerCase() }, { code: "SIXSIX50A123B456C789" },
    { code: "A50SHORT" }, { code: "REEF50A123B456C78!" },
  ]) await rejected({ ...request, ...override });
  await rejected({ ...request, templateSuffix: "birthday" } as unknown as ReefmasCardRequest);
  assert.equal(queries.length, 0);
  assert.equal(mutations.length, 0);
});

test("both tiers issue only to the owner and return a verified, redacted confirmation", async t => {
  const { fixture, queries, mutations } = mockShopify(t);
  const second: ReefmasCardRequest = {
    ...request, orderId: "gid://shopify/Order/112233445566778899", amountCents: 10000, code: "TAYLO100A123B456C789",
    templateSuffix: "reefmas-2026-shop",
  };
  for (const row of [request, second]) {
    const card = cardFor(row);
    if (row === second) card.initialValue.amount = "100.00";
    fixture.create = () => Response.json({ data: { giftCardCreate: {
      userErrors: [], giftCard: card, giftCardCode: row.code,
    } } });
    assert.deepEqual(await createReefmasCard(row), {
      giftCardId, currency: "USD", customerId: row.customerId, amountCents: row.amountCents, lastCharacters: "C789",
    });
    const { query, variables } = mutations[mutations.length - 1];
    assert.doesNotMatch(query, /giftCardCode|recipientAttributes|sendNotification|giftCardSend/);
    assert.match(query, /templateSuffix/);
    assert.equal(query.includes(row.code), false);
    assert.deepEqual(variables, { input: {
      customerId: row.customerId, note: card.note, code: row.code, templateSuffix: row.templateSuffix,
      initialAmount: { amount: row === second ? "100.00" : "50.00", currencyCode: "USD" },
    } });
  }
  assert.equal(queries.length, 2);
  assert.equal(mutations.length, 2);
});

test("never accept a partial result, a different card or an unverified amount or owner", async t => {
  const { fixture, mutations } = mockShopify(t);
  const overrides = [
    { id: request.orderId }, { customer: null }, { customer: { id: "gid://shopify/Customer/42" } },
    { enabled: false }, { expiresOn: "2027-01-01" }, { note: "Other reward" },
    { templateSuffix: "reefmas-2026-shop" }, { templateSuffix: "birthday" }, { templateSuffix: null },
    { note: cardFor().note + "0" }, { note: cardFor().note + " | REEF50-001" },
    { lastCharacters: "0000" }, { lastCharacters: request.code }, { initialValue: null },
    { initialValue: { amount: "50", currencyCode: "CAD" } },
    ...["50.001", "50e0", "100", "50.00x"].map(amount => ({ initialValue: { amount, currencyCode: "USD" } })),
  ];
  for (const fields of overrides) {
    fixture.create = () => Response.json({ data: { giftCardCreate: {
      userErrors: [], giftCard: { ...cardFor(), ...fields },
    } } });
    await rejected();
  }
  assert.equal(mutations.length, overrides.length);
});

test("provider errors and lost responses expose no raw error or cause, no duplicate attempt", async t => {
  const { fixture, mutations } = mockShopify(t);
  fixture.access = () => { throw new Error(request.code); };
  await assert.rejects(readReefmasAccess(), { message: "Could not verify Shopify gift card access." });
  await rejected();
  assert.equal(mutations.length, 0);
  fixture.access = () => undefined;
  const failures = [
    () => { throw new Error(request.code); },
    () => Response.json({ errors: [{ message: request.code, extensions: { code: request.code } }] }),
    () => new Response(request.code, { status: 502 }),
    () => Response.json({ data: { giftCardCreate: null } }),
    () => Response.json({ data: { giftCardCreate: { giftCard: cardFor() } } }),
    () => Response.json({ data: { giftCardCreate: { giftCard: cardFor(), userErrors: [{ message: request.code }] } } }),
  ];
  for (const failure of failures) {
    fixture.create = failure;
    await rejected();
  }
  assert.equal(mutations.length, failures.length);
});
