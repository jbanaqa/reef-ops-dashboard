import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { inspectReefmasCards, readReefmasCard } from "../lib/reefmas/card-check";
import { coralsShop } from "../lib/reefmas/program";

const shop = { myshopifyDomain: coralsShop, currencyCode: "USD" };
const reward = {
  orderId: "gid://shopify/Order/101", customerId: "gid://shopify/Customer/7771234567890123456",
  amountCents: 5000,
};
const history = { ...reward, createdAt: new Date("2026-12-15T16:00:00Z"), orderName: "#123", knownIds: [] };
const details = { ...reward, giftCardId: "gid://shopify/GiftCard/47", lastCharacters: "BC45" };
const usd = (amount: string) => ({ amount, currencyCode: "USD" });
const issued = {
  id: details.giftCardId, customer: { id: reward.customerId }, initialValue: usd("50.0"),
  note: "Reefmas 2026 | " + reward.orderId, order: null,
  templateSuffix: "reefmas-2026",
  recipientAttributes: null, balance: usd("50.00"), enabled: true, expiresOn: null, lastCharacters: "bc45",
};
const manual = {
  id: issued.id, customer: issued.customer, initialValue: issued.initialValue,
  note: null, order: null, createdAt: history.createdAt.toISOString(),
};
function page(nodes: unknown[], endCursor: string | null = null) {
  return { shop, giftCards: { nodes, pageInfo: { hasNextPage: endCursor !== null, endCursor } } };
}

function mockShopify(t: TestContext) {
  const calls: { query: string; variables: Record<string, unknown> }[] = [];
  const fixture = {
    data: page([]) as unknown,
    respond: (): Response | undefined => undefined,
  };
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/oauth/access_token")) return Response.json({ access_token: "synthetic" });
    calls.push(JSON.parse(String(init.body)));
    return fixture.respond() ?? Response.json({ data: fixture.data });
  });
  for (const [key, value] of Object.entries({
    SHOPIFY_SHOP_DOMAIN: coralsShop, SHOPIFY_CLIENT_ID: "card-check-test", SHOPIFY_CLIENT_SECRET: "synthetic",
  })) {
    const before = process.env[key];
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
    process.env[key] = value;
  }
  t.after(() => {
    for (const { query } of calls) {
      assert.match(query, /^query /);
      assert.doesNotMatch(query, /mutation|giftCardCode|maskedCode|\bcode\b|\bemail\b/i);
    }
  });
  return { fixture, calls };
}

test("scans only the customer's numeric ID, paging past a possible manual reward to an exact match", async t => {
  const { fixture, calls } = mockShopify(t);
  fixture.respond = () => Response.json({ data: calls.length === 1 ? page([manual], "next")
    : page([{ ...manual, id: "gid://shopify/GiftCard/48", note: issued.note }]) });
  assert.equal(await inspectReefmasCards(history), "existing");
  assert.deepEqual(calls.map(call => call.variables), [
    { query: "customer_id:7771234567890123456", after: null },
    { query: "customer_id:7771234567890123456", after: "next" },
  ]);
  assert.match(calls[0].query, /giftCards\(first: 100, query: \$query, after: \$after\)/);
});

test("exact and legacy order markers prevent duplicate rewards even if the order was renamed", async t => {
  const { fixture } = mockShopify(t);
  const renamed = { ...history, orderName: "#456", knownIds: [manual.id] };
  for (const suffix of ["", " | REEF50-001"]) {
    fixture.data = page([{ ...manual, note: issued.note + suffix }]);
    assert.equal(await inspectReefmasCards(renamed), "existing");
    assert.equal(await inspectReefmasCards({ ...renamed, amountCents: 10000 }), "ambiguous");
    fixture.data = page([{ ...manual, note: issued.note + "0" + suffix }]);
    assert.equal(await inspectReefmasCards(renamed), "clear");
  }
});

test("manual notes need a bounded order number, including custom literal order names", async t => {
  const { fixture } = mockShopify(t);
  const old = { ...manual, createdAt: "2026-12-15T15:59:59Z" };
  for (const note of ["#123", "Order#123.", "Reefmas for 123!", issued.note]) {
    fixture.data = page([{ ...old, note }]);
    assert.equal(await inspectReefmasCards(history), "existing");
  }
  for (const note of ["#1230", "#0123", "#123X", "label REEF100-123", "$123.00", "gid://shopify/Order/123"]) {
    fixture.data = page([{ ...old, note }]);
    assert.equal(await inspectReefmasCards(history), "clear");
  }
  fixture.data = page([{ ...old, note: "For CA[42]." }]);
  assert.equal(await inspectReefmasCards({ ...history, orderName: "CA[42]" }), "existing");
  fixture.data = page([{ ...old, note: "#123", initialValue: usd("100.00") }]);
  assert.equal(await inspectReefmasCards(history), "ambiguous");
});

