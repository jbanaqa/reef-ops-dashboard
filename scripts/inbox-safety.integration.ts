import assert from "node:assert/strict";
import test from "node:test";
import type { PrismaClient } from "../app/generated/prisma/client";
import type { Tx } from "../lib/marketing/store";

type Context = { prisma: PrismaClient; store: typeof import("../lib/marketing/store") };
const split = "Identity conflict: email and Shopify customer belong to different profiles. No consent was transferred.";
const review = "Identity change requires review; consent cannot move to another address.";
const reconcile = "Identity conflict: reconcile profiles before retrying. No consent was transferred.";

export function registerInboxSafetyTests(context: () => Context) {
  test("inbox safety isolates all owners of a Shopify conflict and rechecks new arrivals before delivery", async () => {
    const { prisma, store } = context();
    const { shopifyHold, assertShopifyTestAllowed } = await import("../lib/marketing/inbox-safety");
    const shop = store.shop(), other = "inbox-other.myshopify.com";
    const keys = ["guard-order", "guard-new", "guard-other"];
    const owners = [
      { shop, email: "guard-shopify@example.com", shopifyId: "42001" },
      { shop, email: "guard-nested@example.com", shopifyId: "42002" },
      { shop, email: "guard-outer@example.com", shopifyId: "42003" },
      { shop, email: "guard-phone@example.com", phone: "+15550001004" },
      { shop, email: "guard-phone2@example.com", phone: "+15550001005" },
      { shop, email: "guard-unrelated@example.com", shopifyId: "42006" },
      { shop: other, email: "guard-unrelated@example.com", shopifyId: "42001" },
    ];
    const where = { shop: { in: [shop, other] }, email: { in: owners.map(p => p.email) } };
    try {
      await prisma.marketingProfile.createMany({ data: owners });
      const profiles = await prisma.marketingProfile.findMany({ where: { ...where, shop }, orderBy: { email: "asc" } });
      const unrelated = profiles.find(p => p.shopifyId === "42006")!;
      await prisma.marketingWebhookInbox.createMany({ data: [
        { shop: other, key: keys[2], topic: "customers/update", payload: {} },
        { shop, key: keys[0], topic: "orders/updated", status: "FAILED", attempts: 10, error: split,
          payload: {
            id: 42006, email: " Guard-OUTER@Example.com ", phone: "+1 (555) 000-1004",
            customer: { id: "gid://shopify/Customer/42001", email: "GUARD-NESTED@example.com", phone: "+15550001005" },
          } },
      ] });
      assert.equal(await shopifyHold(prisma), null);
      assert.equal(await shopifyHold(prisma, unrelated), null, "order ID is not a customer ID");
      assert.equal(await shopifyHold(prisma, { email: unrelated.email }), null, "other store cannot link an owner");
      await assertShopifyTestAllowed(prisma, { email: unrelated.email });
      await assert.rejects(assertShopifyTestAllowed(prisma, { email: "guard-shopify@example.com" }), /identity conflict/);
      for (const p of profiles.filter(p => p.id !== unrelated.id)) {
        assert.equal(await shopifyHold(prisma, p), "recipient");
        assert.equal(await shopifyHold(prisma, { id: p.id }), "recipient");
        assert.equal(await shopifyHold(prisma, { email: p.email }), "recipient");
      }
      await prisma.marketingWebhookInbox.create({ data: {
        shop, key: keys[1], topic: "customers_email_marketing_consent/update",
        payload: { customer_id: 42001, email_address: "guard-nested@example.com" },
      } });
      assert.equal(await prisma.$transaction(tx => shopifyHold(tx, unrelated)), "global");
      await assert.rejects(assertShopifyTestAllowed(prisma, unrelated), /outstanding Shopify events/);
      await prisma.marketingWebhookInbox.updateMany({ where: { shop, key: { in: keys } }, data: { status: "DONE" } });
      assert.equal(await shopifyHold(prisma, { shopifyId: "42001" }), null);
      assert.deepEqual(await prisma.marketingProfile.findMany({ where: { ...where, shop }, orderBy: { email: "asc" } }), profiles);
    } finally {
      await prisma.marketingWebhookInbox.deleteMany({ where: { shop: { in: [shop, other] }, key: { in: keys } } });
      await prisma.marketingProfile.deleteMany({ where });
    }
  });

  test("inbox safety scopes hydrated tag and consent identities, including retry waits and legacy customer events", async () => {
    const { prisma, store } = context();
    const { shopifyHold } = await import("../lib/marketing/inbox-safety");
    const shop = store.shop(), key = "guard-hydration", paired = "guard-customer";
    const conflict = { shop, status: "PENDING", attempts: 3, error: review };
    const hints = { shopifyId: "44001", email: "hydrated@example.com", phone: "+15551234567" };
    try {
      const row = await prisma.marketingWebhookInbox.create({ data: {
        ...conflict, key, topic: "customer.tags_added", payload: { customerId: "gid://shopify/Customer/44001" },
      } });
      assert.equal(await shopifyHold(prisma), "global", "a tag delta alone omits the second owner");
      await prisma.marketingWebhookInbox.create({ data: {
        ...conflict, key: paired, topic: "customers/create", payload: { id: 44001, email: hints.email },
      } });
      assert.equal(await shopifyHold(prisma), null);
      assert.equal(await shopifyHold(prisma, { email: hints.email }), "recipient");
      assert.equal(await shopifyHold(prisma, { shopifyId: "44001" }), "recipient");
      await prisma.marketingWebhookInbox.deleteMany({ where: { shop, key: paired } });
      for (const topic of ["customers/tags_removed", "customers_marketing_consent/update"]) {
        await prisma.marketingWebhookInbox.update({ where: { id: row.id }, data: {
          topic, payload: { customer_id: 44001, __reefOpsIdentity: hints },
        } });
        assert.equal(await shopifyHold(prisma, { email: "Hydrated@EXAMPLE.com" }), "recipient");
        assert.equal(await shopifyHold(prisma, { phone: "+1 (555) 123-4567" }), "recipient");
        assert.equal(await shopifyHold(prisma, { shopifyId: "gid://shopify/Customer/44001" }), "recipient");
        assert.equal(await shopifyHold(prisma, { email: "no-match@example.com" }), null);
      }
      await prisma.marketingWebhookInbox.update({ where: { id: row.id }, data: {
        topic: "checkouts/update", error: reconcile,
        payload: { id: "44100", email: hints.email, customer: { phone: hints.phone } },
      } });
      assert.equal(await shopifyHold(prisma, { shopifyId: "44100" }), null);
      assert.equal(await shopifyHold(prisma, { phone: hints.phone }), "recipient");
    } finally {
      await prisma.marketingWebhookInbox.deleteMany({ where: { shop, key: { in: [key, paired] } } });
    }
  });

  test("inbox safety fails closed on unsafe events, missing identifiers and read failures", async () => {
    const { prisma, store } = context();
    const { shopifyHold } = await import("../lib/marketing/inbox-safety");
    const shop = store.shop(), key = "guard-unsafe";
    const base = { topic: "orders/create", status: "FAILED", error: split, payload: { customer: { id: 45001, email: "x@example.com" } } };
    const row = await prisma.marketingWebhookInbox.create({ data: { shop, key, ...base } });
    try {
      for (const change of [
        { status: "PROCESSING" }, { error: "Identity conflict: network unavailable" }, { error: null },
        { topic: "unknown/update" }, { payload: {} }, { payload: { id: 45001, email: "x@example.com" } },
        { payload: { customer: { email: "oops", id: 45001 } } },
        { topic: "customer.tags_removed", payload: { __reefOpsIdentity: { shopifyId: "45001", email: "x@example.com" } } },
        { topic: "customers_email_marketing_consent/update", payload: { customer_id: 45001, email_address: "x@example.com" } },
      ]) {
        await prisma.marketingWebhookInbox.update({ where: { id: row.id }, data: { ...base, ...change } });
        assert.equal(await shopifyHold(prisma, { email: "somebody-else@example.com" }), "global");
      }
      assert.equal(await shopifyHold({ $queryRaw: async () => { throw new Error("unavailable"); } } as unknown as Tx), "global");
      assert.equal(await shopifyHold({ marketingWebhookInbox: { count: async () => 2 } } as unknown as Tx), "global");
    } finally {
      await prisma.marketingWebhookInbox.delete({ where: { id: row.id } });
    }
  });
}
