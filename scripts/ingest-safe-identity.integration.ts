import test from "node:test";
import assert from "node:assert/strict";
import type { Context } from "./cart-launch.integration";
import { defaultContent } from "../lib/marketing/rules";

async function fixture({ prisma, store, ingest, worker }: Context, name: string) {
  const { cartCheckoutKey } = await import("../lib/marketing/cart");
  const shop = store.shop();
  const phone = "+15555550101";
  const email = "order-contact@example.com";
  const account = await prisma.marketingProfile.create({ data: { shop, shopifyId: "10001", phone, name: "Account" } });
  const contact = await prisma.marketingProfile.create({ data: {
    shop, email, name: "Contact",
    consents: { create: { channel: "EMAIL", status: "SUBSCRIBED", source: "fixture", occurredAt: new Date() } },
  } });
  const ids = [account.id, contact.id];
  const orderAt = new Date(Date.now() - 600000);
  const order = {
    id: "90001", email, phone, checkout_token: "checkout-" + name, total_price: "124.00", currency: "USD",
    created_at: orderAt.toISOString(), updated_at: new Date(Date.now() - 120000).toISOString(),
    customer: { id: "gid://shopify/Customer/10001", phone: "+1 (555) 555-0101", first_name: "Do not import" },
  };
  const roots = ids.map(id => cartCheckoutKey(id, order.checkout_token));
  const profiles = () => prisma.marketingProfile.findMany({
    where: { shop }, orderBy: { id: "asc" },
    select: { id: true, email: true, phone: true, shopifyId: true, name: true, tags: true, lists: true, consents: true },
  });
  const before = await profiles();
  const message = (profileId: string, key: string, triggerAt: Date, flowKey = "abandoned-cart") =>
    prisma.marketingMessage.create({ data: { shop, key, profileId, triggerAt, flowKey,
      channel: "EMAIL", subject: "Fixture", dueAt: triggerAt, content: {} } });
  const statuses = async () => (await prisma.marketingMessage.findMany({ where: { shop } }))
    .reduce<Record<string, string>>((byKey, row) => ({ ...byKey, [row.key]: row.status }), {});
  const orders = () => prisma.marketingEvent.findMany({ where: { shop, type: "ORDER" } });
  return { prisma, store, ingest, worker, shop, phone, email, account, contact, ids, orderAt, order, roots,
    profiles, before, message, statuses, orders };
}

type Harness = Awaited<ReturnType<typeof fixture>>;

/** Exercise the real claim and handoff transactions, with no outbound calls. */
async function simulatedDelivery(h: Harness, work: (api: {
  delivered: string[];
  queue: (profileId: string, key: string, dueAt: Date, status?: string) => Promise<string>;
  conflict: () => Promise<void>;
  onClaim: (callback: () => Promise<void>) => void;
}) => Promise<void>) {
  const { resendProvider } = await import("../lib/marketing/delivery");
  const oldFetch = globalThis.fetch, oldSend = resendProvider.send;
  const delivered: string[] = [], unexpected: string[] = [];
  let afterClaim: (() => Promise<void>) | undefined;
  globalThis.fetch = async (input, init) => {
    if (String(input) !== "https://api.resend.com/emails") {
      unexpected.push(String(input));
      throw new Error("External request blocked");
    }
    const body = JSON.parse(String(init?.body));
    delivered.push(...body.to);
    return Response.json({ id: "simulated-" + h.shop + "-" + delivered.length });
  };
  resendProvider.send = async delivery => {
    await afterClaim?.();
    return oldSend(delivery);
  };
  try {
    await work({
      delivered,
      queue: async (profileId, key, dueAt, status = "PENDING") => (await h.prisma.marketingMessage.create({
        data: { shop: h.shop, profileId, key, dueAt, status, subject: "Simulated", channel: "EMAIL", content: h.store.json(defaultContent) },
      })).id,
      conflict: async () => {
        await h.prisma.marketingWebhookInbox.create({ data: {
          shop: h.shop, topic: "customers/update", key: "conflicting-email", status: "FAILED", attempts: 10,
          error: "Identity change requires review; consent cannot move to another address.",
          payload: { id: 10003, email: h.email },
        } });
      },
      onClaim: callback => { afterClaim = callback; },
    });
    assert.deepEqual(unexpected, []);
  } finally {
    globalThis.fetch = oldFetch;
    resendProvider.send = oldSend;
  }
}