test("either untracked tier since order creation needs review even without a note", async t => {
  const { fixture } = mockShopify(t);
  assert.equal(await inspectReefmasCards(history), "clear");
  fixture.data = page([manual]);
  assert.equal(await inspectReefmasCards(history), "ambiguous");
  assert.equal(await inspectReefmasCards({ ...history, knownIds: [manual.id] }), "clear");
  fixture.data = page([{ ...manual, initialValue: usd("100"), createdAt: "2026-12-16T02:00:00Z" }]);
  assert.equal(await inspectReefmasCards(history), "ambiguous");
  fixture.data = page([{ ...manual, initialValue: usd("50.01") }]);
  assert.equal(await inspectReefmasCards(history), "clear");
  fixture.data = page([{ ...manual, order: { id: "gid://shopify/Order/888" } }]);
  assert.equal(await inspectReefmasCards(history), "clear");
  fixture.data = page([{ ...manual, note: issued.note }]);
  assert.equal(await inspectReefmasCards({ ...history, knownIds: [manual.id] }), "existing");
});

test("bad inputs and wrong store never reach customer or card lookup", async t => {
  const { calls } = mockShopify(t);
  for (const patch of [{ customerId: reward.customerId + " OR *" }, { orderId: "101" },
    { orderId: reward.orderId + " | extra" }, { amountCents: 5001 }]) {
    assert.equal(await inspectReefmasCards({ ...history, ...patch }), "ambiguous");
    assert.equal(await readReefmasCard({ ...details, ...patch }), false);
  }
  for (const patch of [{ orderName: " " }, { createdAt: new Date(NaN) }, { knownIds: ["47"] }])
    assert.equal(await inspectReefmasCards({ ...history, ...patch }), "ambiguous");
  for (const patch of [{ giftCardId: reward.customerId }, { lastCharacters: "" }])
    assert.equal(await readReefmasCard({ ...details, ...patch }), false);
  process.env.SHOPIFY_SHOP_DOMAIN = "not-corals.myshopify.com";
  await assert.rejects(inspectReefmasCards(history), /Could not verify/);
  await assert.rejects(readReefmasCard(details), /Could not verify/);
  assert.equal(calls.length, 0);
});

test("incomplete pages, repeated cursors, malformed cards and mismatched owners never clear an order", async t => {
  const { fixture } = mockShopify(t);
  for (const data of [null, { shop }, { ...page([]), shop: { ...shop, currencyCode: "CAD" } },
    { shop, giftCards: { nodes: [] } }, page([], "cursor"), page([manual], ""),
    page([{ ...manual, customer: null }]), page([{ ...manual, customer: { id: "gid://shopify/Customer/2" } }]),
    page([{ ...manual, initialValue: usd("50junk") }]), page([{ ...manual, createdAt: "yesterday" }]),
    page([{ ...manual, id: "invalid" }]), page([manual, manual])]) {
    fixture.data = data;
    await assert.rejects(inspectReefmasCards(history), /Could not verify/);
  }
  let id = 0;
  fixture.respond = () => Response.json({ data: page([{ ...manual, id: "gid://shopify/GiftCard/" + (++id) }], "same") });
  await assert.rejects(inspectReefmasCards(history), /Could not verify/);
  assert.equal(id, 2);
});

test("delivery requires the exact intact card issued solely to the same customer", async t => {
  const { fixture, calls } = mockShopify(t);
  fixture.data = { shop, giftCard: issued };
  assert.equal(await readReefmasCard(details), "reefmas-2026");
  assert.deepEqual(calls[0].variables, { id: issued.id });
  assert.match(calls[0].query, /templateSuffix/);
  assert.match(calls[0].query, /recipientAttributes \{ __typename \}/);
  const higher = { ...details, amountCents: 10000 };
  fixture.data = { shop, giftCard: { ...issued, templateSuffix: "reefmas-2026-shop", initialValue: usd("100"), balance: usd("100.00") } };
  assert.equal(await readReefmasCard(higher), "reefmas-2026-shop");
  for (const patch of [{ id: issued.id + "7" }, { customer: null }, { customer: { id: reward.customerId + "1" } },
    { initialValue: usd("50.001") }, { initialValue: { amount: "50", currencyCode: "CAD" } },
    { balance: usd("49.99") }, { note: issued.note + "." }, { note: "#123" }, { expiresOn: "2027-01-01" },
    { note: issued.note + "0" }, { note: issued.note + " | REEF50-001" },
    { templateSuffix: undefined }, { templateSuffix: null }, { templateSuffix: "other" },
    { enabled: false }, { lastCharacters: "BB45" }, { order: { id: reward.orderId } },
    { recipientAttributes: {} }, { recipientAttributes: undefined }]) {
    fixture.data = { shop, giftCard: { ...issued, ...patch } };
    assert.equal(await readReefmasCard(details), false);
  }
  fixture.data = { shop, giftCard: null };
  assert.equal(await readReefmasCard(details), false);
  fixture.data = { shop: { ...shop, myshopifyDomain: "another.myshopify.com" }, giftCard: issued };
  await assert.rejects(readReefmasCard(details), /Could not verify/);
});

test("transport and GraphQL failures remain retryable without exposing sensitive response details", async t => {
  const { fixture } = mockShopify(t);
  for (const respond of [() => { throw new Error("private"); },
    () => Response.json({ errors: [{ message: "private", extensions: { code: "private" } }] })]) {
    fixture.respond = respond;
    for (const action of [() => inspectReefmasCards(history), () => readReefmasCard(details)]) {
      await assert.rejects(action(), (error: Error) => {
        assert.match(error.message, /^Could not verify (the )?Shopify gift card( history)?\.$/);
        assert.equal(error.cause, undefined);
        assert.deepEqual(Object.keys(error), []);
        return true;
      });
    }
  }
});