async function isolated(context: Context, name: string, work: (h: Awaited<ReturnType<typeof fixture>>) => Promise<void>) {
  const previous = process.env.SHOPIFY_SHOP_DOMAIN;
  process.env.SHOPIFY_SHOP_DOMAIN = "split-" + name + ".myshopify.com";
  try { await work(await fixture(context, name)); }
  finally { process.env.SHOPIFY_SHOP_DOMAIN = previous; }
}

export function registerIngestSafeIdentityTests(context: () => Context) {
  test("Marketing review isolates future mail, campaign batches and manual previews without changing customer state", async () =>
    isolated(context(), "review", h => simulatedDelivery(h, async ({ delivered, queue }) => {
      const { assertShopifyTestAllowed } = await import("../lib/marketing/inbox-safety");
      const { holdReviewQueue } = await import("../lib/marketing/marketing-review");
      const { prisma, shop, contact, orderAt } = h;
      const other = await prisma.marketingProfile.create({ data: {
        shop, email: "allowed@example.com", tags: ["b2b"],
        consents: { create: { channel: "EMAIL", status: "SUBSCRIBED", source: "fixture", occurredAt: new Date() } },
      } });
      const before = await h.profiles();
      const review = await prisma.marketingResource.create({ data: {
        shop, kind: "MARKETING_REVIEW", key: contact.id, name: "Review", enabled: true, data: {},
      } });
      await prisma.marketingResource.create({ data: {
        shop: shop + "-other", kind: "MARKETING_REVIEW", key: other.id, name: "Other store", enabled: true, data: {},
      } });
      await assert.rejects(assertShopifyTestAllowed(prisma, { email: h.email }), /signup review/);
      await assert.rejects(assertShopifyTestAllowed(prisma, contact), /signup review/);
      await assertShopifyTestAllowed(prisma, other);
      const campaign = await prisma.marketingCampaign.create({ data: {
        shop, name: "Review fixture", subject: "Test", content: {}, audience: {}, status: "SENDING",
      } });
      const future = new Date(Date.now() + 86400000);
      await h.message(contact.id, "review-confirm", future, "email-confirmation");
      await h.message(contact.id, "review-welcome", future, "welcome");
      await h.message(contact.id, "review-stock", future, "low-stock");
      await prisma.marketingMessage.createMany({ data: [
        { shop, profileId: contact.id, key: "review-sms", channel: "SMS_TRANSACTIONAL", subject: "Test", content: {}, dueAt: future },
        { shop, profileId: contact.id, key: "review-campaign", channel: "EMAIL", subject: "Test", content: {}, dueAt: orderAt, campaignId: campaign.id },
      ] });
      await queue(contact.id, "old-held", orderAt, "HELD");
      await queue(other.id, "ordinary", orderAt);
      await h.worker.runMarketing();
      assert.deepEqual(delivered, [other.email]);
      assert.deepEqual(await h.profiles(), before, "no profile or consent changes");
      const expected = { "review-confirm": "HELD", "review-welcome": "HELD", "review-campaign": "HELD",
        "old-held": "HELD", "review-stock": "PENDING", "review-sms": "PENDING", ordinary: "SENT" };
      assert.deepEqual(await h.statuses(), expected);
      const emails = await prisma.marketingMessage.findMany({ where: { shop, status: "HELD" } });
      assert.ok(emails.every(m => m.attempts === 0 && !m.attemptedAt && !m.providerId && !m.sentAt));
      assert.equal(emails.find(m => m.key === "old-held")?.error, null, "the backlog hold stays separate");
      assert.equal((await prisma.marketingCampaign.findUniqueOrThrow({ where: { id: campaign.id } })).status,
        "COMPLETED", "individual review exclusions do not keep later campaigns open forever");
      await prisma.marketingResource.update({ where: { id: review.id }, data: { enabled: false } });
      await holdReviewQueue(prisma);
      await h.worker.runMarketing();
      assert.deepEqual(await h.statuses(), expected, "review clear does not automatically resend older email");
      await assertShopifyTestAllowed(prisma, contact);
      assert.deepEqual(delivered, [other.email]);
    })));

  test("Marketing review added during email preparation prevents provider handoff", async () =>
    isolated(context(), "handoff-review", h => simulatedDelivery(h, async ({ delivered, queue, onClaim }) => {
      const id = await queue(h.contact.id, "review-after-claim", h.orderAt);
      onClaim(async () => {
        await h.prisma.marketingResource.create({ data: {
          shop: h.shop, kind: "MARKETING_REVIEW", key: h.contact.id, name: "Review", enabled: true, data: {},
        } });
      });
      await h.worker.runMarketing(id);
      const held = await h.prisma.marketingMessage.findUniqueOrThrow({ where: { id } });
      assert.equal(held.status, "HELD");
      assert.equal(held.attempts, 1);
      assert.equal(held.providerId, null);
      assert.deepEqual(delivered, []);
    })));

  test("Marketing confirmation rechecks the mailbox proof and current opt-out at handoff", async () =>
    isolated(context(), "handoff-confirm", h => simulatedDelivery(h, async ({ delivered, onClaim }) => {
      const { newConfirmation } = await import("../lib/marketing/confirmation");
      const { prisma, shop, email, contact } = h;
      const profileId = contact.id, session = "proof-changed", proof = newConfirmation();
      const expiresAt = new Date(Date.now() + 600000).toISOString();
      const optOutAt = new Date(Date.now() - 90000);
      const where = { profileId_channel: { profileId, channel: "EMAIL" } };
      await prisma.marketingConsent.update({ where, data: {
        status: "UNSUBSCRIBED", suppressed: true, source: "unsubscribe-link", occurredAt: optOutAt,
      } });
      await prisma.marketingResource.createMany({ data: [
        { shop, kind: "SIGNUP", key: session, name: "Signup", data: {
          profileId, email, version: 2, purpose: "resubscribe", priorOptOutAt: optOutAt.toISOString(), confirmed: false, expiresAt,
        } },
        { shop, kind: "CONFIRMATION", key: proof.hash, name: "Proof", data: { session, email, expiresAt } },
      ] });
      const confirmation = await prisma.marketingMessage.create({ data: {
        shop, profileId, key: "confirmation:" + session, flowKey: "email-confirmation", channel: "EMAIL",
        subject: "Confirm signup", dueAt: h.orderAt,
        content: h.store.json({ ...defaultContent, url: "https://app.example/api/marketing/confirm?token=" + proof.token }),
      } });
      onClaim(async () => {
        await prisma.marketingConsent.update({ where, data: { occurredAt: new Date() } });
      });
      await h.worker.runMarketing(confirmation.id);
      const stopped = await prisma.marketingMessage.findUniqueOrThrow({ where: { id: confirmation.id } });
      assert.equal(stopped.attempts, 1, stopped.error ?? "confirmation was never claimed");
      assert.equal(stopped.status, "CANCELLED");
      assert.match(stopped.error || "", /Confirmation expired/);
      assert.equal(stopped.providerId, null);
      assert.deepEqual(delivered, []);
    })));

  test("Split contacts worker: only the disputed recipient is deferred, including a conflict arriving at handoff", async () =>
    isolated(context(), "worker", h => simulatedDelivery(h, async ({ delivered, queue, conflict, onClaim }) => {
      const other = await h.prisma.marketingProfile.create({ data: {
        shop: h.shop, email: "independent@example.com",
        consents: { create: { channel: "EMAIL", status: "SUBSCRIBED", source: "fixture", occurredAt: new Date() } },
      } });
      await conflict();
      const disputed = await queue(h.contact.id, "split-deferred", h.orderAt);
      await queue(other.id, "split-clear", new Date(+h.orderAt + 1000));
      await h.worker.runMarketing();
      assert.deepEqual(delivered, [other.email]);
      assert.deepEqual(await h.statuses(), { "split-deferred": "PENDING", "split-clear": "SENT" });
      const deferred = await h.prisma.marketingMessage.findUniqueOrThrow({ where: { id: disputed } });
      assert.equal(deferred.attempts, 0);
      assert.ok(+deferred.dueAt > Date.now());
      assert.match(deferred.error || "", /Shopify/);
      await h.prisma.marketingWebhookInbox.deleteMany({ where: { shop: h.shop } });
      const late = await queue(h.contact.id, "split-late-conflict", h.orderAt);
      onClaim(conflict);
      await h.worker.runMarketing(late);
      const stopped = await h.prisma.marketingMessage.findUniqueOrThrow({ where: { id: late } });
      assert.equal(stopped.status, "PENDING");
      assert.equal(stopped.attempts, 1);
      assert.ok(+stopped.dueAt > Date.now());
      assert.match(stopped.error || "", /Shopify/);
      assert.equal(stopped.providerId, null);
      assert.deepEqual(delivered, [other.email]);
    })));

  test("Split contacts worker: cutoff protects old, exact-boundary and backfilled emails and never releases existing HELD", async () =>
    isolated(context(), "backlog", h => simulatedDelivery(h, async ({ delivered, queue, onClaim }) => {
      const cutoff = h.orderAt;
      const hold = await h.prisma.marketingResource.create({ data: {
        shop: h.shop, kind: "SYSTEM", key: "hold-dec17-shopify-backlog", name: "Backlog",
        data: { cutoff: cutoff.toISOString() }, enabled: true,
      } });
      const profileId = h.contact.id;
      await queue(profileId, "split-old", new Date(+cutoff - 1000));
      await queue(profileId, "split-boundary", cutoff);
      await queue(profileId, "split-already-held", new Date(+cutoff + 1000), "HELD");
      await queue(profileId, "split-after-cutoff", new Date(+cutoff + 2000));
      await h.worker.runMarketing();
      assert.deepEqual(delivered, [h.email]);
      const late = await queue(profileId, "split-backfilled", new Date(+cutoff - 100));
      await h.worker.runMarketing(late);
      const expected = { "split-old": "HELD", "split-boundary": "HELD", "split-already-held": "HELD",
        "split-after-cutoff": "SENT", "split-backfilled": "HELD" };
      assert.deepEqual(await h.statuses(), expected);
      await h.prisma.marketingResource.update({ where: { id: hold.id }, data: { enabled: false } });
      await h.worker.runMarketing();
      assert.deepEqual(await h.statuses(), expected);
      const inFlight = await queue(profileId, "split-mid-claim", new Date(+cutoff - 10));
      onClaim(async () => {
        await h.prisma.marketingResource.update({ where: { id: hold.id }, data: { enabled: true } });
      });
      await h.worker.runMarketing(inFlight);
      const stopped = await h.prisma.marketingMessage.findUniqueOrThrow({ where: { id: inFlight } });
      assert.equal(stopped.status, "HELD");
      assert.equal(stopped.attempts, 1);
      assert.equal(stopped.providerId, null);
      assert.deepEqual(delivered, [h.email]);
    })));

  test("Split contacts: one purchase, no transfer, both older carts retired, later activity preserved", async () =>
    isolated(context(), "create", async h => {
      const { account, contact, orderAt, shop, order } = h;
      const later = new Date(+orderAt + 60000);
      await h.prisma.marketingProfile.update({ where: { id: account.id }, data: { lastOrderAt: later } });
      await h.message(contact.id, "split-contact-old", orderAt);
      await h.message(account.id, "split-account-old", new Date(+orderAt - 1));
      await h.message(contact.id, "split-contact-new", later);
      const result = await h.ingest.ingestShopify("orders/create", "split-create", order);
      assert.deepEqual(result, { profileId: contact.id });
      assert.deepEqual(await h.ingest.ingestShopify("orders/create", "split-create", order), { duplicate: true });
      await h.ingest.ingestShopify("orders/create", "split-create-copy", order);
      assert.deepEqual((await h.orders()).map(o => o.profileId), [contact.id]);
      assert.deepEqual(await h.profiles(), h.before);
      const updated = await h.prisma.marketingProfile.findMany({ where: { shop } });
      assert.deepEqual(updated.find(row => row.id === account.id)?.lastOrderAt, later);
      assert.deepEqual(updated.find(row => row.id === contact.id)?.lastOrderAt, orderAt);
      assert.deepEqual(await h.statuses(), {
        "split-account-old": "CANCELLED", "split-contact-old": "CANCELLED", "split-contact-new": "PENDING",
      });
      assert.equal(await h.prisma.marketingResource.count({ where: { shop, kind: "CART_RUN", key: { in: h.roots } } }), 2);
    }));

  test("Split contacts: update keeps canonical Shopify owner, refreshes payment evidence, suppresses only that order", async () =>
    isolated(context(), "update", async h => {
      const { account, contact, orderAt, order } = h;
      await h.prisma.marketingEvent.create({ data: { shop: h.shop, key: "order:" + order.id, type: "ORDER",
        profileId: account.id, occurredAt: orderAt, payload: { orderId: order.id, revenue: "124.00" } } });
      const notice = `delivery-upsell:${account.id}:${order.id}:first`;
      const other = `delivery-upsell:${account.id}:90002:first`;
      await h.message(account.id, notice, orderAt, "delivery-upsell");
      await h.message(account.id, other, orderAt, "delivery-upsell");
      await h.message(contact.id, "split-update-older", orderAt);
      await h.ingest.ingestShopify("orders/updated", "split-update", { ...order, financial_status: "paid" });
      const orders = await h.orders();
      assert.deepEqual(orders.map(o => o.profileId), [account.id]);
      assert.equal((orders[0].payload as { financialStatus?: string }).financialStatus, "paid");
      assert.deepEqual(await h.profiles(), h.before);
      assert.deepEqual(await h.statuses(), { [notice]: "CANCELLED", [other]: "PENDING", "split-update-older": "CANCELLED" });
    }));

  test("Split contacts: checkout updates never enroll a reminder, completion retires the exact token for both", async () =>
    isolated(context(), "checkout", async h => {
      const { ids, roots, shop, order, orderAt } = h;
      const checkout = { ...order, token: order.checkout_token, abandoned_checkout_url: "https://store.example/checkout" };
      for (const [i, id] of ids.entries()) {
        await h.message(id, roots[i] + ":first", orderAt);
        await h.prisma.marketingResource.create({ data: { shop, kind: "CART_CANDIDATE", key: roots[i], name: "Fixture", enabled: true, data: {} } });
      }
      await h.message(ids[0], "split-other-checkout", orderAt);
      await h.ingest.ingestShopify("checkouts/create", "split-checkout", checkout);
      assert.deepEqual(await h.statuses(), { [roots[0] + ":first"]: "CANCELLED",
        [roots[1] + ":first"]: "CANCELLED", "split-other-checkout": "PENDING" });
      assert.equal(await h.prisma.marketingResource.count({ where: { shop, kind: "CART_CANDIDATE", enabled: true } }), 0);
      await h.ingest.ingestShopify("checkouts/update", "split-complete", { ...checkout, completed_at: order.updated_at });
      assert.equal(await h.prisma.marketingResource.count({ where: { shop, kind: "CART_RUN", key: { in: roots } } }), 2);
      assert.equal((await h.orders()).length, 0);
      assert.deepEqual(await h.profiles(), h.before);
    }));

  test("Split contacts: conflicting identity or consent stays unresolved with normalized private hints", async () =>
    isolated(context(), "held", async h => {
      const { order, email, phone, account, contact, shop } = h;
      for (const payload of [
        { ...order, customer: { ...order.customer, email } },
        { ...order, contact_email: "someone-else@example.com" },
        { ...order, customer_id: 10002 },
        { ...order, buyer_accepts_marketing: true },
        { ...order, phone: "+15555550102" },
        { ...order, customer: { ...order.customer, sms_marketing_consent: { state: "subscribed" } } },
        { ...order, customer: { ...order.customer, email_marketing_consent: { state: "unsubscribed" } } },
      ]) await assert.rejects(h.ingest.ingestShopify("orders/create", "split-unsafe", payload), h.store.IdentityConflictError);
      assert.deepEqual(await h.profiles(), h.before);
      await h.prisma.marketingConsent.create({ data: { profileId: account.id, channel: "SMS_MARKETING",
        status: "SUBSCRIBED", source: "fixture", occurredAt: new Date() } });
      await assert.rejects(h.ingest.ingestShopify("orders/create", "split-sms", order), h.store.IdentityConflictError);
      await h.prisma.marketingProfile.update({ where: { id: contact.id }, data: { shopifyId: "10002" } });
      const before = await h.profiles();
      await assert.rejects(h.ingest.ingestShopify("customers/update", "split-id", {
        id: "gid://shopify/Customer/10003", email: " " + email.toUpperCase() + " ",
      }), error => {
        assert.ok(error instanceof h.store.IdentityConflictError);
        assert.equal(error.identityHints.email, email);
        assert.equal(error.identityHints.shopifyId, "10003");
        assert.equal(error.identityHints.phone, undefined);
        assert.equal(JSON.stringify(error).includes(email), false);
        return true;
      });
      assert.deepEqual(await h.profiles(), before);
      assert.deepEqual(await h.statuses(), {});
      assert.equal(await h.prisma.marketingEvent.count({ where: { shop } }), 0);
      assert.equal((await h.profiles()).some(row => row.phone === phone && row.email === email), false);
    }));

  test("Split contacts: an old tag rehydrates the disputed email and only clears when Shopify no longer claims it", async () =>
    isolated(context(), "legacy-tag", async h => {
      const { shop, email, contact } = h;
      await h.prisma.marketingProfile.update({ where: { id: contact.id }, data: { shopifyId: "10002" } });
      const before = await h.profiles();
      const previous = globalThis.fetch;
      const tag = { customerId: "gid://shopify/Customer/10003", tags: ["vip"] };
      let currentEmail: string | null = email;
      globalThis.fetch = async (input, init) => {
        assert.equal(new URL(String(input)).hostname, shop);
        if (String(input).endsWith("/oauth/access_token")) return Response.json({ access_token: "mock" });
        const { query, variables } = JSON.parse(String(init?.body));
        assert.match(query, /query MarketingCustomer/);
        assert.equal(variables.id, tag.customerId);
        return Response.json({ data: { customer: {
          id: tag.customerId, legacyResourceId: "10003", email: currentEmail, phone: null, tags: ["vip"],
        } } });
      };
      try {
        await assert.rejects(h.ingest.ingestShopify("customer.tags_added", "legacy-tag", tag), error => {
          assert.ok(error instanceof h.store.IdentityConflictError);
          assert.equal(error.identityHints.email, email);
          assert.equal(error.identityHints.shopifyId, "10003");
          return true;
        });
        assert.deepEqual(await h.profiles(), before);
        currentEmail = null;
        await h.ingest.ingestShopify("customer.tags_added", "legacy-tag", tag);
        const profiles = await h.profiles();
        assert.deepEqual(profiles.filter(p => p.shopifyId !== "10003"), before);
        const newCustomer = profiles.find(p => p.shopifyId === "10003");
        assert.equal(newCustomer?.email, null);
        assert.deepEqual(newCustomer?.consents, []);
        assert.deepEqual(newCustomer?.tags, ["vip"]);
        assert.deepEqual(await h.statuses(), {});
      } finally { globalThis.fetch = previous; }
    }));
}
