import test, { before, after, mock } from "node:test";
import { Resolver } from "node:dns/promises";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import crypto from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "../app/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { defaultContent } from "../lib/marketing/rules";
import { registerWelcomeTests } from "./welcome.integration";
import { registerCartHandoffTests } from "./cart-handoff.integration";
import { registerCartRecoveryTests } from "./cart-recovery.integration";
import { registerCartLaunchTests, enrollCartFixture, cartNativeFixtureResponse } from "./cart-launch.integration";
import { registerFlowReportTests } from "./flow-report.integration";
import { registerCartMinimumTests } from "./cart-minimum.integration";
import { registerCartMerchandiseTests } from "./cart-merchandise.integration";
import { registerCartAbandonmentTests } from "./cart-abandonment.integration";
import { registerWelcomeAttributionTests } from "./welcome-attribution.integration";
import { paidOrderFixture } from "./paid-order.fixture";
import { registerPaidRevenueTests } from "./paid-revenue.integration";
import { registerOrderPaymentTests } from "./order-payments.integration";
import { registerMacroSubscriberTests } from "./macro-subscribers.integration";
import { registerMacroOrderTests } from "./macro-orders.integration";
import { registerMarketingBrandRouteTests } from "./marketing-brand-routes.integration";
import { registerMarketingBrandWorkerTests } from "./marketing-brands.integration";
import { registerCartIsolationTests } from "./cart-isolation.integration";
import { registerCartSequenceTests } from "./cart-sequence.integration";
import { registerCartDiscountTests } from "./cart-discount.integration";
import { registerCartThreeStepReportTests } from "./cart-three-step-report.integration";
import { registerFlowBrandingTests } from "./flow-branding.integration";
import { registerCartBuyerTests } from "./cart-buyer.integration";
import { registerCartAbandonmentRetryTests } from "./cart-abandonment-retry.integration";
import { registerCartSettingsTests } from "./cart-settings.integration";
import { registerCartFinalOfferTests } from "./cart-final-offer.integration";
import { registerCoralsReefTests } from "./corals-reef.integration";
import { registerFlowDesignRolloutTests } from "./flow-design-rollout.integration";
import { registerIngestSafeIdentityTests } from "./ingest-safe-identity.integration";
import { registerInboxSafetyTests } from "./inbox-safety.integration";
import { registerSignupScreenTests } from "./signup-screen.integration";

// A new in-memory PostgreSQL database, never an existing DATABASE_URL.
let db: PGlite, server: PGLiteSocketServer, prisma: PrismaClient;
let store: typeof import("../lib/marketing/store"),
  ingest: typeof import("../lib/marketing/ingest"),
  inbox: typeof import("../lib/marketing/inbox"),
  worker: typeof import("../lib/marketing/worker"),
  audienceBackfill: typeof import("../lib/marketing/audience-backfill"),
  engagementBackfill: typeof import("../lib/marketing/engagement-backfill");
const shop = "audit.myshopify.com",
  at = new Date(),
  sent: Record<string, unknown>[] = [];
let customer = {
  id: "gid://shopify/Customer/10",
  legacyResourceId: "10",
  email: "b2b@example.com",
  phone: null,
  firstName: "Jane",
  lastName: "Doe",
  tags: ["b2b"],
  emailMarketingConsent: {
    marketingState: "SUBSCRIBED",
    consentUpdatedAt: at.toISOString(),
  },
  smsMarketingConsent: null,
};
const originalFetch = globalThis.fetch;
let klaviyoPages: Record<string, unknown>[] = [];
const shopifyUnsubscribeUpdates: Record<string, unknown>[] = [];
let shopifyUnsubscribeUnavailable = false;
registerCartLaunchTests(() => ({ prisma, store, ingest, worker }));
registerCartRecoveryTests(() => ({ prisma, store, ingest, worker }));
registerCartHandoffTests(() => ({ prisma, store, ingest, worker }));
registerFlowReportTests(() => ({ prisma, store, ingest, worker }));
registerCartMinimumTests(() => ({ prisma, store, ingest, worker }));
registerCartMerchandiseTests();
registerCartAbandonmentTests(() => ({ prisma, store, ingest, worker }));
registerWelcomeAttributionTests(() => ({ prisma, store, ingest, worker }));
registerPaidRevenueTests(() => ({ prisma, store, ingest, worker }));
registerOrderPaymentTests(() => ({ prisma, store, ingest, worker }));
registerMacroSubscriberTests(() => ({ prisma, store, ingest, worker }));
registerMacroOrderTests(() => ({ prisma, store, ingest, worker }));
registerMarketingBrandRouteTests(() => ({ prisma, store, ingest, worker }));
registerMarketingBrandWorkerTests(() => ({ prisma, store, ingest, worker }));
registerCartIsolationTests(() => ({ prisma, store, ingest, worker }));
registerCartSequenceTests(() => ({ prisma, store, ingest, worker }));
registerCartDiscountTests(() => ({ prisma, store, ingest, worker }));
registerCartThreeStepReportTests(() => ({ prisma, store, ingest, worker }));
registerFlowBrandingTests(() => ({ prisma, store, ingest, worker }));
registerCartBuyerTests(() => ({ prisma, store, ingest, worker }));
registerCartAbandonmentRetryTests(() => ({ prisma, store, ingest, worker }));
registerCartSettingsTests(() => ({ prisma, store, ingest, worker }));
registerCartFinalOfferTests(() => ({ prisma, store, ingest, worker }));
registerCoralsReefTests(() => ({ prisma, store, ingest, worker }));
registerFlowDesignRolloutTests(() => ({ prisma, store, ingest, worker }));
registerIngestSafeIdentityTests(() => ({ prisma, store, ingest, worker }));
registerInboxSafetyTests(() => ({ prisma, store }));
registerSignupScreenTests(() => ({ prisma, store, ingest, worker }));
before(async () => {
  // Deterministic DNS: example.com fixtures intentionally do not use real mail routing.
  mock.method(Resolver.prototype, "resolveMx", async (domain: string) => {
    if (domain === "invalid-mail.example") throw Object.assign(new Error("No domain"), { code: "ENOTFOUND" });
    if (domain === "temporary-mail.example") throw Object.assign(new Error("DNS outage"), { code: "ESERVFAIL" });
    return [{ exchange: "mx.fixture.example", priority: 10 }];
  });
  console.log("integration: creating isolated database");
  db = await PGlite.create();
  console.log("integration: applying migrations");
  const migrations = (await readdir("prisma/migrations"))
    .filter((x) =>
      /baseline|add_product_inventory_state|add_our_klaviyo|marketing_flow_branch|marketing_webhook_inbox|campaign_delivery_options|campaign_test_runs|campaign_archiving/.test(
        x,
      ),
    )
    .sort();
  for (const migration of migrations)
    await db.exec(
      await readFile(
        "prisma/migrations/" + migration + "/migration.sql",
        "utf8",
      ),
    );
  server = new PGLiteSocketServer({
    db,
    host: "127.0.0.1",
    port: 0,
    maxConnections: 1,
  });
  await server.start();
  process.env.DATABASE_URL =
    "postgresql://postgres:postgres@" + server.getServerConn() + "/postgres";
  console.log("integration: isolated database ready");
  Object.assign(process.env, {
    SHOPIFY_SHOP_DOMAIN: shop,
    SHOPIFY_CLIENT_ID: "test",
    SHOPIFY_CLIENT_SECRET: "test-secret",
    MARKETING_INGEST_ENABLED: "true",
    MARKETING_SEND_ENABLED: "true",
    MARKETING_MIGRATION_CONFIRMED: "true",
    MARKETING_FORM_ENABLED: "true",
    MARKETING_STOREFRONT_ORIGIN: "https://store.example",
    APP_BASE_URL: "https://app.example",
    RESEND_API_KEY: "test",
    RESEND_FROM_EMAIL: "test@example.com",
    RESEND_WEBHOOK_SECRET: "test",
    MARKETING_POSTAL_ADDRESS: "123 Test Street",
    MARKETING_WELCOME_COUPON: "FIRST10",
    KLAVIYO_PRIVATE_API_KEY: "test-klaviyo-key",
  });
  prisma = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: process.env.DATABASE_URL,
      max: 1,
    }),
  });
  (globalThis as unknown as { prisma: PrismaClient }).prisma = prisma;
  store = await import("../lib/marketing/store");
  ingest = await import("../lib/marketing/ingest");
  inbox = await import("../lib/marketing/inbox");
  worker = await import("../lib/marketing/worker");
  audienceBackfill = await import("../lib/marketing/audience-backfill");
  engagementBackfill = await import("../lib/marketing/engagement-backfill");
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.startsWith("https://a.klaviyo.com/api/")) {
      const next = klaviyoPages.shift();
      if (!next) throw new Error("Unexpected Klaviyo request: " + url);
      return Response.json(next);
    }
    if (url.includes("/oauth/access_token"))
      return Response.json({ access_token: "mock" });
    if (url.includes("/graphql.json")) {
      const payload = JSON.parse(String(init?.body));
      const native = await cartNativeFixtureResponse(prisma, payload.query || "", payload.variables || {});
      if (native) return native;
      if (payload.query?.includes("CartAvailability")) return Response.json({ data: { nodes: payload.variables.ids.map(() => ({ status: "ACTIVE", onlineStoreUrl: "https://coralsanonymous.com/products/coral", title: "Coral", variants: { nodes: [{ availableForSale: true }] } })) } });
      if (payload.query?.includes("FindCustomerForUnsubscribe")) {
        if (shopifyUnsubscribeUnavailable) return new Response("Unavailable", { status: 503 });
        const address = String(payload.variables.search).match(/email:"(.*)"/)?.[1];
        return Response.json({ data: { customers: { nodes: [{
          id: "gid://shopify/Customer/456", defaultEmailAddress: { emailAddress: address },
        }] } } });
      }
      if (payload.query?.includes("UnsubscribeCustomer")) {
        shopifyUnsubscribeUpdates.push(payload.variables.input);
        return Response.json({ data: { customerEmailMarketingConsentUpdate: {
          customer: { id: payload.variables.input.customerId, defaultEmailAddress: {
            emailAddress: "oneclick@example.com", marketingState: "UNSUBSCRIBED",
          } }, userErrors: [],
        } } });
      }
      return Response.json({ data: { customer } });
    }
    if (url === "https://api.resend.com/emails") {
      sent.push(JSON.parse(String(init?.body)));
      return Response.json({ id: crypto.randomUUID() });
    }
    throw new Error("Unexpected external request blocked: " + url);
  };
  console.log("integration: seeding flows");
  await store.seed();
  const f = await prisma.marketingResource.findUniqueOrThrow({
    where: { shop_kind_key: { shop, kind: "FLOW", key: "b2b-welcome" } },
  });
  await prisma.marketingResource.update({
    where: { id: f.id },
    data: { enabled: true, data: { ...(f.data as object), reviewed: true } },
  });
});
after(async () => {
  mock.restoreAll();
  globalThis.fetch = originalFetch;
  await prisma?.$disconnect();
  await server?.stop();
  await db?.close();
});

test("B2B tag event hydrates consent, preserves omitted tags, and sends once", async () => {
  await inbox.queueShopify("customer.tags_added", "tag-10", {
    customerId: customer.id,
    tags: ["b2b"],
    occurredAt: at.toISOString(),
  });
  await inbox.processMarketingInbox();
  let profile = await prisma.marketingProfile.findUniqueOrThrow({
    where: { shop_shopifyId: { shop, shopifyId: "10" } },
  });
  assert.deepEqual(profile.tags, ["b2b"]);
  await ingest.ingestShopify("customers/update", "customer-10", {
    id: "10",
    email: customer.email,
    updated_at: new Date().toISOString(),
  });
  profile = await prisma.marketingProfile.findUniqueOrThrow({
    where: { id: profile.id },
  });
  assert.deepEqual(profile.tags, ["b2b"]);
  const prior = await prisma.marketingMessage.create({
    data: {
      shop,
      key: "b2b-recent-email",
      profileId: profile.id,
      channel: "EMAIL",
      subject: "Recent email",
      content: defaultContent,
      status: "UNKNOWN",
      dueAt: new Date(),
    },
  });
  await worker.runMarketing();
  const b2b = await prisma.marketingMessage.findFirstOrThrow({
    where: { profileId: profile.id, flowKey: "b2b-welcome" },
  });
  assert.equal(b2b.status, "PENDING");
  assert.match(b2b.error || "", /delivery is being checked/);
  await prisma.marketingMessage.update({
    where: { id: prior.id },
    data: { status: "SENT", sentAt: new Date() },
  });
  await prisma.marketingMessage.update({
    where: { id: b2b.id },
    data: { dueAt: new Date() },
  });
  await worker.runMarketing();
  assert.equal(sent.length, 1);
  assert.match(String(sent[0].html), /Jane/);
  await inbox.queueShopify("customer.tags_added", "tag-10", {
    customerId: customer.id,
    tags: ["b2b"],
  });
  await inbox.queueShopify("customer.tags_added", "tag-10-again", {
    customerId: customer.id,
    tags: ["b2b"],
    occurredAt: new Date().toISOString(),
  });
  await worker.runMarketing();
  assert.equal(sent.length, 1);
  assert.equal(
    await prisma.marketingMessage.count({
      where: { profileId: profile.id, flowKey: "b2b-welcome" },
    }),
    1,
  );
});

test("Klaviyo audience backfill imports consent, lists, suppressions, and Shopify tags without enrollment", async () => {
  const subscribedAt = new Date(Date.now() - 86400000).toISOString();
  const suppressedAt = new Date(Date.now() - 43200000).toISOString();
  const subscribed = {
    type: "profile",
    id: "klaviyo-subscriber",
    attributes: {
      email: "klaviyo-subscriber@example.com",
      phone_number: "+15555550200",
      first_name: "Kara",
      last_name: "Reefer",
      properties: { "Shopify Tags": "B2B, VIP" },
      location: { timezone: "America/Los_Angeles" },
      subscriptions: {
        email: {
          marketing: {
            consent: "SUBSCRIBED",
            consent_timestamp: subscribedAt,
            last_updated: subscribedAt,
            method: "FORM",
            suppression: [],
            list_suppressions: [],
          },
        },
      },
    },
  };
  const suppressed = {
    type: "profile",
    id: "klaviyo-suppressed",
    attributes: {
      email: "klaviyo-suppressed@example.com",
      subscriptions: {
        email: {
          marketing: {
            consent: "UNSUBSCRIBED",
            last_updated: suppressedAt,
            suppression: [
              { reason: "UNSUBSCRIBE", timestamp: suppressedAt },
            ],
            list_suppressions: [
              {
                list_id: "mailable",
                reason: "USER_SUPPRESSED",
                timestamp: suppressedAt,
              },
            ],
          },
        },
      },
    },
  };
  const conflictingPhone = {
    ...subscribed,
    id: "klaviyo-conflicting-phone",
    attributes: {
      ...subscribed.attributes,
      email: "klaviyo-email-owner@example.com",
      phone_number: "+15555550300",
      first_name: "Email",
      last_name: "Owner",
    },
  };
  klaviyoPages = [
    {
      data: [
        {
          type: "list",
          id: "mailable",
          attributes: { name: "Mailable Subscribers" },
        },
      ],
      links: { next: null },
    },
    { data: [subscribed, suppressed, conflictingPhone], links: { next: null } },
    { data: [subscribed, suppressed, conflictingPhone], links: { next: null } },
  ];

  await prisma.marketingProfile.create({
    data: {
      shop,
      email: "klaviyo-subscriber@example.com",
      phone: "+15555550100",
      name: "Existing Shopify customer",
    },
  });
  const phoneOwner = await prisma.marketingProfile.create({
    data: {
      shop,
      email: "shopify-phone-owner@example.com",
      phone: "+15555550300",
      name: "Shopify phone owner",
    },
  });

  assert.equal((await audienceBackfill.syncAudienceBackfill()).phase, "profiles");
  assert.equal((await audienceBackfill.syncAudienceBackfill()).phase, "memberships");
  const complete = await audienceBackfill.syncAudienceBackfill();
  assert.equal(complete.phase, "complete");
  assert.equal(complete.profiles, 3);
  assert.equal(complete.memberships, 2);
  assert.deepEqual(complete.lists, ["Mailable Subscribers"]);

  const importedAudience = await prisma.marketingResource.findUniqueOrThrow({
    where: {
      shop_kind_key: {
        shop,
        kind: "SEGMENT",
        key: "klaviyo-list-mailable",
      },
    },
  });
  assert.equal(importedAudience.name, "Mailable Subscribers");
  assert.deepEqual(importedAudience.data, { list: "Mailable Subscribers" });

  const profile = await prisma.marketingProfile.findUniqueOrThrow({
    where: {
      shop_email: { shop, email: "klaviyo-subscriber@example.com" },
    },
    include: { consents: true, messages: true },
  });
  assert.deepEqual(profile.tags.sort(), ["b2b", "vip"]);
  assert.equal(profile.phone, "+15555550100");
  assert.deepEqual(profile.lists, ["Mailable Subscribers"]);
  assert.equal(
    profile.consents.find((entry) => entry.channel === "EMAIL")?.status,
    "SUBSCRIBED",
  );
  assert.equal(profile.messages.length, 0);
  assert.equal(
    await prisma.marketingEvent.count({
      where: {
        profileId: profile.id,
        type: "CONSENT",
      },
    }),
    0,
  );

  const emailOwner = await prisma.marketingProfile.findUniqueOrThrow({
    where: {
      shop_email: { shop, email: "klaviyo-email-owner@example.com" },
    },
    include: { consents: true },
  });
  assert.equal(emailOwner.phone, null);
  assert.equal(emailOwner.consents[0]?.status, "SUBSCRIBED");
  assert.deepEqual(emailOwner.lists, ["Mailable Subscribers"]);
  assert.equal(
    (
      await prisma.marketingProfile.findUniqueOrThrow({
        where: { id: phoneOwner.id },
      })
    ).phone,
    "+15555550300",
  );
  assert.equal(
    await prisma.marketingResource.count({
      where: { shop, kind: "AUDIENCE_REVIEW" },
    }),
    0,
  );

  const blocked = await prisma.marketingProfile.findUniqueOrThrow({
    where: {
      shop_email: { shop, email: "klaviyo-suppressed@example.com" },
    },
    include: { consents: true, messages: true },
  });
  assert.deepEqual(blocked.lists, []);
  assert.equal(blocked.consents[0]?.suppressed, true);
  assert.equal(blocked.messages.length, 0);
  assert.equal(klaviyoPages.length, 0);
});

test("Klaviyo open-history backfill restores the 365-day segment input", async () => {
  const profile = await prisma.marketingProfile.findUniqueOrThrow({
    where: {
      shop_email: { shop, email: "klaviyo-subscriber@example.com" },
    },
  });
  assert.equal(profile.lastOpenedAt, null);
  const openedAt = new Date(Date.now() - 7 * 86400000).toISOString();
  klaviyoPages = [
    {
      data: [
        {
          type: "metric",
          id: "placed-order-metric",
          attributes: { name: "Placed Order" },
        },
      ],
      links: {
        next: "https://a.klaviyo.com/api/metrics?page%5Bcursor%5D=next",
      },
    },
    {
      data: [
        {
          type: "metric",
          id: "opened-email-metric",
          attributes: { name: "Opened Email" },
        },
      ],
      links: { next: null },
    },
    {
      data: [
        {
          type: "event",
          id: "opened-event",
          attributes: { datetime: openedAt },
          relationships: {
            profile: { data: { type: "profile", id: "klaviyo-subscriber" } },
          },
        },
      ],
      included: [
        {
          type: "profile",
          id: "klaviyo-subscriber",
          attributes: { email: "klaviyo-subscriber@example.com" },
        },
      ],
      links: { next: null },
    },
  ];
  const queued = await engagementBackfill.setEngagementBackfillRunning(true);
  assert.equal(queued.running, true);
  assert.equal(
    (await engagementBackfill.syncEngagementBackfill()).phase,
    "metric",
  );
  assert.equal(
    (await engagementBackfill.syncEngagementBackfill()).phase,
    "events",
  );
  const complete = await engagementBackfill.syncEngagementBackfill();
  assert.equal(complete.phase, "complete");
  assert.equal(complete.running, false);
  assert.equal(complete.events, 1);
  assert.equal(complete.profiles, 1);
  assert.equal(
    (
      await prisma.marketingProfile.findUniqueOrThrow({
        where: { id: profile.id },
      })
    ).lastOpenedAt?.toISOString(),
    openedAt,
  );
  assert.equal(
    await prisma.marketingProfile.count({
      where: store.audienceWhere({ openedDays: 365 }),
    }),
    1,
  );
});

test("Klaviyo open-history backfill can be paused without losing its checkpoint", async () => {
  await prisma.marketingResource.deleteMany({
    where: { shop, kind: "AUDIENCE_SYNC", key: "klaviyo-opens" },
  });
  const started = await engagementBackfill.setEngagementBackfillRunning(true);
  assert.equal(started.running, true);
  assert.equal(started.events, 0);
  const paused = await engagementBackfill.setEngagementBackfillRunning(false);
  assert.equal(paused.running, false);
  const idle = await engagementBackfill.runEngagementBackfillBatch({
    maxPages: 2,
    maxMilliseconds: 1000,
  });
  assert.equal(idle.pages, 0);
  assert.equal(idle.events, 0);
});

test("Shopify delivery-date order tag schedules one upsell notice", async () => {
  const sentBefore = sent.length;
  const { deliveryUpsellDraft, deliveryDateFromTags, deliveryUpsellDueAt } =
    await import("../lib/marketing/delivery-upsell-config");
  const { validateFlow } = await import("../lib/marketing/flow-config");
  const row = await prisma.marketingResource.findUniqueOrThrow({
    where: {
      shop_kind_key: { shop, kind: "FLOW", key: "delivery-upsell" },
    },
  });
  const config = validateFlow(
    "delivery-upsell",
    deliveryUpsellDraft(row.data as never),
  );
  config.reviewed = true;
  await prisma.marketingResource.update({
    where: { id: row.id },
    data: { enabled: true, data: store.json(config) },
  });
  const delivery = new Date(Date.now() + 30 * 86400000);
  const tag = new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  })
    .format(delivery)
    .replace(",", "");
  const expectedDate = deliveryDateFromTags([tag])!;
  const expectedDue = deliveryUpsellDueAt(expectedDate, config.delivery!);
  await ingest.ingestShopify("orders/create", "delivery-order-9001", {
    id: "9001",
    created_at: new Date().toISOString(),
    tags: [tag],
    customer: {
      id: "9001",
      email: "delivery@example.com",
      email_marketing_consent: {
        state: "subscribed",
        consent_updated_at: new Date().toISOString(),
      },
    },
  });
  const message = await prisma.marketingMessage.findFirstOrThrow({
    where: {
      flowKey: "delivery-upsell",
      profile: { email: "delivery@example.com" },
    },
  });
  assert.equal(message.flowCondition, "delivery-v1:notice");
  assert.equal(message.dueAt.toISOString(), expectedDue.toISOString());
  assert.equal(message.content && (message.content as { url?: string }).url,
    "https://coralsanonymous.com/collections/new-arrivals");
  await ingest.ingestShopify("orders/create", "delivery-order-9001", {
    id: "9001",
    tags: [tag],
    customer: { id: "9001", email: "delivery@example.com" },
  });
  assert.equal(
    await prisma.marketingMessage.count({ where: { shop: store.shop(), flowKey: "delivery-upsell" } }),
    1,
  );
  const changedDelivery = new Date(Date.now() + 35 * 86400000);
  const changedTag = new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  })
    .format(changedDelivery)
    .replace(",", "");
  const changedDate = deliveryDateFromTags([changedTag])!;
  const changedDue = deliveryUpsellDueAt(changedDate, config.delivery!);
  await ingest.ingestShopify("orders/updated", "delivery-order-9001-update-1", {
    id: "9001",
    tags: [changedTag],
    customer: { id: "9001", email: "delivery@example.com" },
  });
  const rescheduled = await prisma.marketingMessage.findUniqueOrThrow({
    where: { id: message.id },
  });
  assert.equal(rescheduled.status, "PENDING");
  assert.equal(rescheduled.dueAt.toISOString(), changedDue.toISOString());
  assert.equal(
    await prisma.marketingMessage.count({ where: { shop: store.shop(), flowKey: "delivery-upsell" } }),
    1,
  );
  await ingest.ingestShopify("orders/updated", "delivery-order-9001-update-2", {
    id: "9001",
    tags: ["VIP"],
    customer: { id: "9001", email: "delivery@example.com" },
  });
  const cancelled = await prisma.marketingMessage.findUniqueOrThrow({
    where: { id: message.id },
  });
  assert.equal(cancelled.status, "CANCELLED");
  assert.equal(cancelled.error, "Delivery date removed or invalid");
  await ingest.ingestShopify("orders/updated", "delivery-order-9001-update-3", {
    id: "9001",
    tags: [changedTag],
    customer: { id: "9001", email: "delivery@example.com" },
  });
  const restored = await prisma.marketingMessage.findUniqueOrThrow({
    where: { id: message.id },
  });
  assert.equal(restored.status, "PENDING");
  assert.equal(restored.dueAt.toISOString(), changedDue.toISOString());
  const tooLateTag = new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  })
    .format(new Date(Date.now() + 86400000))
    .replace(",", "");
  await ingest.ingestShopify("orders/updated", "delivery-order-9001-update-4", {
    id: "9001",
    tags: [tooLateTag],
    customer: { id: "9001", email: "delivery@example.com" },
  });
  const tooLate = await prisma.marketingMessage.findUniqueOrThrow({
    where: { id: message.id },
  });
  assert.equal(tooLate.status, "CANCELLED");
  assert.equal(tooLate.error, "Delivery reminder window passed");
  await ingest.ingestShopify("orders/updated", "delivery-order-9001-update-5", {
    id: "9001",
    tags: [changedTag],
    customer: { id: "9001", email: "delivery@example.com" },
  });
  assert.equal(
    (
      await prisma.marketingMessage.findUniqueOrThrow({
        where: { id: message.id },
      })
    ).status,
    "PENDING",
  );
  await prisma.marketingMessage.create({
    data: {
      shop,
      key: "delivery-recent-email",
      profileId: message.profileId,
      channel: "EMAIL",
      subject: "Recent email",
      content: defaultContent,
      status: "SENT",
      sentAt: new Date(),
      dueAt: new Date(),
    },
  });
  await prisma.marketingMessage.update({
    where: { id: message.id },
    data: { dueAt: new Date() },
  });
  await worker.runMarketing(message.id);
  const delivered = await prisma.marketingMessage.findUniqueOrThrow({
    where: { id: message.id },
  });
  assert.equal(delivered.status, "SENT");
  assert.equal(sent.length, sentBefore + 1);
  await ingest.ingestShopify("orders/updated", "delivery-order-9001-update-6", {
    id: "9001",
    tags: [tag],
    customer: { id: "9001", email: "delivery@example.com" },
  });
  assert.equal(
    (
      await prisma.marketingMessage.findUniqueOrThrow({
        where: { id: message.id },
      })
    ).status,
    "SENT",
  );
  assert.equal(
    await prisma.marketingMessage.count({ where: { shop: store.shop(), flowKey: "delivery-upsell" } }),
    1,
  );
  sent.splice(sentBefore, 1);
});

test("identity-conflicted order updates without delivery tags cancel notices without moving consent", async () => {
  const shopifyProfile = await prisma.marketingProfile.create({
    data: { shop, shopifyId: "identity-conflict-customer", email: "old-order@example.com" },
  });
  const emailProfile = await prisma.marketingProfile.create({
    data: { shop, email: "new-order@example.com" },
  });
  await prisma.marketingConsent.createMany({ data: [
    { profileId: shopifyProfile.id, channel: "EMAIL", status: "SUBSCRIBED", source: "shopify", occurredAt: at },
    { profileId: emailProfile.id, channel: "EMAIL", status: "UNSUBSCRIBED", suppressed: true, source: "shopify", occurredAt: at },
  ] });
  const pending = await prisma.marketingMessage.create({
    data: {
      shop,
      key: `delivery-upsell:${shopifyProfile.id}:identity-conflict-order:0`,
      profileId: shopifyProfile.id,
      flowKey: "delivery-upsell",
      channel: "EMAIL",
      subject: "Delivery notice",
      content: defaultContent,
      dueAt: new Date(Date.now() + 86400000),
    },
  });
  const update = {
    id: "identity-conflict-order",
    tags: ["VIP"],
    customer: { id: "identity-conflict-customer", email: "new-order@example.com" },
  };
  await ingest.ingestShopify("orders/updated", "identity-conflict-no-tag", update);
  await ingest.ingestShopify("orders/updated", "identity-conflict-no-tag", update);
  assert.equal((await prisma.marketingMessage.findUniqueOrThrow({ where: { id: pending.id } })).status, "CANCELLED");
  const audit = await prisma.marketingEvent.findUniqueOrThrow({
    where: { shop_key: { shop, key: "identity-conflict-no-tag" } },
  });
  assert.equal(audit.type, "ORDER_UPDATE_IDENTITY_CONFLICT_SKIPPED");
  assert.equal(audit.profileId, null);
  assert.equal((await prisma.marketingProfile.findUniqueOrThrow({ where: { id: shopifyProfile.id } })).email, "old-order@example.com");
  assert.equal((await prisma.marketingProfile.findUniqueOrThrow({ where: { id: emailProfile.id } })).shopifyId, null);
  assert.equal((await prisma.marketingConsent.findUniqueOrThrow({ where: { profileId_channel: { profileId: emailProfile.id, channel: "EMAIL" } } })).status, "UNSUBSCRIBED");
  const future = new Date(Date.now() + 30 * 86400000);
  const deliveryTag = new Intl.DateTimeFormat("en-US", {
    month: "long", day: "numeric", year: "numeric", timeZone: "UTC",
  }).format(future).replace(",", "");
  await assert.rejects(
    ingest.ingestShopify("orders/updated", "identity-conflict-tagged", { ...update, tags: [deliveryTag] }),
    /Identity conflict: email and Shopify customer belong to different profiles/,
  );
  await assert.rejects(
    ingest.ingestShopify("orders/create", "identity-conflict-create", update),
    /Identity conflict: email and Shopify customer belong to different profiles/,
  );
  assert.equal(await prisma.marketingEvent.count({ where: { shop, key: "identity-conflict-tagged" } }), 0);
});

test("tagged order conflict comparison shows both profiles without changing either", async () => {
  const review = await import("../lib/marketing/identity-review");
  const row = await prisma.marketingWebhookInbox.create({ data: {
    shop, key: "identity-conflict-review", topic: "orders/updated", status: "FAILED",
    error: "Identity conflict: email and Shopify customer belong to different profiles. No consent was transferred.",
    payload: { id: "identity-conflict-order", name: "#901", tags: ["September 30 2026"],
      email: "new-order@example.com",
      customer: { id: "identity-conflict-customer", email: "new-order@example.com" } },
  } });
  const before = await prisma.marketingProfile.findMany({
    where: { shop, OR: [{ email: "new-order@example.com" }, { shopifyId: "identity-conflict-customer" }] },
    include: { consents: true },
  });
  const result = await review.inspectOrderIdentity(row.id);
  assert.equal(result.order.label, "#901");
  assert.equal(result.profiles.length, 2);
  assert.ok(result.profiles.some((profile) => profile.matchesOrderEmail && !profile.matchesShopifyId));
  assert.ok(result.profiles.some((profile) => profile.matchesShopifyId && !profile.matchesOrderEmail));
  assert.equal(result.profiles.find((profile) => profile.matchesOrderEmail)?.consents[0]?.suppressed, true);
  assert.deepEqual(await prisma.marketingProfile.findMany({
    where: { shop, OR: [{ email: "new-order@example.com" }, { shopifyId: "identity-conflict-customer" }] },
    include: { consents: true },
  }), before);
  assert.equal((await prisma.marketingWebhookInbox.findUniqueOrThrow({ where: { id: row.id } })).status, "FAILED");
  await prisma.marketingWebhookInbox.delete({ where: { id: row.id } });
});

test("recheck audits repeated expired order conflicts without moving consent or cancelling a future notice", async () => {
  const api = await import("../app/api/marketing/route");
  const { orderUpdateSkipReason } = await import("../lib/marketing/order-update-review");
  assert.equal(orderUpdateSkipReason(["2026-03-10"], null), null, "missing schedule cannot prove expiry");
  assert.equal(orderUpdateSkipReason(["2026-03-10"], {
    version: 1, daysBefore: 2, sendHour: 2, timezone: "America/Los_Angeles",
  }, new Date("2026-09-29T12:00:00Z")), null, "unresolvable DST schedule stays held");
  const profilesWhere = { shop, OR: [{ email: "new-order@example.com" }, { shopifyId: "identity-conflict-customer" }] };
  const beforeProfiles = await prisma.marketingProfile.findMany({ where: profilesWhere, include: { consents: true } });
  const profile = beforeProfiles.find((p) => p.shopifyId === "identity-conflict-customer")!;
  const expiredDate = new Date(Date.now() - 10 * 86400000).toISOString().slice(0, 10);
  const futureDate = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const payload = { id: "expired-conflict-order", name: "#expired-test", tags: [expiredDate], customer: { id: "identity-conflict-customer", email: "new-order@example.com" } };
  const createMessage = (suffix: string, dueAt: Date) => prisma.marketingMessage.create({ data: {
    shop, profileId: profile.id, flowKey: "delivery-upsell", channel: "EMAIL", subject: "Notice", content: defaultContent,
    key: `delivery-upsell:${profile.id}:expired-conflict-order:${suffix}`, dueAt, triggerAt: new Date(),
  } });
  const expired = await createMessage("expired", new Date(Date.now() - 86400000));
  const future = await createMessage("future", new Date(Date.now() + 86400000));
  await prisma.marketingWebhookInbox.createMany({ data: Array.from({ length: 12 }, (_, i) => ({
    shop, key: `expired-conflict-${i}`, topic: "orders/updated", payload, status: "FAILED", attempts: 10,
    error: "Identity conflict: email and Shopify customer belong to different profiles. No consent was transferred.",
    dueAt: new Date(Date.now() + 3600000),
  })) });
  const held = await prisma.marketingWebhookInbox.create({ data: {
    shop, key: "future-conflict-held", topic: "orders/updated", payload: { ...payload, tags: [futureDate] },
    status: "FAILED", attempts: 10, error: "Identity conflict: reconcile profiles before retrying. No consent was transferred.",
  } });
  const oldUser = process.env.DASHBOARD_USERNAME, oldPassword = process.env.DASHBOARD_PASSWORD;
  const sentBefore = sent.length;
  process.env.DASHBOARD_USERNAME = "review-staff";
  process.env.DASHBOARD_PASSWORD = "review-test";
  const request = () => new Request("https://app.example/api/marketing", { method: "POST", headers: {
    "content-type": "application/json", origin: "https://app.example",
    authorization: "Basic " + Buffer.from("review-staff:review-test").toString("base64"),
  }, body: JSON.stringify({ action: "retry-conflicted-order-updates" }) });
  try {
    const response = await api.POST(request());
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.retried, 12);
    assert.equal(result.processed, 12);
    assert.equal((await prisma.marketingWebhookInbox.findUniqueOrThrow({ where: { id: held.id } })).attempts, 10);
    assert.equal(await prisma.marketingEvent.count({ where: { shop, type: "ORDER_UPDATE_IDENTITY_CONFLICT_SKIPPED", key: { startsWith: "expired-conflict-" } } }), 12);
    const audit = await prisma.marketingEvent.findUniqueOrThrow({ where: { shop_key: { shop, key: "expired-conflict-0" } } });
    assert.equal((audit.payload as { skipReason: string }).skipReason, "Delivery reminder window passed");
    assert.equal(audit.profileId, null);
    assert.equal((await prisma.marketingMessage.findUniqueOrThrow({ where: { id: expired.id } })).status, "CANCELLED");
    assert.equal((await prisma.marketingMessage.findUniqueOrThrow({ where: { id: future.id } })).status, "PENDING");
    assert.deepEqual(await prisma.marketingProfile.findMany({ where: profilesWhere, include: { consents: true } }), beforeProfiles);
    assert.equal(sent.length, sentBefore);
    assert.equal((await (await api.POST(request())).json()).retried, 0);
    await assert.rejects(ingest.ingestShopify("orders/create", "expired-order-create-held", payload), /Identity conflict:/);
  } finally {
    if (oldUser === undefined) delete process.env.DASHBOARD_USERNAME; else process.env.DASHBOARD_USERNAME = oldUser;
    if (oldPassword === undefined) delete process.env.DASHBOARD_PASSWORD; else process.env.DASHBOARD_PASSWORD = oldPassword;
    await prisma.marketingWebhookInbox.delete({ where: { id: held.id } });
    await prisma.marketingMessage.deleteMany({ where: { id: { in: [expired.id, future.id] } } });
  }
});

test("tag removal cancels an unsent B2B welcome", async () => {
  customer = {
    ...customer,
    id: "gid://shopify/Customer/11",
    legacyResourceId: "11",
    email: "removed@example.com",
    tags: ["b2b"],
  };
  await ingest.ingestShopify("customer.tags_added", "tag-11", {
    customerId: customer.id,
    tags: ["b2b"],
    occurredAt: new Date().toISOString(),
  });
  customer = { ...customer, tags: [] };
  await ingest.ingestShopify("customer.tags_removed", "untag-11", {
    customerId: customer.id,
    tags: ["b2b"],
    occurredAt: new Date().toISOString(),
  });
  await worker.runMarketing();
  const p = await prisma.marketingProfile.findUniqueOrThrow({
    where: { shop_shopifyId: { shop, shopifyId: "11" } },
  });
  assert.equal(
    (
      await prisma.marketingMessage.findFirstOrThrow({
        where: { profileId: p.id },
      })
    ).error,
    "B2B tag removed",
  );
  assert.equal(sent.length, 1);
});

test("50 SMS without a gateway do not block email", async () => {
  const p = await store.atomic(async (tx) => {
    const p = await store.identify(tx, {
      email: "queue@example.com",
      phone: "+15551234567",
    });
    await store.consent(tx, p.id, "EMAIL", "SUBSCRIBED", "test", new Date());
    await store.consent(
      tx,
      p.id,
      "SMS_MARKETING",
      "SUBSCRIBED",
      "test",
      new Date(),
    );
    return p;
  });
  await prisma.marketingMessage.createMany({
    data: Array.from({ length: 50 }, (_, i) => ({
      shop,
      key: "sms-" + i,
      profileId: p.id,
      channel: "SMS_MARKETING",
      subject: "SMS",
      content: defaultContent,
      dueAt: new Date(Date.now() - 100000),
    })),
  });
  await prisma.marketingMessage.create({
    data: {
      shop,
      key: "email-behind-sms",
      profileId: p.id,
      channel: "EMAIL",
      subject: "Queue email",
      content: defaultContent,
      dueAt: new Date(),
    },
  });
  await worker.runMarketing();
  assert.equal(sent.length, 2);
  assert.equal(
    await prisma.marketingMessage.count({
      where: {
        key: { startsWith: "sms-" },
        dueAt: { gt: new Date() },
        status: "PENDING",
      },
    }),
    50,
  );
});

test("signup session cannot confirm; inbox-only secret is single-use", async () => {
  const f = await prisma.marketingResource.findUniqueOrThrow({
    where: { shop_kind_key: { shop, kind: "FLOW", key: "welcome" } },
  });
  const legacy = { ...(f.data as Record<string, unknown>), reviewed: true };
  delete (legacy as Record<string, unknown>).welcome;
  await prisma.marketingResource.update({
    where: { id: f.id },
    data: { enabled: true, data: store.json(legacy) },
  });
  const signup = await import("../app/api/marketing/storefront/route");
  const confirm = await import("../app/api/marketing/confirm/route");
  const response = await signup.POST(
    new Request("https://app.example/api/marketing/storefront", {
      method: "POST",
      headers: { origin: "https://store.example" },
      body: JSON.stringify({
        action: "signup",
        email: "signup@example.com",
        emailConsent: true,
      }),
    }),
  );
  assert.equal(response.status, 200);
  const data = await response.json();
  const attempt = (token: string) =>
    confirm.POST(
      new Request("https://app.example/api/marketing/confirm?token=" + token, {
        method: "POST",
      }),
    );
  assert.equal((await attempt(data.session)).status, 400);
  const email = await prisma.marketingMessage.findUniqueOrThrow({
    where: { key: "confirmation:" + data.session },
  });
  const secret = new URL(
    (email.content as { url: string }).url,
  ).searchParams.get("token")!;
  assert.notEqual(secret, data.session);
  assert.equal((await attempt(secret)).status, 200);
  assert.equal((await attempt(secret)).status, 400);
  assert.equal(
    (
      await prisma.marketingConsent.findUniqueOrThrow({
        where: {
          profileId_channel: { profileId: email.profileId, channel: "EMAIL" },
        },
      })
    ).status,
    "SUBSCRIBED",
  );
});

test("late consent resumes an existing B2B enrollment but imports never enroll", async () => {
  customer = {
    ...customer,
    id: "gid://shopify/Customer/12",
    legacyResourceId: "12",
    email: "late@example.com",
    tags: ["b2b"],
    emailMarketingConsent: {
      marketingState: "NOT_SUBSCRIBED",
      consentUpdatedAt: new Date().toISOString(),
    },
  };
  await ingest.ingestShopify("customer.tags_added", "tag-12", {
    customerId: customer.id,
    tags: ["b2b"],
    occurredAt: new Date().toISOString(),
  });
  await worker.runMarketing();
  const p = await prisma.marketingProfile.findUniqueOrThrow({
    where: { shop_shopifyId: { shop, shopifyId: "12" } },
  });
  let message = await prisma.marketingMessage.findFirstOrThrow({
    where: { profileId: p.id },
  });
  assert.equal(message.status, "CANCELLED");
  await ingest.ingestShopify(
    "customers_email_marketing_consent/update",
    "consent-12",
    {
      customer_id: 12,
      email_address: customer.email,
      email_marketing_consent: {
        state: "subscribed",
        consent_updated_at: new Date().toISOString(),
      },
    },
  );
  message = await prisma.marketingMessage.findUniqueOrThrow({
    where: { id: message.id },
  });
  assert.equal(message.status, "PENDING");
  await worker.runMarketing();
  assert.equal(
    (
      await prisma.marketingMessage.findUniqueOrThrow({
        where: { id: message.id },
      })
    ).status,
    "SENT",
  );
  const result = await ingest.importProfiles(
    [
      {
        email: "imported@example.com",
        shopifyId: "gid://shopify/Customer/13",
        tags: ["b2b"],
        emailStatus: "SUBSCRIBED",
        emailConsentAt: new Date().toISOString(),
        emailConsentSource: "test",
      },
    ],
    false,
  );
  assert.equal(result[0].status, "IMPORTED");
  await ingest.ingestShopify(
    "customers_email_marketing_consent/update",
    "consent-13",
    {
      customer_id: 13,
      email_address: "imported@example.com",
      email_marketing_consent: {
        state: "subscribed",
        consent_updated_at: new Date().toISOString(),
      },
    },
  );
  const imported = await prisma.marketingProfile.findUniqueOrThrow({
    where: { shop_shopifyId: { shop, shopifyId: "13" } },
  });
  assert.equal(
    await prisma.marketingMessage.count({ where: { profileId: imported.id } }),
    0,
  );
});

test("ingestion gate rejects signed events and transient rows do not hide flows", async () => {
  const route = await import("../app/api/marketing/webhooks/route");
  const raw = JSON.stringify({ id: 14, email: "paused@example.com" });
  process.env.MARKETING_INGEST_ENABLED = "false";
  try {
    const response = await route.POST(
      new Request("https://app.example/api/marketing/webhooks?source=shopify", {
        method: "POST",
        body: raw,
        headers: {
          "x-shopify-shop-domain": shop,
          "x-shopify-topic": "customers/create",
          "x-shopify-event-id": "gate-test",
          "x-shopify-hmac-sha256": crypto
            .createHmac("sha256", "test-secret")
            .update(raw)
            .digest("base64"),
        },
      }),
    );
    assert.equal(response.status, 503);
  } finally {
    process.env.MARKETING_INGEST_ENABLED = "true";
  }
  assert.equal(
    await prisma.marketingWebhookInbox.count({
      where: { key: { contains: "gate-test" } },
    }),
    0,
  );
  await prisma.marketingResource.createMany({
    data: Array.from({ length: 250 }, (_, i) => ({
      shop,
      kind: "RATE",
      key: "noise-" + i,
      name: "Transient",
      data: { count: 1 },
    })),
  });
  process.env.DASHBOARD_USERNAME = "staff";
  process.env.DASHBOARD_PASSWORD = "test-password";
  const api = await import("../app/api/marketing/route");
  const { CART_ABANDONMENT_STATE_KEY } = await import("../lib/marketing/cart-abandonment");
  const stateWhere = { shop, kind: "SYSTEM", key: CART_ABANDONMENT_STATE_KEY };
  const previousState = await prisma.marketingResource.findUnique({ where: { shop_kind_key: stateWhere } });
  const previousCandidates = await prisma.marketingResource.count({ where: { shop, kind: "CART_CANDIDATE", enabled: true } });
  const stateData = {
    cutoverAt: "2026-10-19T22:00:00Z", checkedAt: "2026-10-19T22:05:00Z",
    error: "Access denied for abandonmentByAbandonedCheckoutId field.",
    privateRecoveryUrl: "https://shop.example/private-recovery-token",
  };
  await prisma.marketingResource.upsert({ where: { shop_kind_key: stateWhere },
    create: { ...stateWhere, name: "Abandonment health", data: stateData }, update: { data: stateData } });
  await prisma.marketingResource.createMany({ data: [
    { shop, kind: "CART_CANDIDATE", key: "health-pending", name: "Candidate", enabled: true, data: { status: "PENDING", checkout: "private-token" } },
    { shop, kind: "CART_CANDIDATE", key: "health-done", name: "Candidate", enabled: false, data: { status: "ADMITTED" } },
    { shop: "other-health.myshopify.com", kind: "CART_CANDIDATE", key: "health-pending", name: "Candidate", enabled: true, data: { status: "PENDING" } },
  ] });
  try {
    const response = await api.GET(
      new Request("https://app.example/api/marketing", {
        headers: {
          authorization:
            "Basic " + Buffer.from("staff:test-password").toString("base64"),
        },
      }),
    );
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(
      data.resources.filter((r: { kind: string }) => r.kind === "FLOW").length,
      5,
    );
    assert.ok(!data.resources.some((r: { kind: string }) => r.kind === "RATE"));
    assert.deepEqual(data.health.cartAbandonment, {
      cutoverAt: stateData.cutoverAt, checkedAt: stateData.checkedAt,
      error: stateData.error, pending: previousCandidates + 1,
    });
  } finally {
    await prisma.marketingResource.deleteMany({ where: { kind: "CART_CANDIDATE", key: { in: ["health-pending", "health-done"] }, shop: { in: [shop, "other-health.myshopify.com"] } } });
    if (previousState) await prisma.marketingResource.update({ where: { id: previousState.id }, data: { data: store.json(previousState.data) } });
    else await prisma.marketingResource.delete({ where: { shop_kind_key: stateWhere } });
  }
});

test("absence snapshots preserve explicit consent and suppression provenance", async () => {
  const earlier = new Date(Date.now() - 86400000);
  const p = await store.atomic(async (tx) => {
    const profile = await store.identify(tx, { email: "consent-precedence@example.com" });
    await store.consent(tx, profile.id, "EMAIL", "SUBSCRIBED", "shopify", earlier);
    return profile;
  });
  await ingest.importProfiles([{ email: p.email!, emailStatus: "NEVER_SUBSCRIBED", emailConsentSource: "klaviyo:api" }], false);
  await store.atomic((tx) => store.consent(tx, p.id, "EMAIL", "NEVER_SUBSCRIBED", "shopify", new Date()));
  const saved = await prisma.marketingConsent.findUniqueOrThrow({ where: { profileId_channel: { profileId: p.id, channel: "EMAIL" } } });
  assert.equal(saved.status, "SUBSCRIBED");
  assert.equal(saved.source, "shopify");
  assert.equal(+saved.occurredAt, +earlier);
  await store.atomic((tx) => store.consent(tx, p.id, "EMAIL", "UNSUBSCRIBED", "unsubscribe-link", new Date()));
  const blocked = await prisma.marketingConsent.findUniqueOrThrow({ where: { id: saved.id } });
  await store.atomic((tx) => store.consent(tx, p.id, "EMAIL", "SUBSCRIBED", "shopify", new Date()));
  assert.deepEqual(await prisma.marketingConsent.findUniqueOrThrow({ where: { id: saved.id } }), blocked);
  const result = await ingest.importProfiles([{ email: "undated-consent@example.com", emailStatus: "NEVER_SUBSCRIBED" }], false);
  assert.ok(result.every((r) => r.status !== "ERROR"));
  const empty = await prisma.marketingProfile.findUniqueOrThrow({ where: { shop_email: { shop, email: "undated-consent@example.com" } }, include: { consents: true } });
  assert.equal(+empty.consents[0].occurredAt, 0);
  await store.atomic((tx) => store.consent(tx, empty.id, "EMAIL", "SUBSCRIBED", "shopify", earlier));
  assert.equal((await prisma.marketingConsent.findUniqueOrThrow({ where: { id: empty.consents[0].id } })).status, "SUBSCRIBED");
});

test("consent repair restores recorded signup only and is idempotent", async () => {
  const ids: string[] = [];
  for (const kind of ["verified", "suppressed", "optout", "unknown"]) {
    const p = await store.atomic(async (tx) => {
      const p = await store.identify(tx, { email: `repair-${kind}@example.com` });
      if (kind !== "unknown") await store.consent(tx, p.id, "EMAIL", "SUBSCRIBED", "storefront-single-opt-in-v1", new Date(Date.now() - 86400000));
      if (kind === "optout") await store.consent(tx, p.id, "EMAIL", "UNSUBSCRIBED", "unsubscribe-link", new Date());
      await tx.marketingConsent.upsert({
        where: { profileId_channel: { profileId: p.id, channel: "EMAIL" } },
        create: { profileId: p.id, channel: "EMAIL", status: "NEVER_SUBSCRIBED", source: "klaviyo:api", occurredAt: new Date() },
        update: { status: "NEVER_SUBSCRIBED", source: "klaviyo:api", occurredAt: new Date(), suppressed: kind === "suppressed" },
      });
      return p;
    });
    ids.push(p.id);
  }
  const sql = await readFile("prisma/migrations/20260922010000_repair_imported_consent/migration.sql", "utf8");
  await db.exec(sql);
  await db.exec(sql);
  const rows = await prisma.marketingConsent.findMany({ where: { profileId: { in: ids } } });
  for (let index = 0; index < ids.length; index++) {
    assert.equal(rows.find((r) => r.profileId === ids[index])?.status, index === 0 ? "SUBSCRIBED" : "NEVER_SUBSCRIBED");
  }
  assert.equal(await prisma.marketingEvent.count({ where: { profileId: { in: ids }, type: "CONSENT_RECONCILED" } }), 1);
  assert.equal(await prisma.marketingMessage.count({ where: { profileId: { in: ids } } }), 0);
});

test("suppression stays sticky and cancels pending messages", async () => {
  const p = await store.atomic(async (tx) => {
    const p = await store.identify(tx, { email: "suppress@example.com" });
    await store.consent(tx, p.id, "EMAIL", "SUBSCRIBED", "test", new Date());
    return p;
  });
  await prisma.marketingMessage.create({
    data: {
      shop,
      key: "suppression",
      profileId: p.id,
      channel: "EMAIL",
      subject: "Do not send",
      content: defaultContent,
      dueAt: new Date(),
    },
  });
  await store.atomic((tx) =>
    store.consent(tx, p.id, "EMAIL", "UNSUBSCRIBED", "test", new Date()),
  );
  await store.atomic((tx) =>
    store.consent(tx, p.id, "EMAIL", "SUBSCRIBED", "import", new Date()),
  );
  assert.equal(
    (
      await prisma.marketingMessage.findUniqueOrThrow({
        where: { key: "suppression" },
      })
    ).status,
    "CANCELLED",
  );
  assert.equal(
    (
      await prisma.marketingConsent.findUniqueOrThrow({
        where: { profileId_channel: { profileId: p.id, channel: "EMAIL" } },
      })
    ).suppressed,
    true,
  );
});

test("legacy cart branches stop after a purchase or checkout expiry", async () => {
  const f = await prisma.marketingResource.findUniqueOrThrow({
    where: { shop_kind_key: { shop, kind: "FLOW", key: "abandoned-cart" } },
  });
  await prisma.marketingResource.update({
    where: { id: f.id },
    data: { enabled: true, data: { ...(f.data as object), reviewed: true } },
  });
  const p = await store.atomic(async (tx) => {
    const p = await store.identify(tx, { email: "buyer@example.com" });
    await store.consent(tx, p.id, "EMAIL", "SUBSCRIBED", "test", new Date());
    return p;
  });
  await prisma.marketingProfile.update({
    where: { id: p.id },
    data: { lastOrderAt: new Date() },
  });
  for (const [key, age] of [
    ["purchased-cart", 60000],
    ["expired-cart", 4 * 86400000],
  ] as const)
    await prisma.marketingMessage.create({
      data: {
        shop,
        key,
        profileId: p.id,
        flowKey: "abandoned-cart",
        flowCondition: "ORDER_PLACED",
        triggerAt: new Date(Date.now() - age),
        channel: "EMAIL",
        subject: "Do not send cart",
        content: defaultContent,
        dueAt: new Date(),
      },
    });
  await worker.runMarketing();
  for (const key of ["purchased-cart", "expired-cart"])
    assert.equal(
      (await prisma.marketingMessage.findUniqueOrThrow({ where: { key } }))
        .status,
      "CANCELLED",
    );
});

test("send controls are rechecked between provider requests", async () => {
  // Isolate the batch from pending fixtures such as later welcome steps.
  await prisma.marketingMessage.updateMany({
    where: { status: "PENDING" },
    data: { status: "CANCELLED" },
  });
  const p = await store.atomic(async (tx) => {
    const p = await store.identify(tx, { email: "controls@example.com" });
    await store.consent(tx, p.id, "EMAIL", "SUBSCRIBED", "test", new Date());
    return p;
  });
  for (const key of ["control-a", "control-b"])
    await prisma.marketingMessage.create({
      data: {
        shop,
        key,
        profileId: p.id,
        channel: "EMAIL",
        subject: key,
        content: defaultContent,
        dueAt: new Date(),
      },
    });
  const mockFetch = globalThis.fetch;
  let attempts = 0;
  globalThis.fetch = async (input, init) => {
    attempts++;
    process.env.MARKETING_SEND_ENABLED = "false";
    return mockFetch(input, init);
  };
  try {
    await worker.runMarketing();
    assert.equal(attempts, 1);
    assert.equal(
      await prisma.marketingMessage.count({
        where: { key: { startsWith: "control-" }, status: "PENDING" },
      }),
      1,
    );
  } finally {
    process.env.MARKETING_SEND_ENABLED = "true";
    globalThis.fetch = mockFetch;
  }
  await worker.runMarketing();
  assert.equal(
    await prisma.marketingMessage.count({
      where: { key: { startsWith: "control-" }, status: "SENT" },
    }),
    2,
  );
});

test("uncertain provider outcomes are never retried automatically", async () => {
  const p = await prisma.marketingProfile.findUniqueOrThrow({
    where: { shop_email: { shop, email: "controls@example.com" } },
  });
  await prisma.marketingMessage.create({
    data: {
      shop,
      key: "uncertain",
      profileId: p.id,
      channel: "EMAIL",
      subject: "Uncertain",
      content: defaultContent,
      dueAt: new Date(),
    },
  });
  const mockFetch = globalThis.fetch;
  let attempts = 0;
  globalThis.fetch = async () => {
    attempts++;
    throw new Error("Synthetic connection loss");
  };
  try {
    await worker.runMarketing();
    await worker.runMarketing();
    assert.equal(attempts, 1);
    assert.equal(
      (
        await prisma.marketingMessage.findUniqueOrThrow({
          where: { key: "uncertain" },
        })
      ).status,
      "UNKNOWN",
    );
  } finally {
    globalThis.fetch = mockFetch;
  }
});

test("anonymous checkout events do not block the ingestion queue", async () => {
  await inbox.queueShopify("checkouts/create", "anonymous-checkout", {
    id: 1234,
    created_at: new Date().toISOString(),
    abandoned_checkout_url: "https://store.example/cart",
  });
  await inbox.processMarketingInbox();
  assert.equal(
    (
      await prisma.marketingWebhookInbox.findUniqueOrThrow({
        where: { shop_key: { shop, key: "anonymous-checkout" } },
      })
    ).status,
    "DONE",
  );
  assert.equal(
    (
      await prisma.marketingEvent.findUniqueOrThrow({
        where: { shop_key: { shop, key: "anonymous-checkout" } },
      })
    ).type,
    "CHECKOUT_UNIDENTIFIED",
  );
});

test("authoritative email identity ignores a phone owned by an older email profile", async () => {
  const old = await store.atomic(async (tx) => {
    const profile = await store.identify(tx, {
      email: "old-address@example.com",
      phone: "+15555550121",
    });
    await store.consent(
      tx,
      profile.id,
      "SMS_MARKETING",
      "SUBSCRIBED",
      "test",
      new Date(),
    );
    return profile;
  });
  const current = await store.atomic((tx) =>
    store.identify(tx, {
      email: "current-address@example.com",
      shopifyId: "121",
    }),
  );
  const resolved = await store.atomic((tx) =>
    store.identify(tx, {
      email: "current-address@example.com",
      phone: "+15555550121",
      shopifyId: "121",
      name: "Current Customer",
    }),
  );
  assert.equal(resolved.id, current.id);
  assert.equal(resolved.phone, null);
  assert.equal(resolved.name, "Current Customer");
  assert.equal(
    (
      await prisma.marketingProfile.findUniqueOrThrow({ where: { id: old.id } })
    ).phone,
    "+15555550121",
  );
  assert.equal(
    (
      await prisma.marketingConsent.findUniqueOrThrow({
        where: {
          profileId_channel: {
            profileId: old.id,
            channel: "SMS_MARKETING",
          },
        },
      })
    ).status,
    "SUBSCRIBED",
  );
});

test("marketing identity conflicts remain retryable without blocking inventory claims", async () => {
  const route = await import("../app/api/webhooks/shopify/orders-create/route");
  const raw = JSON.stringify({
    id: 900,
    customer: { id: 10, email: "changed@example.com" },
    email: "changed@example.com",
    created_at: new Date().toISOString(),
    line_items: [
      { variant_id: 700, product_id: 701, title: "Test coral", quantity: 1 },
    ],
  });
  const response = await route.POST(
    new Request("https://app.example/api/webhooks/shopify/orders-create", {
      method: "POST",
      body: raw,
      headers: {
        "x-shopify-shop-domain": shop,
        "x-shopify-hmac-sha256": crypto
          .createHmac("sha256", "test-secret")
          .update(raw)
          .digest("base64"),
      },
    }),
  );
  assert.equal(response.status, 200);
  assert.equal(
    await prisma.orderInventoryClaim.count({ where: { orderId: "900" } }),
    1,
  );
  await inbox.processMarketingInbox();
  const row = await prisma.marketingWebhookInbox.findUniqueOrThrow({
    where: { shop_key: { shop, key: "shopify:orders/create:900" } },
  });
  assert.equal(row.status, "PENDING");
  assert.match(row.error || "", /Identity change/);
  const { shopifyHold } = await import("../lib/marketing/inbox-safety");
  assert.equal(await shopifyHold(prisma, { shopifyId: "10" }), "recipient");
  assert.equal(await shopifyHold(prisma, { email: "changed@example.com" }), "recipient");
  assert.equal(await shopifyHold(prisma, { email: "independent@example.com" }), null);
  const result = await worker.runMarketing();
  assert.ok("inspected" in result);
  assert.equal(await inbox.inboxUnresolved(), 1);
});

test("repeated setup preserves saved B2B copy and uploaded artwork", async () => {
  const where = { shop_kind_key: { shop, kind: "FLOW", key: "b2b-welcome" } };
  const original = await prisma.marketingResource.findUniqueOrThrow({ where });
  const data = JSON.parse(JSON.stringify(original.data));
  data.steps[0].subject = "Custom wholesale welcome";
  data.steps[0].content.bodyHtml = "<p>Saved custom copy</p>";
  data.steps[0].content.footerTitle = "Thank you, wholesale partners";
  data.steps[0].content.footerText = "Reach our team for help.";
  data.steps[0].content.footerUnsubscribeText = "Prefer fewer emails?";
  data.steps[0].content.logo = "data:image/png;base64,aGVsbG8=";
  data.steps[0].content.footerImage = "data:image/png;base64,d29ybGQ=";
  await prisma.marketingResource.update({ where, data: { data } });
  await store.seed();
  await store.seed();
  const saved = await prisma.marketingResource.findUniqueOrThrow({ where });
  assert.deepEqual(saved.data, data);
  assert.equal(saved.enabled, original.enabled);
});

test("one-click unsubscribe suppresses email, cancels pending sends, and is repeatable", async () => {
  const p = await store.atomic(async (tx) => {
    const p = await store.identify(tx, { email: "oneclick@example.com" });
    await store.consent(tx, p.id, "EMAIL", "SUBSCRIBED", "test", new Date());
    return p;
  });
  const message = await prisma.marketingMessage.create({
    data: {
      shop,
      key: "oneclick-source",
      profileId: p.id,
      channel: "EMAIL",
      subject: "Test",
      content: defaultContent,
      dueAt: new Date(),
    },
  });
  const api = await import("../app/api/marketing/unsubscribe/route");
  const url =
    "https://app.example/api/marketing/unsubscribe?token=" + message.token;
  const request = () =>
    new Request(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "List-Unsubscribe=One-Click",
    });
  assert.equal((await api.POST(request())).status, 200);
  assert.equal((await api.POST(request())).status, 200);
  const resultConsent = await prisma.marketingConsent.findUniqueOrThrow({
    where: { profileId_channel: { profileId: p.id, channel: "EMAIL" } },
  });
  assert.equal(resultConsent.status, "UNSUBSCRIBED");
  assert.equal(resultConsent.suppressed, true);
  assert.ok(shopifyUnsubscribeUpdates.length >= 1);
  assert.equal((shopifyUnsubscribeUpdates.at(-1)?.emailMarketingConsent as { marketingState?: string })?.marketingState, "UNSUBSCRIBED");
  assert.equal(await prisma.marketingResource.count({ where: {
    kind: "SHOPIFY_EMAIL_UNSUBSCRIBE", key: p.id,
  } }), 0);
  assert.equal(
    (
      await prisma.marketingMessage.findUniqueOrThrow({
        where: { id: message.id },
      })
    ).status,
    "CANCELLED",
  );
  assert.equal(
    (
      await api.POST(
        new Request(
          "https://app.example/api/marketing/unsubscribe?token=invalid",
          { method: "POST" },
        ),
      )
    ).status,
    404,
  );
  const headers = sent[0].headers as Record<string, string>;
  assert.equal(headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  assert.match(headers["List-Unsubscribe"], /^<https:\/\//);
});

test("internal preview sends do not advertise a real unsubscribe subscription", async () => {
  const api = await import("../app/api/marketing/route");
  const result = await api.POST(
    new Request("https://app.example/api/marketing", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization:
          "Basic " + Buffer.from("staff:test-password").toString("base64"),
      },
      body: JSON.stringify({
        action: "test-email",
        to: "preview@example.com",
        subject: "Preview",
        content: defaultContent,
      }),
    }),
  );
  assert.equal(result.status, 200);
  assert.deepEqual(sent.at(-1)?.to, ["preview@example.com"]);
  const second = await api.POST(
    new Request("https://app.example/api/marketing", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Basic " + Buffer.from("staff:test-password").toString("base64"),
      },
      body: JSON.stringify({ action: "test-email", to: "second-preview@example.com", subject: "Preview", content: defaultContent }),
    }),
  );
  assert.equal(second.status, 200, "any entered test address can receive a preview");
  assert.deepEqual(sent.at(-1)?.to, ["second-preview@example.com"]);
  assert.equal(sent.at(-1)?.headers, undefined);
  assert.match(String(sent.at(-1)?.html), /unsubscribe\?preview=1/);
  const unsubscribe = await import("../app/api/marketing/unsubscribe/route");
  const info = await unsubscribe.GET(
    new Request("https://app.example/api/marketing/unsubscribe?preview=1"),
  );
  assert.equal(info.status, 200);
  assert.match(await info.text(), /No subscription was changed/);
});

test("manual inbox action requires login, respects ingestion switch, and never sends", async () => {
  const api = await import("../app/api/marketing/route");
  process.env.DASHBOARD_USERNAME = "staff";
  process.env.DASHBOARD_PASSWORD = "test-password";
  const request = (authorized = true, action = "process-inbox") =>
    new Request("https://app.example/api/marketing", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://app.example",
        ...(authorized
          ? {
              authorization:
                "Basic " +
                Buffer.from("staff:test-password").toString("base64"),
            }
          : {}),
      },
      body: JSON.stringify({ action }),
    });
  const previousIngest = process.env.MARKETING_INGEST_ENABLED;
  const beforeSent = sent.length;
  customer = {
    ...customer,
    id: "gid://shopify/Customer/990",
    legacyResourceId: "990",
    email: "manual@example.com",
    tags: [],
    emailMarketingConsent: {
      marketingState: "SUBSCRIBED",
      consentUpdatedAt: new Date().toISOString(),
    },
  };
  await inbox.queueShopify("customer.tags_removed", "manual-remove-990", {
    customerId: customer.id,
    tags: ["b2b"],
    occurredAt: new Date().toISOString(),
  });
  try {
    assert.equal((await api.POST(request(false))).status, 401);
    assert.equal((await api.POST(request(false, "retry-conflicted-order-updates"))).status, 401);
    process.env.MARKETING_INGEST_ENABLED = "false";
    assert.equal((await api.POST(request())).status, 409);
    assert.equal((await api.POST(request(true, "retry-conflicted-order-updates"))).status, 409);
    assert.equal(
      await prisma.marketingProfile.count({
        where: { shop, shopifyId: "990" },
      }),
      0,
    );
    process.env.MARKETING_INGEST_ENABLED = "true";
    const response = await api.POST(request());
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.ok(result.processed >= 1);
    assert.equal(typeof result.unresolved, "number");
    const profile = await prisma.marketingProfile.findUniqueOrThrow({
      where: { shop_shopifyId: { shop, shopifyId: "990" } },
      include: { consents: true },
    });
    assert.equal(profile.email, "manual@example.com");
    assert.deepEqual(profile.tags, []);
    assert.ok(
      profile.consents.some(
        (c) => c.channel === "EMAIL" && c.status === "SUBSCRIBED",
      ),
    );
    assert.equal(sent.length, beforeSent);
    assert.equal((await api.POST(request())).status, 200);
    assert.equal(sent.length, beforeSent);
    await inbox.queueShopify("orders/updated", "retry-identity-no-tag", {
      id: "identity-conflict-retry-order",
      tags: ["VIP"],
      customer: { id: "identity-conflict-customer", email: "new-order@example.com" },
    });
    await prisma.marketingWebhookInbox.update({
      where: { shop_key: { shop, key: "retry-identity-no-tag" } },
      data: {
        dueAt: new Date(Date.now() + 3600000),
        attempts: 7,
        error: "Identity conflict: email and Shopify customer belong to different profiles. No consent was transferred.",
      },
    });
    const retried = await api.POST(request(true, "retry-conflicted-order-updates"));
    assert.equal(retried.status, 200);
    assert.equal((await retried.json()).processed, 1);
    assert.equal((await prisma.marketingWebhookInbox.findUniqueOrThrow({
      where: { shop_key: { shop, key: "retry-identity-no-tag" } },
    })).status, "DONE");
    assert.equal(sent.length, beforeSent);
  } finally {
    if (previousIngest === undefined)
      delete process.env.MARKETING_INGEST_ENABLED;
    else process.env.MARKETING_INGEST_ENABLED = previousIngest;
  }
});

test("audience directory searches all contacts, pages without duplicates, and applies consent to saved groups", async () => {
  const { audienceDirectory } = await import("../lib/marketing/audiences");
  await prisma.marketingProfile.createMany({
    data: Array.from({ length: 30 }, (_, i) => ({
      id: "audience-test-" + String(i).padStart(2, "0"),
      shop,
      name: "Directory Fixture " + i,
      email: "directory-" + i + "@example.com",
      tags: i % 2 ? [] : ["b2b"],
      createdAt: new Date(1700000000000 + i * 1000),
    })),
  });
  await prisma.marketingConsent.createMany({
    data: Array.from({ length: 29 }, (_, i) => ({
      profileId: "audience-test-" + String(i).padStart(2, "0"),
      channel: "EMAIL",
      status: i === 0 ? "UNSUBSCRIBED" : "SUBSCRIBED",
      suppressed: i === 0 || i === 2,
      source: "test",
      occurredAt: new Date(),
    })),
  });
  const url = (extra = "") =>
    new URL(
      "https://app.example/api/marketing?view=audience&q=Directory%20Fixture" +
        extra,
    );
  const first = await audienceDirectory(url());
  assert.equal(first.total, 30);
  assert.equal(first.profiles.length, 25);
  assert.ok(first.nextCursor);
  const second = await audienceDirectory(url("&cursor=" + first.nextCursor));
  assert.equal(second.profiles.length, 5);
  assert.equal(second.nextCursor, null);
  assert.equal(
    new Set([...first.profiles, ...second.profiles].map((p) => p.id)).size,
    30,
  );
  const subscribers = await audienceDirectory(url("&status=subscribed"));
  assert.equal(subscribers.total, 27);
  assert.equal((await audienceDirectory(url("&status=blocked"))).total, 2);
  assert.equal((await audienceDirectory(url("&status=unsubscribed"))).total, 1);
  assert.equal(
    (await audienceDirectory(url("&status=not-subscribed"))).total,
    1,
  );
  assert.equal((await audienceDirectory(url("&b2b=true"))).total, 15);
  await prisma.marketingMessage.create({
    data: {
      shop,
      key: "audience-pending-flow",
      profileId: "audience-test-01",
      flowKey: "b2b-welcome",
      flowStep: 0,
      channel: "EMAIL",
      subject: "Pending wholesale welcome",
      content: defaultContent,
      status: "PENDING",
      dueAt: new Date(Date.now() + 3600000),
    },
  });
  await prisma.marketingMessage.create({
    data: {
      shop,
      key: "audience-pending-flow-later",
      profileId: "audience-test-01",
      flowKey: "b2b-welcome",
      flowStep: 1,
      channel: "EMAIL",
      subject: "Later wholesale follow-up",
      content: defaultContent,
      status: "PENDING",
      dueAt: new Date(Date.now() + 7200000),
    },
  });
  const pending = await audienceDirectory(url("&pendingFlow=all"));
  assert.equal(pending.total, 1);
  assert.equal(pending.profiles[0].id, "audience-test-01");
  assert.ok("pendingFlows" in pending.profiles[0]);
  if ("pendingFlows" in pending.profiles[0]) {
    assert.equal(pending.profiles[0].pendingFlows[0].key, "b2b-welcome");
    assert.equal(pending.profiles[0].pendingFlows[0].messages, 2);
    assert.equal(
      pending.profiles[0].pendingFlows[0].nextSubject,
      "Pending wholesale welcome",
    );
  }
  await assert.rejects(
    () => audienceDirectory(url("&pendingFlow=missing")),
    /valid pending flow/,
  );
  const b2b = await audienceDirectory(url("&group=b2b"));
  assert.equal(b2b.total, 13);
  assert.ok(
    b2b.profiles.every(
      (p) =>
        p.tags.includes("b2b") &&
        p.consents.some(
          (c) =>
            c.channel === "EMAIL" && c.status === "SUBSCRIBED" && !c.suppressed,
        ),
    ),
  );
  await assert.rejects(
    () => audienceDirectory(url("&group=missing")),
    /no longer available/,
  );
  await assert.rejects(
    () => audienceDirectory(url("&status=invalid")),
    /valid email status/,
  );
  assert.equal(
    (
      await audienceDirectory(
        new URL(
          "https://app.example/api/marketing?view=audience&q=directory-28@example.com",
        ),
      )
    ).total,
    1,
  );
});

test("contact panel exposes readable history without delivery tokens or email artwork", async () => {
  const { contactDetails } = await import("../lib/marketing/audiences");
  const profile = await prisma.marketingProfile.findFirstOrThrow({
    where: { shop, shopifyId: "10" },
  });
  const detail = await contactDetails(profile.id);
  assert.ok(detail);
  assert.ok(detail.messages.length);
  assert.ok(detail.messages.every((m) => !("token" in m) && !("content" in m)));
  assert.ok(
    detail.events.every((e) =>
      Object.keys(e.payload).every((k) =>
        ["channel", "status", "ignored", "tags"].includes(k),
      ),
    ),
  );
  assert.equal(await contactDetails("nonexistent-contact"), null);
});

test("saving business settings preserves independently saved operational controls", async () => {
  const api = await import("../app/api/marketing/route");
  const send = (settings: unknown) =>
    api.POST(
      new Request("https://app.example/api/marketing", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization:
            "Basic " + Buffer.from("staff:test-password").toString("base64"),
          origin: "https://app.example",
        },
        body: JSON.stringify({ action: "save-settings", settings }),
      }),
    );
  const baseline = {
    sendingEnabled: false,
    ingestEnabled: true,
    migrationConfirmed: false,
    formEnabled: false,
  };
  assert.equal((await send({ operations: baseline })).status, 200);
  const business = await send({
    organizationName: "Settings Test",
    postalAddress: "100 Test Avenue",
  });
  assert.equal(business.status, 200);
  assert.deepEqual((await business.json()).settings.operations, baseline);
  const sync = await send({ operations: { ingestEnabled: false } });
  const result = await sync.json();
  assert.equal(result.settings.organizationName, "Settings Test");
  assert.equal(result.settings.postalAddress, "100 Test Avenue");
  assert.deepEqual(result.settings.operations, {
    ...baseline,
    ingestEnabled: false,
  });
});

test("manual delivery respects sending gates, sends due messages once, and preserves future schedules", async () => {
  const api = await import("../app/api/marketing/route");
  const request = (authorized = true) =>
    new Request("https://app.example/api/marketing", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://app.example",
        ...(authorized
          ? {
              authorization:
                "Basic " +
                Buffer.from("staff:test-password").toString("base64"),
            }
          : {}),
      },
      body: JSON.stringify({ action: "run-delivery" }),
    });
  assert.equal((await api.POST(request(false))).status, 401);
  // Isolate the delivery queue from earlier failure scenarios in this disposable database.
  await prisma.marketingMessage.updateMany({
    where: { status: "PENDING" },
    data: { status: "CANCELLED" },
  });
  await prisma.marketingWebhookInbox.updateMany({
    where: { status: { not: "DONE" } },
    data: { status: "DONE" },
  });
  await prisma.marketingCampaign.updateMany({
    where: { status: { in: ["SCHEDULED", "SENDING"] } },
    data: { status: "CANCELLED" },
  });
  const controls = {
    sendingEnabled: false,
    migrationConfirmed: true,
    ingestEnabled: true,
    formEnabled: false,
  };
  await prisma.marketingResource.update({
    where: { shop_kind_key: { shop, kind: "SETTINGS", key: "global" } },
    data: {
      data: {
        organizationName: "Test",
        postalAddress: "100 Test Avenue",
        operations: controls,
      },
    },
  });
  customer = {
    ...customer,
    id: "gid://shopify/Customer/991",
    legacyResourceId: "991",
    email: "manual-delivery@example.com",
    tags: ["b2b"],
    emailMarketingConsent: {
      marketingState: "SUBSCRIBED",
      consentUpdatedAt: new Date().toISOString(),
    },
  };
  await ingest.ingestShopify("customer.tags_added", "manual-delivery-tag", {
    customerId: customer.id,
    tags: ["b2b"],
    occurredAt: new Date().toISOString(),
  });
  const profile = await prisma.marketingProfile.findUniqueOrThrow({
    where: { shop_shopifyId: { shop, shopifyId: "991" } },
  });
  const due = await prisma.marketingMessage.findFirstOrThrow({
    where: { profileId: profile.id, flowKey: "b2b-welcome" },
  });
  const futureAt = new Date(Date.now() + 86400000);
  const future = await prisma.marketingMessage.create({
    data: {
      shop,
      key: "manual-delivery-future",
      profileId: profile.id,
      flowKey: "b2b-welcome",
      flowStep: 1,
      channel: "EMAIL",
      subject: "Tomorrow",
      content: store.json(defaultContent),
      dueAt: futureAt,
    },
  });
  const sentBefore = sent.length;
  const paused = await api.POST(request());
  assert.equal(paused.status, 200);
  assert.ok((await paused.json()).skipped);
  assert.equal(sent.length, sentBefore);
  await prisma.marketingResource.update({
    where: { shop_kind_key: { shop, kind: "SETTINGS", key: "global" } },
    data: {
      data: {
        organizationName: "Test",
        postalAddress: "100 Test Avenue",
        operations: { ...controls, sendingEnabled: true },
      },
    },
  });
  const delivered = await api.POST(request());
  assert.equal(delivered.status, 200);
  assert.equal((await delivered.json()).sent, 1);
  assert.equal(
    (await prisma.marketingMessage.findUniqueOrThrow({ where: { id: due.id } }))
      .status,
    "SENT",
  );
  assert.equal((await api.POST(request())).status, 200);
  assert.equal(sent.length, sentBefore + 1);
  const waiting = await prisma.marketingMessage.findUniqueOrThrow({
    where: { id: future.id },
  });
  assert.equal(waiting.status, "PENDING");
  assert.equal(waiting.dueAt.toISOString(), futureAt.toISOString());
  assert.equal(waiting.attempts, 0);
});

test("stock alerts baseline per variant, use strict threshold, deduplicate and reset after recovery", async () => {
  const { observeStock, readStock, lowStock } = await import(
    "../lib/marketing/stock"
  );
  const { defaultStockConfig } = await import("../lib/marketing/stock-config");
  const { validateFlow } = await import("../lib/marketing/flow-config");
  const stock = {
    ...defaultStockConfig,
    recipientEmail: "stock-staff@example.com",
    recipientPhone: "+16575550123",
    smsConsentConfirmed: true,
  };
  const data = validateFlow("low-stock", { reviewed: true, stock });
  const flow = await prisma.marketingResource.update({
    where: { shop_kind_key: { shop, kind: "FLOW", key: "low-stock" } },
    data: { enabled: true, data: store.json(data) },
  });
  const variant = {
    id: "gid://shopify/ProductVariant/700",
    title: "Small",
    inventoryQuantity: 5,
    inventoryItem: { tracked: true },
    product: {
      id: "gid://shopify/Product/70",
      title: "T5 coral",
      handle: "t5-coral",
    },
  };
  let clock = Date.now() - 60000;
  const observe = (quantity: number, id = variant.id) =>
    observeStock(
      stock,
      { ...variant, id, inventoryQuantity: quantity },
      new Date((clock += 1000)),
      JSON.stringify(flow.data),
    );
  assert.equal(await observe(5), 0);
  assert.equal(await observe(4), 2);
  assert.equal(await observe(3), 0);
  assert.equal(await observe(2), 0);
  assert.equal(
    await observe(3),
    0,
    "an increase that remains low does not re-alert",
  );
  assert.equal(
    await observe(0, "gid://shopify/ProductVariant/701"),
    0,
    "initial low stock is a baseline",
  );
  assert.equal(
    await observeStock(
      stock,
      { ...variant, inventoryQuantity: 4 },
      new Date(clock - 10000),
      JSON.stringify(flow.data),
    ),
    0,
    "old snapshots are ignored",
  );
  const messages = await prisma.marketingMessage.findMany({
    where: { shop: store.shop(), flowKey: "low-stock" },
  });
  assert.equal(messages.length, 2);
  assert.deepEqual(messages.map((m) => m.channel).sort(), [
    "EMAIL",
    "SMS_TRANSACTIONAL",
  ]);
  assert.match((messages[0].content as { body: string }).body, /4/);
  assert.equal(
    (messages[0].content as { url: string }).url,
    "https://audit.myshopify.com/products/t5-coral",
  );
  assert.equal(await observe(5), 0);
  assert.equal(
    await prisma.marketingMessage.count({
      where: { shop: store.shop(), flowKey: "low-stock", status: "CANCELLED" },
    }),
    2,
  );
  assert.equal(await observe(4), 2);
  assert.equal(await observe(4), 0);
  assert.equal(
    await prisma.marketingMessage.count({ where: { shop: store.shop(), flowKey: "low-stock" } }),
    4,
  );
  assert.equal(
    await observeStock(
      stock,
      {
        ...variant,
        id: "gid://shopify/ProductVariant/702",
        inventoryItem: { tracked: false },
      },
      new Date((clock += 1000)),
      JSON.stringify(flow.data),
    ),
    0,
  );

  const previousFetch = globalThis.fetch;
  let pages = 0;
  globalThis.fetch = async (input, init) => {
    if (String(input).includes("/graphql.json")) {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.variables.query, "collection:488202338530");
      pages++;
      return Response.json({
        data: {
          collection: {
            id: "gid://shopify/Collection/488202338530",
            title: "T5 Tank",
          },
          productVariants: {
            nodes: body.variables.after
              ? []
              : [{ ...variant, inventoryQuantity: 4 }],
            pageInfo: {
              hasNextPage: !body.variables.after,
              endCursor: body.variables.after ? null : "page2",
            },
          },
        },
      });
    }
    return previousFetch(input, init);
  };
  try {
    assert.equal((await readStock(stock)).variants.length, 1);
    assert.equal(pages, 2, "collection variants are paginated");
    // The normal worker sends the staff email without subscribing staff to marketing.
    await prisma.marketingMessage.updateMany({
      where: { flowKey: { not: "low-stock" }, status: "PENDING" },
      data: { status: "CANCELLED" },
    });
    const before = sent.length;
    await worker.runMarketing();
    assert.equal(sent.length, before + 1);
    assert.deepEqual(sent.at(-1)?.to, ["stock-staff@example.com"]);
    const staff = await prisma.marketingProfile.findFirstOrThrow({
      where: { email: stock.recipientEmail },
    });
    assert.equal(
      await prisma.marketingConsent.count({
        where: { profileId: staff.id, channel: "EMAIL" },
      }),
      0,
    );
    await new Promise((resolve) => setTimeout(resolve, 2));
    clock = Date.now() - 1000;
    assert.equal(await observe(5), 0);
    await new Promise((resolve) => setTimeout(resolve, 2));
    clock = Date.now() - 1000;
    assert.equal(await observe(4), 2);
    await store.atomic((tx) =>
      store.consent(
        tx,
        staff.id,
        "EMAIL",
        "UNSUBSCRIBED",
        "staff",
        new Date(),
        "Staff suppression",
      ),
    );
    await worker.runMarketing();
    assert.equal(
      sent.length,
      before + 1,
      "suppressed staff email must not send",
    );
    await prisma.marketingResource.update({
      where: { id: flow.id },
      data: { enabled: false },
    });
    const pageCount = pages;
    assert.ok("skipped" in (await lowStock()));
    assert.equal(pages, pageCount, "paused flow makes no Shopify requests");
  } finally {
    globalThis.fetch = previousFetch;
    await prisma.marketingResource.update({
      where: { id: flow.id },
      data: { enabled: false },
    });
    await prisma.marketingMessage.updateMany({
      where: { shop: store.shop(), flowKey: "low-stock", status: "PENDING" },
      data: { status: "CANCELLED" },
    });
  }
});

test("stock checks require login, previews never enroll, and Shopify failures do not block other email", async () => {
  const api = await import("../app/api/marketing/route");
  const { defaultStockConfig } = await import("../lib/marketing/stock-config");
  const { validateFlow } = await import("../lib/marketing/flow-config");
  const stock = { ...defaultStockConfig, smsEnabled: false };
  const request = (action: string, authorized = true) =>
    new Request("https://app.example/api/marketing", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://app.example",
        ...(authorized
          ? {
              authorization:
                "Basic " +
                Buffer.from("staff:test-password").toString("base64"),
            }
          : {}),
      },
      body: JSON.stringify({ action, stock }),
    });
  assert.equal((await api.POST(request("preview-stock", false))).status, 401);
  assert.equal((await api.POST(request("check-stock", false))).status, 401);
  const beforeMessages = await prisma.marketingMessage.count();
  const beforeState = await prisma.marketingResource.count({
    where: { kind: "STOCK" },
  });
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) =>
    String(input).includes("/graphql.json")
      ? Response.json({
          data: {
            collection: {
              id: "gid://shopify/Collection/488202338530",
              title: "T5 Tank",
            },
            productVariants: {
              nodes: [],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          },
        })
      : previousFetch(input, init);
  try {
    const preview = await api.POST(request("preview-stock"));
    assert.equal(preview.status, 200);
    assert.equal((await preview.json()).checked, 0);
    assert.equal(await prisma.marketingMessage.count(), beforeMessages);
    assert.equal(
      await prisma.marketingResource.count({ where: { kind: "STOCK" } }),
      beforeState,
    );
    await prisma.marketingResource.update({
      where: { shop_kind_key: { shop, kind: "FLOW", key: "low-stock" } },
      data: {
        enabled: true,
        data: store.json(validateFlow("low-stock", { reviewed: true, stock })),
      },
    });
    globalThis.fetch = async (input, init) => {
      if (String(input).includes("/graphql.json"))
        throw new Error("Shopify test outage");
      return previousFetch(input, init);
    };
    const p = await store.atomic(async (tx) => {
      const p = await store.identify(tx, {
        email: "stock-outage-independent@example.com",
      });
      await store.consent(tx, p.id, "EMAIL", "SUBSCRIBED", "test", new Date());
      return p;
    });
    await prisma.marketingMessage.create({
      data: {
        shop,
        key: "stock-outage-independent",
        profileId: p.id,
        channel: "EMAIL",
        subject: "Independent message",
        content: store.json(defaultContent),
        dueAt: new Date(),
      },
    });
    const beforeSent = sent.length;
    await worker.runMarketing();
    assert.equal(sent.length, beforeSent + 1);
    const status = await prisma.marketingResource.findUniqueOrThrow({
      where: { shop_kind_key: { shop, kind: "SYSTEM", key: "stock-check" } },
    });
    assert.match(String((status.data as { error: string }).error), /outage/);
  } finally {
    globalThis.fetch = previousFetch;
    await prisma.marketingResource.update({
      where: { shop_kind_key: { shop, kind: "FLOW", key: "low-stock" } },
      data: { enabled: false },
    });
  }
});

test("cart v1 uses sequential waits, both purchase-history branches, real coupons and duplicate protection", async () => {
  const { resolveCartContent } = await import("../lib/marketing/cart-storage");
  const { cartDraft } = await import("../lib/marketing/cart-config");
  const { validateFlow } = await import("../lib/marketing/flow-config");
  const {
    cartCoupon,
    cartDependency,
    cartCheckoutKey,
    loadCart,
    rankedProducts,
  } = await import("../lib/marketing/cart");
  const savedFetch = globalThis.fetch;
  let latestOrder: string | null = null,
    couponCreates = 0;
  const discounts = new Map<string, { id: string; title: string }>();
  const couponInputs: Record<string, unknown>[] = [];
  globalThis.fetch = async (input, init) => {
    if (String(input).includes("/graphql.json")) {
      const b = JSON.parse(String(init?.body));
      if (b.query.includes("CartOrderCheck"))
        return Response.json({
          data: {
            orders: { nodes: latestOrder ? [{ createdAt: latestOrder }] : [] },
          },
        });
      if (b.query.includes("CartAvailability")) return Response.json({ data: { nodes: b.variables.ids.map(() => ({ status: "ACTIVE", onlineStoreUrl: "https://coralsanonymous.com/products/coral", title: "Coral", variants: { nodes: [{ availableForSale: true }] } })) } });
      if (b.query.includes("CartProducts"))
        return Response.json({
          data: {
            nodes: b.variables.ids.map((id: string) => ({
              id,
              title: "Cart coral",
              onlineStoreUrl: "https://coralsanonymous.com/products/coral",
              status: "ACTIVE",
              tracksInventory: true,
              totalInventory: 3,
              variants: {
                nodes: [
                  {
                    availableForSale: true,
                    price: "25.00",
                    compareAtPrice: "50.00",
                  },
                ],
              },
            })),
          },
        });
      if (b.query.includes("CartCouponLookup")) {
        const d = discounts.get(b.variables.code);
        return Response.json({
          data: {
            codeDiscountNodeByCode: d
              ? { id: d.id, codeDiscount: { title: d.title } }
              : null,
          },
        });
      }
      if (b.query.includes("CartCouponCreate")) {
        couponCreates++;
        couponInputs.push(b.variables.input);
        const d = {
          id: "discount-" + couponCreates,
          title: b.variables.input.title,
        };
        discounts.set(b.variables.input.code, d);
        return Response.json({
          data: {
            discountCodeBasicCreate: { codeDiscountNode: d, userErrors: [] },
          },
        });
      }
    }
    return savedFetch(input, init);
  };
  const row = await prisma.marketingResource.findUniqueOrThrow({
    where: { shop_kind_key: { shop, kind: "FLOW", key: "abandoned-cart" } },
  });
  const original = row.data,
    originalEnabled = row.enabled;
  const f = validateFlow("abandoned-cart", cartDraft(original as never));
  f.reviewed = true;
  f.steps[0].minutes = 0;
  f.branchMinutes = 1440;
  f.cart!.sendStartHour = 0; f.cart!.sendEndHour = 24;
  const profiles: string[] = [];
  const make = async (n: string, sms = false) => {
    const p = await store.atomic((tx) =>
      store.identify(tx, {
        email: n + "@example.com",
        ...(sms ? { phone: "+1657555" + n.slice(-4) } : {}),
      }),
    );
    profiles.push(p.id);
    await store.atomic((tx) =>
      store.consent(tx, p.id, "EMAIL", "SUBSCRIBED", "test", new Date()),
    );
    if (sms)
      await store.atomic((tx) =>
        store.consent(
          tx,
          p.id,
          "SMS_MARKETING",
          "SUBSCRIBED",
          "test",
          new Date(),
        ),
      );
    const created = new Date(Date.now() - 60000).toISOString();
    await ingest.ingestShopify("checkouts/create", "cart-test-" + n, {
      id: n,
      token: n,
      email: n + "@example.com",
      created_at: created,
      abandoned_checkout_url: "https://coralsanonymous.com/checkouts/" + n,
      currency: "USD", subtotal_price: "150.00",
      line_items: [{ product_id: "111", title: "Coral", quantity: 1, price: "150.00", discount_allocations: [] }],
    });
    await store.atomic(tx => enrollCartFixture(tx, p.id, n, new Date(created), f,
      "https://coralsanonymous.com/checkouts/" + n, [{ product_id: "111" }]));
    return p;
  };
  try {
    await prisma.marketingResource.update({
      where: { id: row.id },
      data: { enabled: true, data: store.json(f) },
    });
    const p = await make("cart1001");
    let messages = await prisma.marketingMessage.findMany({
      where: { profileId: p.id },
      orderBy: { dueAt: "asc" },
    });
    assert.equal(messages.length, 2, "no SMS delay for email-only subscriber");
    await ingest.ingestShopify("checkouts/update", "cart-update-1001", {
      token: "cart1001",
      email: p.email!,
      created_at: new Date(Date.now() - 60000).toISOString(),
      abandoned_checkout_url: "https://coralsanonymous.com/checkouts/cart1001",
    });
    assert.equal(
      await prisma.marketingMessage.count({ where: { profileId: p.id } }),
      2,
    );
    const initialDue = +(await prisma.marketingMessage.findUniqueOrThrow({ where: { id: messages[0].id } })).dueAt;
    f.steps[0].subject = "Updated queued cart subject";
    f.steps[0].minutes = 20;
    f.branchMinutes = 120;
    await prisma.marketingResource.update({
      where: { id: row.id },
      data: { data: store.json(f) },
    });
    await worker.runMarketing();
    const first = await prisma.marketingMessage.findUniqueOrThrow({
      where: { id: messages[0].id },
    });
    assert.equal(first.status, "SENT");
    assert.equal(first.subject, "Updated queued cart subject");
    assert.equal(
      +first.dueAt,
      initialDue,
      "an entered wait keeps its deadline",
    );
    const waiting = await prisma.marketingMessage.findUniqueOrThrow({
      where: { id: messages[1].id },
    });
    assert.ok(
      Math.abs(+waiting.dueAt - (+first.sentAt! + 120 * 60000)) < 2000,
      "next wait uses the current duration",
    );
    f.steps[0].minutes = 0;
    f.branchMinutes = 1440;
    await prisma.marketingResource.update({
      where: { id: row.id },
      data: { data: store.json(f) },
    });
    assert.equal(
      +(
        await prisma.marketingMessage.findUniqueOrThrow({
          where: { id: waiting.id },
        })
      ).dueAt,
      +waiting.dueAt,
    );
    assert.equal((await resolveCartContent(prisma, shop, first.content)).products!.length, 1);
    const { contactDetails } = await import("../lib/marketing/audiences");
    const detail = await contactDetails(p.id);
    const progress = detail!.flowProgress.find(
      (f) => f.flowKey === "abandoned-cart",
    )!;
    assert.equal(progress.state, "Waiting for next step");
    assert.equal(progress.sentCount, 1);
    assert.equal(progress.lastSent?.label, "First reminder");
    assert.equal(progress.next?.branchPending, true);
    await worker.runMarketing();
    assert.equal(
      (
        await prisma.marketingMessage.findUniqueOrThrow({
          where: { id: waiting.id },
        })
      ).status,
      "PENDING",
      "worker must not send a future follow-up early",
    );
    const final = messages[1];
    await prisma.marketingMessage.update({
      where: { id: first.id },
      data: { sentAt: new Date(Date.now() - 25 * 3600000) },
    });
    await prisma.marketingMessage.update({
      where: { id: final.id },
      data: { dueAt: new Date(Date.now() - 1000) },
    });
    await prisma.marketingResource.update({ where: { shop_kind_key: { shop, kind: "CART_WAIT", key: final.id } }, data: { data: { dueAt: new Date(Date.now() - 1000).toISOString() } } });
    await worker.runMarketing();
    const last = await prisma.marketingMessage.findUniqueOrThrow({
      where: { id: final.id },
    });
    assert.equal(last.status, "SENT");
    assert.equal(last.flowCondition, "cart-v1:final-no");
    assert.match(
      (await resolveCartContent(prisma, shop, last.content)).couponCode!,
      /^AC300-[A-Z2-9]{8}$/,
    );
    assert.equal(couponCreates, 1);
    assert.equal(
      await cartCoupon(last.id),
      (await resolveCartContent(prisma, shop, last.content)).couponCode,
    );
    assert.equal(couponCreates, 1, "retry reuses discount");
    assert.deepEqual(couponInputs[0].context, { all: "ALL" });
    assert.deepEqual(couponInputs[0].customerGets, {
      value: { percentage: 0.1 },
      items: { all: true },
    });
    assert.equal(couponInputs[0].usageLimit, 1);
    assert.deepEqual(couponInputs[0].combinesWith, {
      orderDiscounts: false,
      productDiscounts: false,
      shippingDiscounts: false,
    });
    assert.equal(
      new Date(String(couponInputs[0].endsAt)).getUTCFullYear(),
      new Date(String(couponInputs[0].startsAt)).getUTCFullYear() + 1,
    );

    const p2 = await make("cart1002");
    latestOrder = new Date(Date.now() - 5 * 86400000).toISOString();
    await worker.runMarketing();
    messages = await prisma.marketingMessage.findMany({
      where: { profileId: p2.id },
      orderBy: { dueAt: "asc" },
    });
    const first2 = messages.find((m) => m.flowCondition === "cart-v1:first")!;
    const final2 = messages.find((m) => m.flowCondition === "cart-v1:final")!;
    await prisma.marketingMessage.update({
      where: { id: first2.id },
      data: { sentAt: new Date(Date.now() - 25 * 3600000) },
    });
    await prisma.marketingMessage.update({
      where: { id: final2.id },
      data: { dueAt: new Date(Date.now() - 1000) },
    });
    await prisma.marketingResource.update({ where: { shop_kind_key: { shop, kind: "CART_WAIT", key: final2.id } }, data: { data: { dueAt: new Date(Date.now() - 1000).toISOString() } } });
    await worker.runMarketing();
    const yes = await prisma.marketingMessage.findUniqueOrThrow({
      where: { id: final2.id },
    });
    assert.equal(yes.status, "SENT");
    assert.equal(yes.flowCondition, "cart-v1:final-yes");
    assert.equal(
      (await resolveCartContent(prisma, shop, yes.content)).couponCode,
      undefined,
    );
    assert.equal(couponCreates, 1);

    latestOrder = null;
    Object.assign(process.env, { MARKETING_SMS_GATEWAY_URL: "https://sms.example", MARKETING_SMS_GATEWAY_KEY: "test", MARKETING_SMS_WEBHOOK_SECRET: "test" });
    const p3 = await make("cart1003", true);
    delete process.env.MARKETING_SMS_GATEWAY_URL;
    delete process.env.MARKETING_SMS_GATEWAY_KEY;
    delete process.env.MARKETING_SMS_WEBHOOK_SECRET;
    const sms = await prisma.marketingMessage.findFirstOrThrow({
      where: { profileId: p3.id, channel: "SMS_MARKETING" },
    });
    const email = await prisma.marketingMessage.findFirstOrThrow({
      where: { profileId: p3.id, flowCondition: "cart-v1:first" },
    });
    const run = await loadCart(email.key);
    assert.ok(
      await store.atomic((tx) => cartDependency(tx, email, run)),
      "email waits for the SMS branch",
    );
    latestOrder = new Date().toISOString();
    await prisma.marketingMessage.updateMany({
      where: { profileId: p3.id },
      data: { dueAt: new Date(Date.now() - 1000) },
    });
    await worker.runMarketing();
    assert.equal(
      await prisma.marketingMessage.count({
        where: { profileId: p3.id, status: "SENT" },
      }),
      0,
    );
    assert.equal(
      (
        await prisma.marketingMessage.findUniqueOrThrow({
          where: { id: sms.id },
        })
      ).status,
      "CANCELLED",
    );

    // A different checkout can re-enter immediately; cart recovery is independent of recent email.
    latestOrder = null;
    await ingest.ingestShopify("checkouts/create", "cart-reentry", {
      token: "cart-second-checkout",
      email: p.email!,
      created_at: new Date(Date.now() - 1000).toISOString(),
      abandoned_checkout_url: "https://coralsanonymous.com/checkouts/second",
      currency: "USD", subtotal_price: "150.00",
      line_items: [{ product_id: "111", title: "Coral", quantity: 1, price: "150.00", discount_allocations: [] }],
    });
    await store.atomic(tx => enrollCartFixture(tx, p.id, "cart-second-checkout", new Date(Date.now() - 1000), f,
      "https://coralsanonymous.com/checkouts/second", [{ product_id: "111" }]));
    assert.equal(
      await prisma.marketingMessage.count({ where: { profileId: p.id } }),
      4,
    );
    await worker.runMarketing();
    const spaced = await prisma.marketingMessage.findFirstOrThrow({
      where: {
        profileId: p.id,
        flowCondition: "cart-v1:first",
        status: "SENT",
      },
      orderBy: { triggerAt: "desc" },
    });
    assert.equal(spaced.error, null);

    const p4 = await make("cart1004");
    await store.atomic((tx) =>
      store.record(tx, {
        key: "external-email-receipt",
        type: "EXTERNAL_EMAIL_SENT",
        payload: { email: p4.email },
        occurredAt: new Date(),
      }),
    );
    await worker.runMarketing();
    const externalWait = await prisma.marketingMessage.findFirstOrThrow({
      where: { profileId: p4.id, flowCondition: "cart-v1:first" },
    });
    assert.equal(externalWait.status, "SENT", "External email receipts do not delay cart recovery");
    assert.equal(externalWait.error, null);

    // A lost mutation response does not create a second discount on retry.
    const fetchBeforeLoss = globalThis.fetch;
    let lost = true;
    globalThis.fetch = async (input, init) => {
      const response = await fetchBeforeLoss(input, init);
      if (
        lost &&
        String(input).includes("/graphql.json") &&
        String(init?.body).includes("CartCouponCreate")
      ) {
        lost = false;
        throw new Error("simulated lost response");
      }
      return response;
    };
    const beforeCreates = couponCreates;
    await assert.rejects(cartCoupon("coupon-lost-response"));
    const recovered = await cartCoupon("coupon-lost-response");
    assert.match(recovered, /^AC300-/);
    assert.equal(couponCreates, beforeCreates + 1);
    globalThis.fetch = fetchBeforeLoss;
    assert.deepEqual(
      rankedProducts(
        ["1", "2"],
        new Map([
          ["2", 5],
          ["3", 4],
        ]),
        new Map([
          ["4", 8],
          ["3", 2],
        ]),
      ),
      ["1", "2", "4", "3"],
    );

    const revived = await store.atomic(async (tx) => {
      const profile = await store.identify(tx, {
        email: "revived-checkout@example.com",
      });
      await store.consent(
        tx,
        profile.id,
        "EMAIL",
        "SUBSCRIBED",
        "test",
        new Date(),
      );
      return profile;
    });
    profiles.push(revived.id);
    const checkoutCreatedAt = new Date(Date.now() - 60 * 86400000);
    const legacyRoot = cartCheckoutKey(revived.id, "revived-token");
    await prisma.marketingResource.create({ data: { shop, kind: "CART_RUN", key: legacyRoot, name: "Legacy checkout recovery",
      data: store.json({ profileId: revived.id, config: f, url: "https://coralsanonymous.com/checkouts/revived-token",
        observedAt: checkoutCreatedAt.toISOString(), productIds: ["1"], merchandise: { currency: "USD", subtotalCents: 15000, merchandiseLines: 1 } }) } });
    for (const stage of ["first", "final"]) await prisma.marketingMessage.create({ data: {
      shop, profileId: revived.id, key: legacyRoot + ":" + stage, flowKey: "abandoned-cart", flowCondition: "cart-v1:" + stage,
      channel: "EMAIL", subject: "Legacy cart", content: defaultContent, status: "SENT", triggerAt: checkoutCreatedAt,
      dueAt: checkoutCreatedAt, sentAt: checkoutCreatedAt,
    } });
    const checkoutUpdatedAt = new Date();
    await ingest.ingestShopify("checkouts/update", "revived-update", {
      token: "revived-token",
      email: "revived-checkout@example.com",
      created_at: checkoutCreatedAt.toISOString(),
      updated_at: checkoutUpdatedAt.toISOString(),
      abandoned_checkout_url:
        "https://coralsanonymous.com/checkouts/revived-token",
      currency: "USD", subtotal_price: "150.00",
      line_items: [{ product_id: "1", title: "Coral", quantity: 1, price: "150.00", discount_allocations: [] }],
    });
    const revivedMessages = await prisma.marketingMessage.findMany({
      where: {
        profileId: revived.id,
        key: { startsWith: "cart-v1:" },
        status: "PENDING",
      },
      orderBy: { dueAt: "asc" },
    });
    assert.equal(revivedMessages.length, 0, "an old checkout update cannot establish a new abandonment");
    const completedAttempt = await prisma.marketingMessage.findMany({
      where: {
        profileId: revived.id,
        key: { startsWith: "cart-v1:" },
        status: "SENT",
      },
    });
    assert.equal(completedAttempt.length, 2);
    assert.ok(completedAttempt.every(m => +m.triggerAt! === +checkoutCreatedAt), "sent history is retained unchanged");
    await ingest.ingestShopify(
      "checkouts/update",
      "revived-update-duplicate",
      {
        token: "revived-token",
        email: "revived-checkout@example.com",
        created_at: checkoutCreatedAt.toISOString(),
        updated_at: checkoutUpdatedAt.toISOString(),
        abandoned_checkout_url:
          "https://coralsanonymous.com/checkouts/revived-token",
        currency: "USD", subtotal_price: "150.00",
        line_items: [{ product_id: "1", title: "Coral", quantity: 1, price: "150.00", discount_allocations: [] }],
      },
    );
    assert.equal(
      await prisma.marketingMessage.count({
        where: { profileId: revived.id, key: { startsWith: "cart-v1:" } },
      }),
      2,
      "duplicate metadata cannot create another checkout attempt",
    );
  } finally {
    globalThis.fetch = savedFetch;
    await prisma.marketingMessage.updateMany({
      where: { profileId: { in: profiles }, status: "PENDING" },
      data: { status: "CANCELLED" },
    });
    await prisma.marketingResource.update({
      where: { id: row.id },
      data: { data: store.json(original), enabled: originalEnabled },
    });
  }
});

test("Klaviyo history is paginated, resumable, read-only and deduplicated", async () => {
  const { syncHistory, historyStatus, productIdsFromEvent } = await import(
    "../lib/marketing/cart-history"
  );
  assert.deepEqual(
    productIdsFromEvent({ extra: { line_items: [{ product: { id: 123 } }] } }),
    ["123"],
  );
  const previous = globalThis.fetch;
  const beforeProfiles = await prisma.marketingProfile.count(),
    beforeMessages = await prisma.marketingMessage.count(),
    beforeConsents = await prisma.marketingConsent.count();
  process.env.KLAVIYO_PRIVATE_API_KEY = "history-test-secret";
  let metrics = 0,
    events = 0;
  const event = (id: string) => ({
    type: "event",
    id,
    attributes: {
      datetime: new Date(Date.now() - 60000).toISOString(),
      event_properties: { ProductID: "901" },
    },
    relationships: { profile: { data: { id: "kp1" } } },
  });
  globalThis.fetch = async (input, init) => {
    const u = new URL(String(input));
    assert.equal(u.origin, "https://a.klaviyo.com");
    assert.equal(
      (init?.headers as Record<string, string>).revision,
      "2026-07-15",
    );
    if (u.pathname.includes("metrics")) {
      metrics++;
      return Response.json({
        data: [
          {
            id: "view",
            type: "metric",
            attributes: { name: "Viewed Product" },
          },
        ],
      });
    }
    events++;
    return Response.json({
      data: [event("history-one")],
      included: [
        {
          type: "profile",
          id: "kp1",
          attributes: { email: "not-imported@example.com" },
        },
      ],
      links: {
        next:
          events === 1
            ? "https://a.klaviyo.com/api/events/?page[cursor]=two"
            : null,
      },
    });
  };
  try {
    assert.equal((await syncHistory()).phase, "events");
    assert.equal((await syncHistory()).phase, "events");
    assert.equal((await syncHistory()).phase, "complete");
    assert.equal(metrics, 1);
    assert.equal(events, 2);
    assert.equal(
      await prisma.marketingEvent.count({
        where: { key: "klaviyo:history-one" },
      }),
      1,
    );
    assert.equal(await prisma.marketingProfile.count(), beforeProfiles);
    assert.equal(await prisma.marketingMessage.count(), beforeMessages);
    assert.equal(await prisma.marketingConsent.count(), beforeConsents);
    assert.ok(
      !JSON.stringify(await historyStatus()).includes("history-test-secret"),
    );
    const state = await prisma.marketingResource.findUniqueOrThrow({
      where: { shop_kind_key: { shop, kind: "HISTORY_SYNC", key: "klaviyo" } },
    });
    globalThis.fetch = async (input) => {
      const u = new URL(String(input));
      if (u.pathname.includes("metrics"))
        return Response.json({
          data: [
            {
              id: "cart-new",
              type: "metric",
              attributes: { name: "Added to Cart" },
            },
          ],
        });
      const filter = u.searchParams.get("filter")!;
      const since = filter.match(/greater-or-equal\(datetime,([^)]*)\)/)![1];
      assert.ok(
        Date.now() - +new Date(since) > 89 * 86400000,
        "newly available metric imports its full history",
      );
      return Response.json({ data: [] });
    };
    await syncHistory();
    await syncHistory();
    await prisma.marketingResource.update({
      where: { id: state.id },
      data: {
        data: {
          ...(state.data as object),
          phase: "events",
          index: 0,
          next: "https://attacker.example/api/events/",
        },
      },
    });
    assert.match(
      (await syncHistory()).error || "",
      /Invalid Klaviyo pagination/,
    );
    assert.equal(
      events,
      2,
      "never send credentials to a foreign pagination URL",
    );
  } finally {
    globalThis.fetch = previous;
    delete process.env.KLAVIYO_PRIVATE_API_KEY;
    await prisma.marketingResource.deleteMany({
      where: { shop, kind: "HISTORY_SYNC" },
    });
    await prisma.marketingEvent.deleteMany({
      where: { key: "klaviyo:history-one" },
    });
  }
});

test("recommendations combine 90-day cart history and three-day popularity without overlap", async () => {
  const { recommendationHistory, feedEvents } = await import(
    "../lib/marketing/cart-feed"
  );
  const p = await store.atomic((tx) =>
    store.identify(tx, { email: "feed-history@example.com" }),
  );
  const now = Date.now(),
    day = 86400000;
  const add = async (
    key: string,
    type: string,
    days: number,
    payload: object,
  ) =>
    store.atomic((tx) =>
      store.record(tx, {
        key: "feed-" + key,
        type,
        occurredAt: new Date(now - days * day),
        payload,
      }),
    );
  try {
    await add("cart60", "HISTORY_CART", 60, {
      email: p.email,
      productIds: ["901"],
    });
    await add("cart91", "HISTORY_CART", 91, {
      email: p.email,
      productIds: ["902"],
    });
    await add("native-view", "PRODUCT_VIEWED", 2, { productId: "903" });
    await add("import-view", "HISTORY_VIEW", 2, { productIds: ["903"] });
    await add("new-view", "PRODUCT_VIEWED", 0.1, { productId: "903" });
    await add("old-view", "PRODUCT_VIEWED", 4, { productId: "904" });
    await add("native-sale", "orders/create", 2, {
      id: "overlap-order",
      line_items: [{ product_id: "905", quantity: 2 }],
    });
    await add("import-sale", "HISTORY_SALE", 2, {
      productIds: ["905"],
      quantity: 2,
    });
    await prisma.marketingResource.create({
      data: {
        shop,
        kind: "HISTORY_SYNC",
        key: "klaviyo",
        name: "test",
        data: {
          coverage: {
            until: new Date(now - day).toISOString(),
            metrics: ["Viewed Product", "Ordered Product"],
          },
        },
      },
    });
    const result = await recommendationHistory(p.id);
    assert.deepEqual(result.cart, ["901"]);
    assert.equal(result.views.get("903"), 2);
    assert.equal(result.views.has("904"), false);
    assert.equal(result.sales.get("905"), 2);
    await prisma.marketingEvent.createMany({
      data: Array.from({ length: 1001 }, (_, i) => ({
        shop,
        key: "feed-page-" + i,
        type: "FEED_PAGE",
        occurredAt: new Date(),
        payload: {},
      })),
    });
    let n = 0;
    for await (const event of feedEvents({ type: "FEED_PAGE" })) {
      assert.ok(event.id);
      n++;
    }
    assert.equal(n, 1001);
  } finally {
    await prisma.marketingEvent.deleteMany({
      where: { shop, key: { startsWith: "feed-" } },
    });
    await prisma.marketingResource.deleteMany({
      where: { shop, kind: "HISTORY_SYNC" },
    });
  }
});

test("cart reports count unique engagement and keep revenue currencies separate", async () => {
  const { cartReport } = await import("../lib/marketing/cart-report");
  const p = await store.atomic((tx) =>
    store.identify(tx, { email: "report-cart@example.com" }),
  );
  const m = await prisma.marketingMessage.create({
    data: {
      shop,
      key: "report-cart",
      profileId: p.id,
      flowKey: "abandoned-cart",
      flowCondition: "cart-v1:first",
      channel: "EMAIL",
      status: "SENT",
      sentAt: new Date(Date.now() - 10000),
      subject: "Report",
      content: defaultContent,
      dueAt: new Date(),
    },
  });
  const before = (await cartReport()).rows.find((r) => r.key === "first")!;
  for (const [i, type] of [
    "OPENED",
    "OPENED",
    "CLICKED",
    "CLICKED",
    "DELIVERED",
    "ORDER",
    "ORDER",
  ].entries())
    await store.atomic((tx) =>
      store.record(tx, {
        key: "report-event-" + i,
        type,
        occurredAt: type === "DELIVERED" ? new Date(+m.sentAt! + 1) : new Date(),
        profileId: p.id,
        messageId: m.id,
        payload:
          type === "ORDER"
            ? paidOrderFixture({ currency: i === 5 ? "USD" : "CAD", revenue: "12.50" })
            : {},
      }),
    );
  const after = (await cartReport()).rows.find((r) => r.key === "first")!;
  assert.equal(after.opened - before.opened, 1);
  assert.equal(after.clicked - before.clicked, 1);
  assert.equal(after.delivered - before.delivered, 1);
  assert.equal(after.orders - before.orders, 2);
  assert.equal(after.revenue.USD - (before.revenue.USD || 0), 12.5);
  assert.equal(after.revenue.CAD - (before.revenue.CAD || 0), 12.5);
});

test("Shopify failure never reverses a local unsubscribe and the worker retries it", async () => {
  const p = await store.atomic(async (tx) => {
    const p = await store.identify(tx, { email: "retry-unsubscribe@example.com" });
    await store.consent(tx, p.id, "EMAIL", "SUBSCRIBED", "test", new Date());
    return p;
  });
  const message = await prisma.marketingMessage.create({ data: {
    shop, key: "retry-unsubscribe-source", profileId: p.id, channel: "EMAIL",
    subject: "Test", content: defaultContent, dueAt: new Date(),
  } });
  const api = await import("../app/api/marketing/unsubscribe/route");
  shopifyUnsubscribeUnavailable = true;
  const response = await api.POST(new Request(
    "https://app.example/api/marketing/unsubscribe?token=" + message.token,
    { method: "POST" },
  ));
  assert.equal(response.status, 200);
  assert.equal((await prisma.marketingConsent.findUniqueOrThrow({ where: {
    profileId_channel: { profileId: p.id, channel: "EMAIL" },
  } })).status, "UNSUBSCRIBED");
  const queued = await prisma.marketingResource.findFirstOrThrow({ where: {
    kind: "SHOPIFY_EMAIL_UNSUBSCRIBE", key: p.id,
  } });
  await prisma.marketingResource.update({ where: { id: queued.id }, data: {
    data: { ...queued.data as object, nextAt: new Date(0).toISOString() },
  } });
  shopifyUnsubscribeUnavailable = false;
  const { syncShopifyEmailUnsubscribes } = await import("../lib/marketing/unsubscribe");
  assert.equal((await syncShopifyEmailUnsubscribes()).synced, 1);
  assert.equal(await prisma.marketingResource.count({ where: {
    kind: "SHOPIFY_EMAIL_UNSUBSCRIBE", key: p.id,
  } }), 0);
});

test("marketing analytics separates campaign revenue and recipient rates", async () => {
  const { marketingAnalytics } = await import("../lib/marketing/analytics");
  const profile = await prisma.marketingProfile.findFirstOrThrow({
    where: { shop, email: { not: null } },
  });
  const campaign = await prisma.marketingCampaign.create({
    data: {
      shop,
      name: "Analytics fixture campaign",
      subject: "Analytics fixture",
      content: defaultContent,
      audience: {},
      status: "SENT",
    },
  });
  const message = await prisma.marketingMessage.create({
    data: {
      shop,
      key: "analytics-fixture-message",
      profileId: profile.id,
      campaignId: campaign.id,
      channel: "EMAIL",
      subject: "Analytics fixture",
      content: defaultContent,
      status: "SENT",
      dueAt: new Date(),
      sentAt: new Date(),
    },
  });
  for (const [type, payload] of [
    ["DELIVERED", {}],
    ["OPENED", {}],
    ["CLICKED", {}],
    ["ORDER", paidOrderFixture({ currency: "USD", revenue: "42.50" })],
  ] as const)
    await prisma.marketingEvent.create({
      data: {
        shop,
        key: `analytics-fixture-${type}`,
        type,
        profileId: profile.id,
        messageId: message.id,
        payload,
        occurredAt: new Date(),
      },
    });
  const report = await marketingAnalytics(30);
  const row = report.rows.find(
    (candidate) =>
      candidate.kind === "CAMPAIGN" && candidate.key === campaign.id,
  );
  assert.ok(row);
  assert.equal(row.sent, 1);
  assert.equal(row.delivered, 1);
  assert.equal(row.opened, 1);
  assert.equal(row.clicked, 1);
  assert.equal(row.orders, 1);
  assert.equal(row.revenue.USD, 42.5);
  assert.deepEqual(report.attribution, {
    emailClickDays: 5,
    emailOpenDays: 5,
  });
  assert.ok(report.totals.trackedOrders >= report.totals.orders);
  assert.ok(report.rows.some((candidate) => candidate.kind === "FLOW"));
});

test("campaign results and analytics recalculate late engagement and changed attribution windows consistently", async () => {
  const { campaignReport } = await import("../lib/marketing/campaign-report");
  const { marketingAnalytics } = await import("../lib/marketing/analytics");
  const settings = await prisma.marketingResource.findUniqueOrThrow({
    where: { shop_kind_key: { shop, kind: "SETTINGS", key: "global" } },
  });
  const day = 86400000;
  const at = (days: number) => new Date(Date.now() - days * day);
  const profile = await prisma.marketingProfile.create({ data: {
    shop, email: "consistent-reports@example.com",
  } });
  const createMessage = async (key: string, days: number, testOfCampaignId?: string) => {
    const campaign = await prisma.marketingCampaign.create({ data: {
      shop, name: key, subject: key, content: defaultContent, audience: {},
      status: "COMPLETED", testOfCampaignId,
    } });
    return prisma.marketingMessage.create({ data: {
      shop, key, profileId: profile.id, campaignId: campaign.id, channel: "EMAIL",
      subject: key, content: defaultContent, status: "SENT", dueAt: at(days), sentAt: at(days),
    } });
  };
  const older = await createMessage("consistent-reports-older", 4);
  const newer = await createMessage("consistent-reports-newer", 3);
  const testMessage = await createMessage("consistent-reports-test", 2, newer.campaignId!);
  await prisma.marketingEvent.createMany({ data: [
    { shop, key: "consistent-reports-click", type: "CLICKED", profileId: profile.id, messageId: older.id, occurredAt: at(2) },
    { shop, key: "consistent-reports-test-open", type: "OPENED", profileId: profile.id, messageId: testMessage.id, occurredAt: at(0.75) },
    // One stale saved assignment and one missing assignment: neither is authoritative.
    { shop, key: "consistent-reports-order-usd", type: "ORDER", profileId: profile.id, messageId: older.id, occurredAt: at(0.5), payload: paidOrderFixture({ orderId: "901", currency: "USD", revenue: "42.50" }) },
    { shop, key: "consistent-reports-order-eur", type: "ORDER", profileId: profile.id, occurredAt: at(0.25), payload: paidOrderFixture({ orderId: "902", orderLabel: "#40902", currency: "EUR", revenue: "12" }) },
    { shop, key: "consistent-reports-source", type: "orders/create", profileId: profile.id, occurredAt: at(0.5), payload: { id: 901, name: "#40901", privateNote: "Do not expose source payload" } },
    { shop: "other.myshopify.com", key: "consistent-reports-foreign-source", type: "orders/create", occurredAt: at(0.5), payload: { id: 901, name: "Wrong shop order" } },
  ] });
  const setWindows = (openDays: number) => prisma.marketingResource.update({
    where: { id: settings.id }, data: { data: store.json({
      ...(settings.data as object), attribution: { emailClickDays: 5, emailOpenDays: openDays },
    }) },
  });
  const expectCredit = async (winner: string) => {
    const analytics = await marketingAnalytics(30);
    for (const message of [older, newer]) {
      const details = await campaignReport(message.campaignId!);
      const row = analytics.rows.find((row) => row.key === message.campaignId)!;
      const expectedOrders = message.id === winner ? 2 : 0;
      assert.equal(details.totals.ordered, expectedOrders);
      assert.equal(details.ordersPage.total, expectedOrders);
      assert.equal(details.orders.length, expectedOrders);
      if (expectedOrders) {
        assert.deepEqual(details.orders.map(order => order.label), ["#40902", "#40901"]);
        assert.deepEqual(details.orders.map(order => order.amount), [12, 42.5]);
        assert.ok(details.orders.every(order => order.customer?.id === profile.id && order.customer.email === profile.email));
        assert.equal(details.orders[0].shopifyUrl, `https://${shop}/admin/orders/902`);
        assert.equal(details.orders[0].interaction, winner === older.id ? "CLICKED" : "OPENED");
        assert.equal(JSON.stringify(details.orders).includes("Do not expose"), false);
      }
      assert.equal(row.orders, expectedOrders);
      assert.deepEqual(details.totals.revenue, row.revenue);
      assert.deepEqual(row.revenue, expectedOrders ? { USD: 42.5, EUR: 12 } : {});
    }
    assert.equal((await campaignReport(testMessage.campaignId!)).totals.ordered, 0);
    assert.equal(analytics.rows.some((row) => row.key === testMessage.campaignId), false);
  };
  try {
    await setWindows(5);
    await expectCredit(older.id);
    // Arrives after both orders, but the open itself happened before purchase.
    await prisma.marketingEvent.create({ data: {
      shop, key: "consistent-reports-late-open", type: "OPENED", profileId: profile.id,
      messageId: newer.id, occurredAt: at(1),
    } });
    await expectCredit(newer.id);
    await setWindows(1);
    await expectCredit(older.id);
    await setWindows(5);
    await expectCredit(newer.id);
    assert.equal((await prisma.marketingEvent.findUniqueOrThrow({
      where: { shop_key: { shop, key: "consistent-reports-order-usd" } },
    })).messageId, older.id, "reporting does not rewrite order history");
  } finally {
    await prisma.marketingResource.update({ where: { id: settings.id }, data: { data: settings.data! } });
  }
});

test("campaign order details paginate newest first and use safe fallbacks without leaking unrelated customers", async () => {
  const { campaignReport } = await import("../lib/marketing/campaign-report");
  const profile = await prisma.marketingProfile.create({ data: { shop, email: "order-pages@example.com", name: "Order Pages" } });
  const sentAt = new Date(Date.now() - 3600000);
  const campaign = await prisma.marketingCampaign.create({ data: { shop, name: "Order pages", subject: "Order pages", content: defaultContent, audience: {}, status: "COMPLETED" } });
  const message = await prisma.marketingMessage.create({ data: { shop, key: "order-pages-message", campaignId: campaign.id, profileId: profile.id, channel: "EMAIL", subject: "Order pages", content: defaultContent, status: "SENT", dueAt: sentAt, sentAt } });
  await prisma.marketingEvent.create({ data: { shop, key: "order-pages-open", type: "OPENED", profileId: profile.id, messageId: message.id, occurredAt: new Date(+sentAt + 1000) } });
  await prisma.marketingEvent.createMany({ data: Array.from({ length: 27 }, (_, i) => ({ shop, key: `order-pages-${i}`, type: "ORDER", profileId: profile.id, occurredAt: new Date(+sentAt + 60000 + i * 1000), payload: paidOrderFixture({ orderId: i === 26 ? "unsafe/non-order" : String(1000 + i), revenue: "10", currency: "USD" }) })) });
  const first = await campaignReport(campaign.id), second = await campaignReport(campaign.id, 2);
  assert.equal(first.totals.ordered, 27); assert.deepEqual(first.totals.revenue, { USD: 270 });
  assert.deepEqual(first.ordersPage, { page: 1, pageSize: 25, total: 27, pages: 2 });
  assert.equal(first.orders.length, 25); assert.equal(second.orders.length, 2);
  assert.equal(new Set([...first.orders, ...second.orders].map(order => order.id)).size, 27);
  assert.equal(first.orders[0].shopifyUrl, null);
  assert.equal(first.orders[0].label, "Order number unavailable");
  assert.equal(first.orders[1].label, "Order 1025");
  assert.ok(first.orders.every(order => order.customer?.id === profile.id));
  assert.ok(+first.orders[0].placedAt > +second.orders[0].placedAt);
  assert.equal((await campaignReport(campaign.id, 999)).ordersPage.page, 2);
  await assert.rejects(campaignReport(campaign.id, -1), /Invalid orders page/);
  await assert.rejects(campaignReport(campaign.id, 1.5), /Invalid orders page/);
});

test("email attribution uses the latest qualifying interaction like Klaviyo", async () => {
  const { findEmailAttribution } = await import("../lib/marketing/attribution");
  const profile = await prisma.marketingProfile.create({
    data: {
      id: "attribution-last-touch-profile",
      shop,
      email: "attribution-last-touch@example.com",
      name: "Attribution Last Touch",
    },
  });
  const clickedMessage = await prisma.marketingMessage.create({
    data: {
      shop,
      key: "attribution-older-click-message",
      profileId: profile.id,
      flowKey: "abandoned-cart",
      channel: "EMAIL",
      subject: "Older clicked message",
      content: defaultContent,
      status: "SENT",
      dueAt: new Date(Date.now() - 4 * 86400000),
      sentAt: new Date(Date.now() - 4 * 86400000),
    },
  });
  const openedMessage = await prisma.marketingMessage.create({
    data: {
      shop,
      key: "attribution-newer-open-message",
      profileId: profile.id,
      campaignId: (
        await prisma.marketingCampaign.create({
          data: {
            shop,
            name: "Attribution last-touch fixture",
            subject: "Newer opened message",
            content: defaultContent,
            audience: {},
            status: "SENT",
          },
        })
      ).id,
      channel: "EMAIL",
      subject: "Newer opened message",
      content: defaultContent,
      status: "SENT",
      dueAt: new Date(Date.now() - 3 * 86400000),
      sentAt: new Date(Date.now() - 3 * 86400000),
    },
  });
  const convertedAt = new Date();
  await prisma.marketingEvent.createMany({
    data: [
      {
        shop,
        key: "attribution-older-click",
        type: "CLICKED",
        profileId: profile.id,
        messageId: clickedMessage.id,
        occurredAt: new Date(+convertedAt - 3 * 86400000),
      },
      {
        shop,
        key: "attribution-newer-open",
        type: "OPENED",
        profileId: profile.id,
        messageId: openedMessage.id,
        occurredAt: new Date(+convertedAt - 2 * 86400000),
      },
    ],
  });
  assert.equal(
    (
      await findEmailAttribution(prisma, profile.id, convertedAt, {
        emailClickDays: 5,
        emailOpenDays: 5,
      })
    )?.messageId,
    openedMessage.id,
    "the newer open wins over an older click",
  );
  assert.equal(
    (
      await findEmailAttribution(prisma, profile.id, convertedAt, {
        emailClickDays: 5,
        emailOpenDays: 1,
      })
    )?.messageId,
    clickedMessage.id,
    "an interaction outside its configured window is ignored",
  );
});

test("cart tools require staff login and tracking download uses the configured origin", async () => {
  const api = await import("../app/api/marketing/route");
  for (const view of ["cart-history", "cart-report", "tracking-pixel"])
    assert.equal(
      (
        await api.GET(
          new Request("https://app.example/api/marketing?view=" + view),
        )
      ).status,
      401,
    );
  for (const action of ["sync-cart-history", "preview-cart-products"])
    assert.equal(
      (
        await api.POST(
          new Request("https://app.example/api/marketing", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ action }),
          }),
        )
      ).status,
      401,
    );
  const script = await api.GET(
    new Request("https://app.example/api/marketing?view=tracking-pixel", {
      headers: {
        authorization:
          "Basic " + Buffer.from("staff:test-password").toString("base64"),
      },
    }),
  );
  assert.equal(script.status, 200);
  const source = await script.text();
  assert.ok(source.includes("https://app.example"));
  assert.ok(!source.includes("YOUR-REEF-OPS-HOST"));
});

test("Shopify opaque-origin pixels record anonymous views but cannot change consent or enroll", async () => {
  const route = await import("../app/api/marketing/storefront/route");
  const settings = await prisma.marketingResource.findUniqueOrThrow({
    where: { shop_kind_key: { shop, kind: "SETTINGS", key: "global" } },
  });
  const saved = settings.data;
  const savedOrigin = process.env.MARKETING_STOREFRONT_ORIGIN;
  const savedPreviewShopId = process.env.MARKETING_PREVIEW_SHOP_ID;
  const body = {
    action: "event",
    type: "PRODUCT_VIEWED",
    id: "sandbox-view-test",
    anonymousId: "shopify-client-test-123",
    productId: "gid://shopify/Product/123",
    email: "spoof@example.com",
    profileId: "spoof",
    consent: true,
  };
  const request = (
    payload: object,
    origin: string | null = "null",
    method = "POST",
  ) =>
    new Request("https://app.example/api/marketing/storefront", {
      method,
      headers: {
        ...(origin === null ? {} : { origin }),
        "Content-Type": "application/json",
        "x-forwarded-for": "192.0.2.88",
      },
      ...(method === "POST" ? { body: JSON.stringify(payload) } : {}),
    });
  const profiles = await prisma.marketingProfile.count(),
    messages = await prisma.marketingMessage.count(),
    consents = await prisma.marketingConsent.count();
  try {
    await prisma.marketingResource.update({
      where: { id: settings.id },
      data: {
        data: store.json({
          ...(saved as object),
          operations: {
            ingestEnabled: true,
            sendingEnabled: false,
            formEnabled: false,
            migrationConfirmed: false,
          },
        }),
      },
    });
    const preflight = route.OPTIONS(request({}, "null", "OPTIONS"));
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "null");
    assert.equal(
      preflight.headers.get("access-control-allow-credentials"),
      null,
    );
    assert.equal(
      route
        .OPTIONS(request({}, "https://store.example", "OPTIONS"))
        .headers.get("access-control-allow-origin"),
      "https://store.example",
    );
    process.env.MARKETING_PREVIEW_SHOP_ID = "44306890912";
    const preview = "https://gs1bacm7d2ropgu4-44306890912.shopifypreview.com";
    assert.equal(route.OPTIONS(request({}, preview, "OPTIONS")).status, 204);
    assert.equal(
      route.OPTIONS(request({}, preview, "OPTIONS")).headers.get("access-control-allow-origin"),
      preview,
    );
    for (const invalid of [
      "http://gs1bacm7d2ropgu4-44306890912.shopifypreview.com",
      "https://gs1bacm7d2ropgu4-11111111111.shopifypreview.com",
      "https://gs1bacm7d2ropgu4-44306890912.shopifypreview.com.evil.example",
      "https://other.shopifypreview.com",
    ])
      assert.equal(route.OPTIONS(request({}, invalid, "OPTIONS")).status, 403);
    for (const origin of [null, "https://unrelated.example"]) {
      assert.equal(route.OPTIONS(request({}, origin, "OPTIONS")).status, 403);
      assert.equal((await route.POST(request(body, origin))).status, 403);
    }
    for (const action of ["signup", "sms", "status", "config"]) {
      const response = await route.POST(request({ ...body, action }));
      assert.equal(response.status, 403);
      assert.equal(response.headers.get("access-control-allow-origin"), "null");
    }
    assert.equal(
      (await route.POST(request({ ...body, type: "ORDER" }))).status,
      403,
    );
    delete process.env.MARKETING_STOREFRONT_ORIGIN;
    assert.equal(route.OPTIONS(request({}, "null", "OPTIONS")).status, 204);
    assert.equal(
      route.OPTIONS(request({}, "https://store.example", "OPTIONS")).status,
      403,
    );
    assert.equal(
      (await route.POST(request({ ...body, action: "signup" }))).status,
      403,
    );
    const response = await route.POST(request(body));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), "null");
    await route.POST(request(body));
    assert.equal(
      await prisma.marketingEvent.count({
        where: { key: "browser:sandbox-view-test" },
      }),
      1,
    );
    const event = await prisma.marketingEvent.findFirstOrThrow({
      where: { key: "browser:sandbox-view-test" },
    });
    assert.equal(event.profileId, null);
    assert.equal(event.anonymousId, body.anonymousId);
    assert.deepEqual(event.payload, {
      productId: body.productId,
      device: "desktop",
    });
    assert.equal(await prisma.marketingProfile.count(), profiles);
    assert.equal(await prisma.marketingMessage.count(), messages);
    assert.equal(await prisma.marketingConsent.count(), consents);
    await prisma.marketingResource.update({
      where: { id: settings.id },
      data: {
        data: store.json({
          ...(saved as object),
          operations: { ingestEnabled: false },
        }),
      },
    });
    assert.equal(
      (await route.POST(request({ ...body, id: "paused-sandbox" }))).status,
      503,
    );
  } finally {
    if (savedOrigin === undefined)
      delete process.env.MARKETING_STOREFRONT_ORIGIN;
    else process.env.MARKETING_STOREFRONT_ORIGIN = savedOrigin;
    if (savedPreviewShopId === undefined)
      delete process.env.MARKETING_PREVIEW_SHOP_ID;
    else process.env.MARKETING_PREVIEW_SHOP_ID = savedPreviewShopId;
    await prisma.marketingResource.update({
      where: { id: settings.id },
      data: { data: store.json(saved) },
    });
  }
});

test("cart recommendations exclude Shipping Protection and Shipping Box and backfill from later candidates", async () => {
  const { cartProducts } = await import("../lib/marketing/cart");
  const { cartDraft } = await import("../lib/marketing/cart-config");
  const { validateFlow } = await import("../lib/marketing/flow-config");
  const row = await prisma.marketingResource.findUniqueOrThrow({
    where: { shop_kind_key: { shop, kind: "FLOW", key: "abandoned-cart" } },
  });
  const config = validateFlow("abandoned-cart", cartDraft(row.data as never));
  config.cart!.productCount = 1;
  const previous = globalThis.fetch;
  let batches = 0;
  globalThis.fetch = async (input, init) => {
    if (
      String(input).includes("/graphql.json") &&
      String(init?.body).includes("CartProducts")
    ) {
      batches++;
      const b = JSON.parse(String(init?.body));
      return Response.json({
        data: {
          nodes: b.variables.ids.map((id: string) => ({
            id,
            title:
              id === "gid://shopify/Product/80100"
                ? "Test coral"
                : Number(id.split("/").at(-1)) % 2
                  ? "Shipping Box - insulated"
                  : "Shipping Protection - safeguard against weather damage",
            status: "ACTIVE",
            onlineStoreUrl:
              "https://coralsanonymous.com/products/" + id.split("/").at(-1),
            tracksInventory: true,
            totalInventory: 5,
            variants: {
              nodes: [
                {
                  availableForSale: true,
                  price: "25.00",
                  compareAtPrice: "50.00",
                },
              ],
            },
          })),
        },
      });
    }
    return previous(input, init);
  };
  try {
    const result = await cartProducts({
      config,
      productIds: Array.from({ length: 101 }, (_, i) => String(80000 + i)),
      url: "https://coralsanonymous.com/cart",
    });
    assert.equal(batches, 2);
    assert.equal(result.length, 1);
    assert.equal(result[0].title, "Test coral");
    assert.equal(result[0].price, "$25.00");
    assert.equal(result[0].compareAtPrice, "$50.00");
  } finally {
    globalThis.fetch = previous;
  }
});

test("cart test mode isolates enrollment and sending, including previously queued customers", async () => {
  const { enroll } = await import("../lib/marketing/flows");
  const { cartDraft, cartTestBlock, validateCart } = await import(
    "../lib/marketing/cart-config"
  );
  const { validateFlow } = await import("../lib/marketing/flow-config");
  assert.throws(() =>
    validateCart({ version: 1, productCount: 4, testEmail: "" }),
  );
  assert.equal(
    validateCart({
      version: 1,
      productCount: 4,
      testEmail: " TEST@EXAMPLE.COM ",
    }).testEmail,
    "test@example.com",
  );
  assert.throws(
    () =>
      validateCart({
        version: 1,
        productCount: 4,
        bypassRecentEmailSuppression: true,
      }),
    /requires a specific test email/,
  );
  assert.equal(
    validateCart({
      version: 1,
      productCount: 4,
      testEmail: " TEST@EXAMPLE.COM ",
      bypassRecentEmailSuppression: true,
    }).bypassRecentEmailSuppression,
    true,
  );
  const row = await prisma.marketingResource.findUniqueOrThrow({
    where: { shop_kind_key: { shop, kind: "FLOW", key: "abandoned-cart" } },
  });
  const f = validateFlow("abandoned-cart", cartDraft(row.data as never));
  f.reviewed = true;
  f.steps[0].minutes = 0;
  f.cart!.productCount = 0; f.cart!.sendStartHour = 0; f.cart!.sendEndHour = 24;
  const previous = globalThis.fetch;
  const make = async (email: string) =>
    store.atomic(async (tx) => {
      const p = await store.identify(tx, {
        email,
        phone: email.startsWith("restricted") ? "+16575550999" : undefined,
      });
      await store.consent(tx, p.id, "EMAIL", "SUBSCRIBED", "test", new Date());
      if (p.phone)
        await store.consent(
          tx,
          p.id,
          "SMS_MARKETING",
          "SUBSCRIBED",
          "test",
          new Date(),
        );
      return p;
    });
  const target = await make("restricted@example.com"),
    other = await make("outside-test@example.com");
  const start = async (id: string, key: string) =>
    store.atomic(async (tx) => {
      const at = new Date(Date.now() - 1000);
      await enroll(tx, "abandoned-cart", id, key, at, {
        url: "https://coralsanonymous.com/checkouts/" + key,
        lines: [{ product_id: "111", quantity: 1 }],
        merchandise: { currency: "USD", subtotalCents: 15000, merchandiseLines: 1 },
      });
      await enrollCartFixture(tx, id, key, at, f, "https://coralsanonymous.com/checkouts/" + key, [{ product_id: "111", quantity: 1 }]);
    });
  const save = () =>
    prisma.marketingResource.update({
      where: { id: row.id },
      data: { enabled: true, data: store.json(f) },
    });
  globalThis.fetch = async (input, init) => {
    if (
      String(input).includes("/graphql.json") &&
      String(init?.body).includes("CartOrderCheck")
    )
      return Response.json({ data: { orders: { nodes: [] } } });
    return previous(input, init);
  };
  try {
    await save();
    await start(other.id, "before-test");
    f.cart!.testEmail = target.email!;
    await save();
    await start(other.id, "outside-new");
    await start(target.id, "restricted-new");
    assert.equal(
      await prisma.marketingMessage.count({ where: { profileId: other.id } }),
      2,
      "outsider cannot newly enroll",
    );
    assert.equal(
      await prisma.marketingMessage.count({
        where: { profileId: target.id, channel: "SMS_MARKETING" },
      }),
      0,
      "test is email-only despite SMS consent",
    );
    await worker.runMarketing();
    const first = await prisma.marketingMessage.findFirstOrThrow({
      where: { profileId: target.id, flowCondition: "cart-v1:first" },
    });
    assert.equal(first.status, "SENT");
    assert.equal(
      await prisma.marketingMessage.count({
        where: { profileId: other.id, status: "SENT" },
      }),
      0,
    );
    assert.equal(
      (
        await prisma.marketingMessage.findFirstOrThrow({
          where: { profileId: other.id, flowCondition: "cart-v1:first" },
        })
      ).status,
      "CANCELLED",
    );
    delete f.cart!.testEmail;
    await save();
    await prisma.marketingMessage.updateMany({
      where: { profileId: target.id, status: "PENDING" },
      data: { dueAt: new Date(Date.now() - 1000) },
    });
    await worker.runMarketing();
    const final = await prisma.marketingMessage.findFirstOrThrow({
      where: { profileId: target.id, flowCondition: "cart-v1:final" },
      orderBy: { triggerAt: "desc" },
    });
    assert.equal(final.status, "CANCELLED");
    assert.match(final.error || "", /test ended/);
    assert.match(
      cartTestBlock(
        { version: 1, productCount: 4, testEmail: target.email! },
        null,
        target.email,
        "EMAIL",
      ) || "",
      /new checkout/,
    );
    assert.match(
      cartTestBlock(
        { version: 1, productCount: 4, testEmail: target.email! },
        { testEmail: target.email! },
        target.email,
        "SMS_MARKETING",
      ) || "",
      /email only/,
    );

    f.cart!.testEmail = other.email!;
    f.cart!.productCount = 1;
    await save();
    await start(other.id, "change-during-preparation");
    const preparing = await prisma.marketingMessage.findFirstOrThrow({
      where: {
        profileId: other.id,
        flowCondition: "cart-v1:first",
        status: "PENDING",
      },
    });
    const beforePreparation = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      if (
        String(input).includes("/graphql.json") &&
        String(init?.body).includes("CartProducts")
      ) {
        f.cart!.testEmail = target.email!;
        await save();
        return Response.json({ data: { nodes: [] } });
      }
      return beforePreparation(input, init);
    };
    await worker.runMarketing();
    const interrupted = await prisma.marketingMessage.findUniqueOrThrow({
      where: { id: preparing.id },
    });
    assert.equal(interrupted.error, "Outside the cart test account");
    assert.equal(interrupted.status, "CANCELLED");
    assert.equal(
      await prisma.marketingMessage.count({
        where: { profileId: other.id, status: "SENT" },
      }),
      0,
      "audience change during preparation is rechecked before sending",
    );
  } finally {
    globalThis.fetch = previous;
    await prisma.marketingMessage.updateMany({
      where: { profileId: { in: [target.id, other.id] }, status: "PENDING" },
      data: { status: "CANCELLED" },
    });
    await prisma.marketingResource.update({
      where: { id: row.id },
      data: { data: store.json(row.data), enabled: row.enabled },
    });
  }
});

test("send this test step now advances only the selected email and keeps delivery safeguards", async () => {
  const { enroll } = await import("../lib/marketing/flows");
  const { cartDraft } = await import("../lib/marketing/cart-config");
  const { validateFlow } = await import("../lib/marketing/flow-config");
  const { contactDetails } = await import("../lib/marketing/audiences");
  const api = await import("../app/api/marketing/route");
  const flow = await prisma.marketingResource.findUniqueOrThrow({
    where: { shop_kind_key: { shop, kind: "FLOW", key: "abandoned-cart" } },
  });
  const settings = await prisma.marketingResource.findUniqueOrThrow({
    where: { shop_kind_key: { shop, kind: "SETTINGS", key: "global" } },
  });
  const f = validateFlow("abandoned-cart", cartDraft(flow.data as never));
  f.reviewed = true;
  f.steps[0].minutes = 180;
  f.branchMinutes = 1440;
  f.cart!.productCount = 0; f.cart!.sendStartHour = 0; f.cart!.sendEndHour = 24;
  f.cart!.testEmail = "early-step@example.com";
  const p = await store.atomic(async (tx) => {
    const p = await store.identify(tx, { email: f.cart!.testEmail });
    await store.consent(tx, p.id, "EMAIL", "SUBSCRIBED", "test", new Date());
    return p;
  });
  const other = await store.atomic(async (tx) => {
    const p = await store.identify(tx, { email: "unrelated-due@example.com" });
    await store.consent(tx, p.id, "EMAIL", "SUBSCRIBED", "test", new Date());
    return p;
  });
  const unrelated = await prisma.marketingMessage.create({
    data: {
      shop,
      key: "unrelated-due",
      profileId: other.id,
      channel: "EMAIL",
      subject: "Must remain queued",
      content: defaultContent,
      dueAt: new Date(),
    },
  });
  const previous = globalThis.fetch;
  let purchased = false;
  const earlyTestCoupons = new Map<string, { id: string; codeDiscount: { title: string } }>();
  globalThis.fetch = async (input, init) => {
    if (String(input).includes("/graphql.json")) {
      const body = JSON.parse(String(init?.body));
      if (body.query.includes("CartCouponLookup"))
        return Response.json({ data: { codeDiscountNodeByCode: earlyTestCoupons.get(body.variables.code) || null } });
      if (body.query.includes("CartCouponCreate")) {
        const coupon = { id: "gid://shopify/DiscountCodeNode/early-test", codeDiscount: { title: body.variables.input.title } };
        earlyTestCoupons.set(body.variables.input.code, coupon);
        return Response.json({ data: { discountCodeBasicCreate: { codeDiscountNode: { id: coupon.id }, userErrors: [] } } });
      }
    }
    if (
      String(input).includes("/graphql.json") &&
      String(init?.body).includes("CartOrderCheck")
    )
      return Response.json({
        data: {
          orders: {
            nodes: purchased ? [{ createdAt: new Date().toISOString() }] : [],
          },
        },
      });
    return previous(input, init);
  };
  const request = (messageId: string, profileId = p.id, authorized = true) =>
    new Request("https://app.example/api/marketing", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://app.example",
        ...(authorized
          ? {
              authorization:
                "Basic " +
                Buffer.from("staff:test-password").toString("base64"),
            }
          : {}),
      },
      body: JSON.stringify({
        action: "send-cart-test-now",
        profileId,
        messageId,
      }),
    });
  const enrollTest = async (key: string) => {
    await store.atomic(async (tx) => {
      const at = new Date();
      await enroll(tx, "abandoned-cart", p.id, key, at, {
        url: "https://coralsanonymous.com/checkouts/" + key,
        lines: [{ product_id: "111", variant_id: "222", quantity: 1 }],
        merchandise: { currency: "USD", subtotalCents: 15000, merchandiseLines: 1 },
      });
      await enrollCartFixture(tx, p.id, key, at, f, "https://coralsanonymous.com/checkouts/" + key,
        [{ product_id: "111", variant_id: "222", quantity: 1 }]);
    });
    return prisma.marketingMessage.findMany({
      where: { profileId: p.id, status: "PENDING" },
      orderBy: { createdAt: "desc" },
    });
  };
  try {
    await prisma.marketingResource.update({
      where: { id: flow.id },
      data: { enabled: true, data: store.json(f) },
    });
    await prisma.marketingResource.update({
      where: { id: settings.id },
      data: {
        data: store.json({
          ...(settings.data as object),
          operations: {
            sendingEnabled: true,
            migrationConfirmed: true,
            ingestEnabled: true,
            formEnabled: false,
          },
        }),
      },
    });
    const messages = await enrollTest("early-test");
    const first = messages.find((m) => m.flowCondition === "cart-v1:first")!,
      last = messages.find((m) => m.flowCondition === "cart-v1:final")!;
    assert.ok(first.dueAt > new Date());
    const details = await contactDetails(p.id);
    assert.equal(
      details!.messages.find((m) => m.id === first.id)!.testActions?.canSendNow,
      true,
    );
    assert.equal(
      details!.messages.find((m) => m.id === last.id)!.testActions?.canSendNow,
      false,
    );
    assert.equal((await api.POST(request(first.id, p.id, false))).status, 401);
    assert.equal((await api.POST(request(first.id, other.id))).status, 400);
    assert.equal(
      (await api.POST(request(last.id))).status,
      400,
      "cannot skip the first step",
    );
    assert.equal((await api.POST(request(unrelated.id, other.id))).status, 400);
    const before = sent.length;
    const response = await api.POST(request(first.id));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).status, "SENT");
    assert.equal(sent.length, before + 1);
    assert.equal(
      (
        await prisma.marketingMessage.findUniqueOrThrow({
          where: { id: unrelated.id },
        })
      ).status,
      "PENDING",
      "button does not drain unrelated due email",
    );
    assert.equal(
      (
        await prisma.marketingMessage.findUniqueOrThrow({
          where: { id: last.id },
        })
      ).status,
      "PENDING",
    );
    assert.equal(
      (await api.POST(request(first.id))).status,
      400,
      "completed steps cannot resend",
    );
    const followup = await api.POST(request(last.id));
    const followupResult = await followup.json();
    assert.equal(
      followupResult.status,
      "SENT",
      "Cart tests follow their own explicitly advanced wait without a 16-hour hold: " + JSON.stringify(followupResult),
    );
    assert.equal(sent.length, before + 2);

    const rows = await enrollTest("purchase-before-early-test");
    const purchaseFirst = rows.find(
      (m) => m.flowCondition === "cart-v1:first",
    )!;
    purchased = true;
    const stopped = await api.POST(request(purchaseFirst.id));
    assert.equal((await stopped.json()).status, "CANCELLED");
    assert.match(
      (
        await prisma.marketingMessage.findUniqueOrThrow({
          where: { id: purchaseFirst.id },
        })
      ).error || "",
      /purchased/,
    );
    assert.equal(sent.length, before + 2);
    purchased = false;

    const pending = await enrollTest("paused-early-test");
    const paused = pending.find((m) => m.flowCondition === "cart-v1:first")!;
    await prisma.marketingResource.update({
      where: { id: settings.id },
      data: {
        data: store.json({
          ...(settings.data as object),
          operations: {
            sendingEnabled: false,
            migrationConfirmed: true,
            ingestEnabled: true,
          },
        }),
      },
    });
    assert.equal((await api.POST(request(paused.id))).status, 400);
    assert.equal(
      +(
        await prisma.marketingMessage.findUniqueOrThrow({
          where: { id: paused.id },
        })
      ).dueAt,
      +paused.dueAt,
      "paused action does not change the timer",
    );
    delete f.cart!.testEmail;
    await prisma.marketingResource.update({
      where: { id: flow.id },
      data: { data: store.json(f) },
    });
    assert.equal(
      (await api.POST(request(paused.id))).status,
      400,
      "test-only action fails when restriction is removed",
    );
  } finally {
    globalThis.fetch = previous;
    await prisma.marketingMessage.updateMany({
      where: { profileId: { in: [p.id, other.id] }, status: "PENDING" },
      data: { status: "CANCELLED" },
    });
    await prisma.marketingResource.update({
      where: { id: flow.id },
      data: { enabled: flow.enabled, data: store.json(flow.data) },
    });
    await prisma.marketingResource.update({
      where: { id: settings.id },
      data: { data: store.json(settings.data) },
    });
  }
});

test("campaign segments, snapshot recipients, Smart Sending, and results stay consistent", async () => {
  process.env.DASHBOARD_USERNAME = "staff";
  process.env.DASHBOARD_PASSWORD = "test-password";
  const api = await import("../app/api/marketing/route");
  const request = (body: object) =>
    new Request("https://app.example/api/marketing", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization:
          "Basic " + Buffer.from("staff:test-password").toString("base64"),
      },
      body: JSON.stringify(body),
    });
  await prisma.marketingMessage.updateMany({
    where: { shop, status: "PENDING" },
    data: { status: "CANCELLED" },
  });
  const included = await prisma.marketingProfile.create({
    data: {
      shop,
      email: "campaign-included@example.com",
      name: "Included",
      tags: ["campaign-sale"],
      lists: ["Mailable Subscribers"],
      consents: {
        create: {
          channel: "EMAIL",
          status: "SUBSCRIBED",
          suppressed: false,
          source: "test",
          occurredAt: new Date(),
        },
      },
    },
  });
  await prisma.marketingProfile.create({
    data: {
      shop,
      email: "campaign-excluded@example.com",
      name: "Excluded",
      tags: ["campaign-sale"],
      lists: ["Campaign Exclusions"],
      consents: {
        create: {
          channel: "EMAIL",
          status: "SUBSCRIBED",
          suppressed: false,
          source: "test",
          occurredAt: new Date(),
        },
      },
    },
  });
  await prisma.marketingResource.createMany({
    data: [
      {
        shop,
        kind: "SEGMENT",
        key: "campaign-sale-segment",
        name: "Campaign sale segment",
        data: { tag: "campaign-sale" },
      },
      {
        shop,
        kind: "SEGMENT",
        key: "klaviyo-list-campaign-exclusions",
        name: "Campaign Exclusions",
        data: { list: "Campaign Exclusions" },
      },
    ],
  });
  const audience = {
    version: 2,
    includeKeys: ["campaign-sale-segment"],
    excludeKeys: ["klaviyo-list-campaign-exclusions"],
  };
  const countResponse = await api.POST(
    request({ action: "audience-count", audience }),
  );
  assert.equal(countResponse.status, 200);
  assert.equal((await countResponse.json()).count, 1);
  const saved = await api.POST(
    request({
      action: "save-campaign",
      name: "Snapshot campaign test",
      subject: "Campaign test",
      content: defaultContent,
      audience,
      smartSending: true,
      recipientMode: "SCHEDULE_TIME",
    }),
  );
  assert.equal(saved.status, 200);
  const campaignId = (await saved.json()).id as string;
  const scheduled = await api.POST(
    request({
      action: "schedule",
      id: campaignId,
      at: new Date(Date.now() + 3600000).toISOString(),
    }),
  );
  assert.equal(scheduled.status, 200);
  assert.equal((await scheduled.json()).recipients, 1);
  assert.equal(
    await prisma.marketingMessage.count({ where: { campaignId } }),
    1,
  );
  await prisma.marketingProfile.update({
    where: { id: included.id },
    data: { tags: [] },
  });
  const campaignMessage = await prisma.marketingMessage.findFirstOrThrow({
    where: { campaignId },
  });
  await prisma.marketingCampaign.update({
    where: { id: campaignId },
    data: { status: "SENDING" },
  });
  await prisma.marketingMessage.update({
    where: { id: campaignMessage.id },
    data: { dueAt: new Date(Date.now() - 1000) },
  });
  await prisma.marketingMessage.create({
    data: {
      shop,
      key: "campaign-smart-prior",
      profileId: included.id,
      channel: "EMAIL",
      subject: "Prior email",
      content: store.json(defaultContent),
      status: "SENT",
      dueAt: new Date(Date.now() - 3600000),
      sentAt: new Date(Date.now() - 3600000),
    },
  });
  await worker.runMarketing();
  const skipped = await prisma.marketingMessage.findUniqueOrThrow({
    where: { id: campaignMessage.id },
  });
  assert.equal(skipped.status, "CANCELLED");
  assert.match(skipped.error || "", /Smart Sending/);
  const report = await api.GET(
    new Request(
      `https://app.example/api/marketing?view=campaign-report&id=${campaignId}`,
      {
        headers: {
          authorization:
            "Basic " + Buffer.from("staff:test-password").toString("base64"),
        },
      },
    ),
  );
  assert.equal(report.status, 200);
  assert.equal((await report.json()).totals.skipped, 1);
});

test("one-contact campaign test uses the real worker without expanding or attributing the audience", async () => {
    process.env.DASHBOARD_USERNAME = "staff";
    process.env.DASHBOARD_PASSWORD = "test-password";
    const api = await import("../app/api/marketing/route");
    const request = (body: object) =>
      new Request("https://app.example/api/marketing", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Basic " + Buffer.from("staff:test-password").toString("base64"),
        },
        body: JSON.stringify(body),
      });
    await prisma.marketingMessage.updateMany({ where: { shop, status: "PENDING" }, data: { status: "CANCELLED" } });
    await prisma.marketingCampaign.updateMany({ where: { shop, status: { in: ["SCHEDULED", "SENDING"] } }, data: { status: "CANCELLED" } });
    await prisma.marketingWebhookInbox.updateMany({ where: { shop, status: { not: "DONE" } }, data: { status: "DONE" } });
    await prisma.marketingResource.update({
      where: { shop_kind_key: { shop, kind: "SETTINGS", key: "global" } },
      data: { data: store.json({ organizationName: "Corals Anonymous", postalAddress: "123 Test Street", operations: { sendingEnabled: true, migrationConfirmed: true, ingestEnabled: true, formEnabled: false } }) },
    });
    const segmentKey = "campaign-run-test-group";
    await prisma.marketingResource.create({
      data: { shop, kind: "SEGMENT", key: segmentKey, name: "Campaign test group", data: { tag: segmentKey } },
    });
    const createProfile = (address: string, tags: string[]) =>
      prisma.marketingProfile.create({
        data: { shop, email: address, tags, consents: { create: { channel: "EMAIL", status: "SUBSCRIBED", suppressed: false, source: "test", occurredAt: new Date() } } },
      });
    const target = await createProfile("campaign-run-test@example.com", [segmentKey]);
    const other = await createProfile("campaign-run-other@example.com", [segmentKey]);
    const outside = await createProfile("campaign-run-outside@example.com", []);
    const source = await prisma.marketingCampaign.create({
      data: { shop, name: "One-contact source", subject: "Test campaign", content: store.json(defaultContent), audience: { version: 2, includeKeys: [segmentKey], excludeKeys: [] }, smartSendingHours: 16, recipientMode: "SCHEDULE_TIME" },
    });
    const scheduledAt = new Date(Date.now() + 2 * 60 * 1000);
    const testRequest = (to: string | null, at = scheduledAt.toISOString()) => request({ action: "run-campaign-test", id: source.id, to, at });
    const countBefore = await prisma.marketingCampaign.count({ where: { shop, testOfCampaignId: source.id } });
    assert.equal((await api.POST(testRequest("unknown-test@example.com"))).status, 400, "a campaign test still requires a matching profile");
    assert.equal((await api.POST(testRequest(outside.email))).status, 400, "a campaign test address must belong to the selected audience");
    assert.equal((await api.POST(testRequest(target.email, "invalid"))).status, 400, "an invalid date cannot schedule a campaign test");
    assert.equal((await api.POST(testRequest(target.email, new Date(Date.now() - 60_000).toISOString()))).status, 400, "a past date cannot schedule a campaign test");
    assert.equal(await prisma.marketingCampaign.count({ where: { shop, testOfCampaignId: source.id } }), countBefore);
    const queued = await api.POST(testRequest(target.email));
    assert.equal(queued.status, 200, await queued.clone().text());
    const { id: testId } = await queued.json();
    const otherQueued = await api.POST(testRequest(other.email));
    assert.equal(otherQueued.status, 200, "a second eligible address can also be used for testing");
    const { id: otherTestId } = await otherQueued.json();
    assert.notEqual(otherTestId, testId);
    await api.POST(request({ action: "cancel", id: otherTestId }));
    assert.equal((await api.POST(testRequest(target.email))).status, 400, "a pending test must be cancelled before rescheduling");
    const testRun = await prisma.marketingCampaign.findUniqueOrThrow({ where: { id: testId }, include: { messages: true } });
    assert.equal(testRun.testOfCampaignId, source.id);
    assert.equal(testRun.status, "SCHEDULED");
    assert.equal(testRun.recipientMode, "SEND_TIME");
    assert.equal(testRun.smartSendingHours, 0);
    assert.equal((await prisma.marketingCampaign.findUniqueOrThrow({ where: { id: source.id } })).smartSendingHours, 16);
    assert.equal(testRun.messages.length, 1);
    assert.equal(testRun.messages[0].profileId, target.id);
    assert.equal(testRun.scheduledAt?.toISOString(), scheduledAt.toISOString());
    assert.equal(testRun.messages[0].dueAt.toISOString(), scheduledAt.toISOString());
    assert.equal((await prisma.marketingCampaign.findUniqueOrThrow({ where: { id: source.id } })).status, "DRAFT");
    await prisma.marketingCampaign.update({ where: { id: testId }, data: { expandedAt: null } });
    const sentBefore = sent.length;
    await worker.runMarketing();
    assert.equal(sent.length, sentBefore, "the worker must not send before the selected time");
    assert.equal((await prisma.marketingMessage.findFirstOrThrow({ where: { campaignId: testId } })).status, "PENDING");
    const dueNow = new Date(Date.now() - 1000);
    await prisma.marketingCampaign.update({ where: { id: testId }, data: { scheduledAt: dueNow } });
    await prisma.marketingMessage.updateMany({ where: { campaignId: testId }, data: { dueAt: dueNow } });
    await worker.runMarketing();
    assert.equal(sent.length, sentBefore + 1);
    assert.equal(await prisma.marketingMessage.count({ where: { campaignId: testId, profileId: other.id } }), 0);
    const delivered = await prisma.marketingMessage.findFirstOrThrow({ where: { campaignId: testId } });
    assert.equal(delivered.status, "SENT");
    assert.equal((await prisma.marketingCampaign.findUniqueOrThrow({ where: { id: testId } })).status, "COMPLETED");
    await prisma.marketingEvent.create({ data: { shop, key: `campaign-test-click:${testId}`, type: "CLICKED", profileId: target.id, messageId: delivered.id, occurredAt: new Date(), payload: {} } });
    const { findEmailAttribution } = await import("../lib/marketing/attribution");
    assert.equal(await findEmailAttribution(prisma, target.id, new Date()), null);
    const { marketingAnalytics } = await import("../lib/marketing/analytics");
    assert.equal((await marketingAnalytics(30)).rows.some((row) => row.key === testId), false);
    const another = await api.POST(testRequest(target.email));
    const secondId = (await another.json()).id;
    assert.notEqual(secondId, testId);
    // Previously queued tests retain the source's window but must also bypass it.
    await prisma.marketingCampaign.update({ where: { id: secondId }, data: { scheduledAt: dueNow, smartSendingHours: 16 } });
    await prisma.marketingMessage.updateMany({ where: { campaignId: secondId }, data: { dueAt: dueNow } });
    await worker.runMarketing();
    const repeated = await prisma.marketingMessage.findFirstOrThrow({ where: { campaignId: secondId } });
    assert.equal(repeated.status, "SENT", "a repeated scheduled test bypasses recent-email spacing");
    assert.equal(sent.length, sentBefore + 2);
    await prisma.marketingCampaign.update({ where: { id: source.id }, data: { status: "SCHEDULED", scheduledAt: dueNow } });
    await worker.runMarketing();
    const skipped = await prisma.marketingMessage.findFirstOrThrow({ where: { campaignId: source.id, profileId: target.id } });
    assert.equal(skipped.status, "CANCELLED");
    assert.match(skipped.error || "", /Smart Sending/);
});

test("staff prepares one-contact Shopify flow tests and simulates a delivery date without widening the audience", async () => {
  const api = await import("../app/api/marketing/route");
  const request = (body: object) => new Request("https://app.example/api/marketing", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Basic " + Buffer.from("staff:test-password").toString("base64") },
    body: JSON.stringify(body),
  });
  await prisma.marketingMessage.updateMany({ where: { shop, flowKey: "b2b-welcome", status: "PENDING" }, data: { status: "CANCELLED" } });
  const b2bResource = await prisma.marketingResource.findUniqueOrThrow({ where: { shop_kind_key: { shop, kind: "FLOW", key: "b2b-welcome" } } });
  await prisma.marketingResource.update({ where: { id: b2bResource.id }, data: { enabled: false, data: store.json({ ...(b2bResource.data as object), reviewed: true }) } });
  const chosen = await prisma.marketingProfile.create({ data: {
    shop, email: "flow-choice@example.com", tags: ["b2b"],
    consents: { create: { channel: "EMAIL", status: "SUBSCRIBED", suppressed: false, source: "test", occurredAt: new Date() } },
  } });
  const bystander = await prisma.marketingProfile.create({ data: {
    shop, email: "flow-bystander@example.com", tags: ["b2b"],
    consents: { create: { channel: "EMAIL", status: "SUBSCRIBED", suppressed: false, source: "test", occurredAt: new Date() } },
  } });
  const prepared = await api.POST(request({ action: "prepare-flow-test", key: "b2b-welcome", to: chosen.email }));
  assert.equal(prepared.status, 200, await prepared.clone().text());
  assert.equal((await prepared.json()).enabled, true);
  const { enroll } = await import("../lib/marketing/flows");
  await store.atomic(async (tx) => {
    await enroll(tx, "b2b-welcome", bystander.id, "shopify:bystander-test", new Date());
    await enroll(tx, "b2b-welcome", chosen.id, "shopify:chosen-test", new Date());
  });
  assert.equal(await prisma.marketingMessage.count({ where: { shop, profileId: bystander.id, flowKey: "b2b-welcome" } }), 0);
  assert.equal(await prisma.marketingMessage.count({ where: { shop, profileId: chosen.id, flowKey: "b2b-welcome", status: "PENDING" } }), 1);
  const stopping = await api.POST(request({ action: "stop-flow-test", key: "b2b-welcome" }));
  assert.equal(stopping.status, 200, await stopping.clone().text());
  assert.equal((await stopping.json()).enabled, false);
  assert.equal(await prisma.marketingMessage.count({ where: { shop, profileId: chosen.id, flowKey: "b2b-welcome", status: "CANCELLED" } }), 1);
  for (const key of ["abandoned-cart", "welcome"] as const) {
    await prisma.marketingMessage.updateMany({ where: { shop, flowKey: key, status: "PENDING" }, data: { status: "CANCELLED" } });
    const resource = await prisma.marketingResource.findUniqueOrThrow({ where: { shop_kind_key: { shop, kind: "FLOW", key } } });
    const current = resource.data as unknown as import("../lib/marketing/flow-config").FlowConfig;
    const upgraded = key === "abandoned-cart"
      ? (await import("../lib/marketing/cart-config")).cartDraft(current)
      : (await import("../lib/marketing/welcome-config")).welcomeDraft(current);
    await prisma.marketingResource.update({ where: { id: resource.id }, data: { enabled: false, data: store.json({ ...upgraded, reviewed: true }) } });
    const start = await api.POST(request({ action: "prepare-flow-test", key, to: chosen.email }));
    assert.equal(start.status, 200, `${key}: ${await start.clone().text()}`);
    const saved = await start.json();
    assert.equal(saved.data[key === "welcome" ? "welcome" : "cart"].testEmail, chosen.email);
    const stop = await api.POST(request({ action: "stop-flow-test", key }));
    assert.equal(stop.status, 200, `${key}: ${await stop.clone().text()}`);
  }
  const deliveryResource = await prisma.marketingResource.findUniqueOrThrow({ where: { shop_kind_key: { shop, kind: "FLOW", key: "delivery-upsell" } } });
  await prisma.marketingResource.update({ where: { id: deliveryResource.id }, data: { enabled: false, data: store.json({ ...(deliveryResource.data as object), reviewed: true }) } });
  const deliveryDay = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
  const simulation = await api.POST(request({ action: "simulate-delivery-test", to: chosen.email, deliveryDate: deliveryDay }));
  assert.equal(simulation.status, 200, await simulation.clone().text());
  const result = await simulation.json();
  const test = await prisma.marketingCampaign.findUniqueOrThrow({ where: { id: result.id }, include: { messages: true } });
  assert.equal(test.testOfCampaignId, "flow:delivery-upsell");
  assert.equal(test.messages.length, 1);
  assert.equal(test.messages[0].profileId, chosen.id);
  assert.equal(test.scheduledAt?.toISOString(), result.dueAt);
  assert.equal((await prisma.marketingResource.findUniqueOrThrow({ where: { id: deliveryResource.id } })).enabled, false);
});
test("campaign content is shared, compactable and delivered without expanding recipient storage", async () => {
  const priorShop = process.env.SHOPIFY_SHOP_DOMAIN;
  const testShop = "storage-audit.myshopify.com";
  process.env.SHOPIFY_SHOP_DOMAIN = testShop;
  try {
    const storage = await import("../lib/marketing/content-storage");
    const maintenance = await import("../lib/marketing/storage-maintenance");
    await store.seed();
    await prisma.marketingResource.create({ data: { shop: testShop, kind: "SETTINGS", key: "global", name: "Storage test settings", data: {} } });
    const settings = await prisma.marketingResource.findUniqueOrThrow({ where: { shop_kind_key: { shop: testShop, kind: "SETTINGS", key: "global" } } });
    const setSending = (enabled: boolean) => prisma.marketingResource.update({ where: { id: settings.id }, data: { data: { ...(settings.data as object), postalAddress: "123 Test Street", operations: { sendingEnabled: enabled, ingestEnabled: true, migrationConfirmed: true } } } });
    await setSending(false);
    const copy = { ...defaultContent, body: "Shared immutable campaign copy", logo: "data:image/png;base64," + crypto.randomBytes(100000).toString("base64") };
    const first = await storage.saveCampaignContent(prisma, testShop, copy);
    const second = await storage.saveCampaignContent(prisma, testShop, copy);
    assert.deepEqual(first, second);
    assert.ok(JSON.stringify(first).length < 100);
    assert.equal(await prisma.marketingResource.count({ where: { shop: testShop, kind: "CAMPAIGN_CONTENT" } }), 1);
    const resolved = await storage.resolveCampaignContent(prisma, testShop, first);
    assert.equal(resolved.logo, copy.logo);
    await assert.rejects(storage.resolveCampaignContent(prisma, "other.myshopify.com", first), /missing or damaged/);
    await assert.rejects(storage.resolveCampaignContent(prisma, testShop, { campaignContentRef: "broken" }), /Invalid/);
    const campaign = await prisma.marketingCampaign.create({ data: { shop: testShop, name: "Storage test", subject: "Storage test", content: copy, audience: {}, status: "SENDING", recipientMode: "SCHEDULE_TIME", smartSendingHours: 0 } });
    const messages = [];
    for (let n = 0; n < 2; n++) {
      const p = await store.atomic(async (tx) => {
        const p = await store.identify(tx, { email: `storage-${n}@example.com` });
        await store.consent(tx, p.id, "EMAIL", n ? "UNSUBSCRIBED" : "SUBSCRIBED", "test", new Date());
        return p;
      });
      messages.push(await prisma.marketingMessage.create({ data: { shop: testShop, key: `storage-${n}`, profileId: p.id, campaignId: campaign.id, channel: "EMAIL", subject: "Storage test", content: copy, dueAt: new Date() } }));
    }
    const dry = await maintenance.compactCampaignMessages();
    assert.equal(dry.candidates, 2);
    assert.equal(dry.compacted, 0);
    assert.ok(dry.serializedBytes > dry.uniqueSnapshotBytes);
    const compacted = await maintenance.compactCampaignMessages({ apply: true });
    assert.equal(compacted.compacted, 2);
    for (const original of messages) {
      const saved = await prisma.marketingMessage.findUniqueOrThrow({ where: { id: original.id } });
      assert.deepEqual(saved.content, first);
      for (const field of ["token", "status", "key", "profileId", "campaignId", "providerId"] as const) assert.equal(saved[field], original[field]);
      assert.equal(saved.dueAt.getTime(), original.dueAt.getTime());
    }
    assert.equal((await maintenance.compactCampaignMessages({ apply: true })).compacted, 0, "maintenance is repeatable");
    const old = new Date(Date.now() - 40 * 86400000);
    await prisma.marketingWebhookInbox.createMany({ data: [
      { shop: testShop, key: "storage-old-done", topic: "customers/update", payload: { body: "large".repeat(1000) }, status: "DONE", processedAt: old },
      { shop: testShop, key: "storage-old-failed", topic: "customers/update", payload: { retain: true }, status: "FAILED", createdAt: old },
      { shop: testShop, key: "storage-recent", topic: "customers/update", payload: { retain: true }, status: "DONE", processedAt: new Date() },
    ] });
    assert.equal((await maintenance.compactProcessedInbox()).candidates, 1);
    assert.equal((await maintenance.compactProcessedInbox({ apply: true })).compacted, 1);
    const retained = await prisma.marketingWebhookInbox.findMany({ where: { shop: testShop, key: { in: ["storage-old-failed", "storage-recent"] } } });
    assert.ok(retained.every((row) => (row.payload as { retain?: boolean }).retain));
    await prisma.marketingWebhookInbox.updateMany({ where: { shop: testShop }, data: { status: "DONE" } });
    await setSending(true);
    await assert.rejects(maintenance.compactProcessedInbox({ apply: true }), /Pause sending/);
    const before = sent.length;
    await worker.runMarketing();
    const delivered = await prisma.marketingMessage.findUniqueOrThrow({ where: { id: messages[0].id } });
    assert.equal(delivered.status, "SENT");
    assert.deepEqual(delivered.content, first, "sending must not store expanded artwork in recipient rows again");
    assert.equal((await prisma.marketingMessage.findUniqueOrThrow({ where: { id: messages[1].id } })).status, "CANCELLED", "consent is still enforced");
    assert.equal(sent.length, before + 1);
    assert.match(String(sent[sent.length - 1].html), /Shared immutable campaign copy/);
    const attachments = sent[sent.length - 1].attachments as { content: string }[];
    assert.equal(attachments[0].content, copy.logo.split(",")[1], "artwork bytes are unchanged");
    await worker.runMarketing();
    assert.equal(sent.length, before + 1, "replay cannot send a duplicate");
    const damaged = await prisma.marketingMessage.create({ data: { shop: testShop, key: "storage-missing", profileId: messages[0].profileId, campaignId: campaign.id, channel: "EMAIL", subject: "Missing snapshot", content: { campaignContentRef: "0".repeat(64) }, dueAt: new Date() } });
    await prisma.marketingCampaign.update({ where: { id: campaign.id }, data: { status: "SENDING" } });
    await worker.runMarketing();
    const failed = await prisma.marketingMessage.findUniqueOrThrow({ where: { id: damaged.id } });
    assert.equal(failed.status, "FAILED");
    assert.match(failed.error || "", /missing or damaged/);
    assert.equal(sent.length, before + 1, "missing content never sends a fallback email");
  } finally { process.env.SHOPIFY_SHOP_DOMAIN = priorShop; }
});
registerWelcomeTests(() => ({ prisma, store, worker }));

test("direct mailable alignment is scoped, atomic, and preserves consent while campaigns use source eligibility", async () => {
  const previousShop=process.env.SHOPIFY_SHOP_DOMAIN;
  process.env.SHOPIFY_SHOP_DOMAIN="alignment.myshopify.com";
  const currentShop=process.env.SHOPIFY_SHOP_DOMAIN;
  try {
    const {alignMailableSource}=await import("../lib/marketing/mailable-alignment");
    const {resolveCampaignAudience,resolvedAudienceWhere,campaignConsentEligible}=await import("../lib/marketing/campaign-audience");
    const {eligible}=await import("../lib/marketing/rules");
    await store.seed();
    const settings=await prisma.marketingResource.create({data:{shop:currentShop,kind:"SETTINGS",key:"global",name:"Settings",data:{postalAddress:"123 Test Street",operations:{sendingEnabled:false,ingestEnabled:true,migrationConfirmed:true}}}});
    const profiles=[];
    for(let i=0;i<7;i++) profiles.push(await prisma.marketingProfile.create({data:{shop:currentShop,email:`aligned-${i}@example.com`,properties:{keep:"original"},lists:i===6?["VIP"]:[],consents:i===2?undefined:{create:{channel:"EMAIL",status:i===3?"UNSUBSCRIBED":i===1||i===6?"NEVER_SUBSCRIBED":"SUBSCRIBED",suppressed:i===3||i===4,source:"original",occurredAt:new Date()}}}}));
    const consentsBefore=await prisma.marketingConsent.findMany({where:{profile:{shop:currentShop}},orderBy:{id:"asc"}});
    const untouchedBefore=await prisma.marketingProfile.findMany({where:{id:{in:profiles.slice(5).map(p=>p.id)}},orderBy:{id:"asc"}});
    const unrelatedBefore=await prisma.marketingResource.findMany({where:{shop:currentShop,NOT:{kind:"SEGMENT",key:"mailable"}},orderBy:{id:"asc"}});
    const source={id:"Rr5yRa",name:"2025 Mailable Subscribers",checkedAt:new Date().toISOString(),members:profiles.slice(0,5).map((p,i)=>({id:`k-${i}`,email:p.email!,canReceiveMarketing:true}))};
    const dry=await alignMailableSource(source);
    assert.equal(dry.eligible,3);assert.equal(dry.locallyBlocked,2);assert.equal(dry.importedProfiles,0);
    assert.deepEqual((await prisma.marketingProfile.findUniqueOrThrow({where:{id:profiles[1].id}})).properties,{keep:"original"});
    await assert.rejects(alignMailableSource({...source,members:[...source.members,{id:"missing",email:"not-imported@example.com",canReceiveMarketing:true}]},true),/missing locally/);
    await assert.rejects(alignMailableSource({...source,members:source.members.map(m=>({...m,canReceiveMarketing:false}))},true),/marketability evidence/);
    const applied=await alignMailableSource(source,true);assert.equal(applied.eligible,3);
    assert.deepEqual(await prisma.marketingConsent.findMany({where:{profile:{shop:currentShop}},orderBy:{id:"asc"}}),consentsBefore);
    assert.deepEqual(await prisma.marketingProfile.findMany({where:{id:{in:profiles.slice(5).map(p=>p.id)}},orderBy:{id:"asc"}}),untouchedBefore);
    assert.deepEqual(await prisma.marketingResource.findMany({where:{id:{in:unrelatedBefore.map(r=>r.id)}},orderBy:{id:"asc"}}),unrelatedBefore);
    assert.equal(await prisma.marketingMessage.count({where:{shop:currentShop}}),0);
    const audience={version:2,includeKeys:["mailable"],excludeKeys:[]};
    const resolved=await resolveCampaignAudience(prisma,audience);
    assert.equal(await prisma.marketingProfile.count({where:resolvedAudienceWhere(resolved)}),3);
    assert.equal(await prisma.marketingProfile.count({where:store.audienceWhere({list:"VIP"})}),0,"proof does not grant other list eligibility");
    const never=await prisma.marketingProfile.findUniqueOrThrow({where:{id:profiles[1].id},include:{consents:true}});
    assert.equal(eligible(never.consents[0]),false,"flow consent is unchanged");
    assert.equal(campaignConsentEligible(never,resolved),true);
    assert.equal(campaignConsentEligible(never,{...resolved,includes:[{list:"VIP"}]}),false);
    assert.equal(campaignConsentEligible(never,resolved,"SMS_MARKETING"),false);
    const {audienceDirectory}=await import("../lib/marketing/audiences");
    assert.equal((await audienceDirectory(new URL("https://app.example/api/marketing?view=audience&group=mailable"))).total,3);
    await prisma.marketingResource.update({where:{id:settings.id},data:{data:{postalAddress:"123 Test Street",operations:{sendingEnabled:true,ingestEnabled:true,migrationConfirmed:true}}}});
    await assert.rejects(alignMailableSource(source,true),/Pause customer sending/);
    const campaign=await prisma.marketingCampaign.create({data:{shop:currentShop,name:"Aligned source",subject:"Scoped campaign",content:store.json(defaultContent),audience,status:"SCHEDULED",scheduledAt:new Date(Date.now()-1000),smartSendingHours:0}});
    await prisma.marketingMessage.create({data:{shop:currentShop,key:"alignment-flow",profileId:never.id,flowKey:"b2b-welcome",channel:"EMAIL",subject:"Must not send flow",content:store.json(defaultContent),dueAt:new Date()}});
    const sentBefore=sent.length;await worker.runMarketing();
    assert.equal(sent.length,sentBefore+3,"only eligible source members receive campaign email");
    assert.equal(await prisma.marketingMessage.count({where:{campaignId:campaign.id,status:"SENT"}}),3);
    assert.equal((await prisma.marketingMessage.findUniqueOrThrow({where:{key:"alignment-flow"}})).status,"CANCELLED");
    // Frozen membership never freezes opt-outs or the source marketability proof.
    const frozen=await prisma.marketingCampaign.create({data:{shop:currentShop,name:"Frozen aligned",subject:"Frozen",content:store.json(defaultContent),audience,status:"SENDING",recipientMode:"SCHEDULE_TIME",smartSendingHours:0}});
    await prisma.marketingConsent.update({where:{profileId_channel:{profileId:never.id,channel:"EMAIL"}},data:{status:"UNSUBSCRIBED",suppressed:true}});
    await prisma.marketingProfile.update({where:{id:profiles[2].id},data:{properties:{keep:"original"}}});
    for(const p of [profiles[0],never,profiles[2],profiles[6]]) await prisma.marketingMessage.create({data:{shop:currentShop,key:`frozen-align-${p.id}`,profileId:p.id,campaignId:frozen.id,channel:"EMAIL",subject:"Frozen",content:store.json(defaultContent),dueAt:new Date()}});
    await worker.runMarketing();
    assert.equal(await prisma.marketingMessage.count({where:{campaignId:frozen.id,status:"SENT"}}),1);
    assert.equal(await prisma.marketingMessage.count({where:{campaignId:frozen.id,status:"CANCELLED"}}),3);
    assert.equal(await prisma.marketingProfile.count({where:{shop:currentShop}}),7);
  } finally {process.env.SHOPIFY_SHOP_DOMAIN=previousShop;}
});

test("mailable source fetch reads only the selected segment and refuses unsafe pagination", async () => {
  const previousKey=process.env.KLAVIYO_PRIVATE_API_KEY;
  process.env.KLAVIYO_PRIVATE_API_KEY="test-klaviyo-key";
  try {
  const {fetchMailableSource}=await import("../lib/marketing/mailable-alignment");
  const metadata={data:{attributes:{name:"2025 Mailable Subscribers",is_processing:false,profile_count:1}}};
  const row={id:"target",attributes:{email:"target@example.com",subscriptions:{email:{marketing:{can_receive_email_marketing:true}}}}};
  klaviyoPages=[metadata,{data:[row],links:{next:null}}];
  assert.equal((await fetchMailableSource()).members.length,1);
  klaviyoPages=[metadata,{data:[row],links:{next:"https://a.klaviyo.com/api/profiles/"}}];
  await assert.rejects(fetchMailableSource(),/Only the 2025/);
  klaviyoPages=[metadata,{data:[],links:{next:null}}];
  await assert.rejects(fetchMailableSource(),/membership changed/);
  klaviyoPages=[];
  } finally {
    if (previousKey === undefined) delete process.env.KLAVIYO_PRIVATE_API_KEY;
    else process.env.KLAVIYO_PRIVATE_API_KEY=previousKey;
    klaviyoPages=[];
  }
});

test("Shopify checkout consent starts Welcome once for new subscribers without replaying migrated or historical contacts", async () => {
  const previousShop = process.env.SHOPIFY_SHOP_DOMAIN;
  const previousCustomer = customer;
  process.env.SHOPIFY_SHOP_DOMAIN = "checkout-welcome.myshopify.com";
  const currentShop = process.env.SHOPIFY_SHOP_DOMAIN;
  try {
    await store.seed();
    const startedAt = new Date(Date.now() - 60_000).toISOString();
    const snapshot = { id: "Rr5yRa", batch: crypto.randomUUID(), syncedAt: startedAt };
    await prisma.marketingResource.update({ where: { shop_kind_key: { shop: currentShop, kind: "SEGMENT", key: "mailable" } },
      data: { data: { klaviyoSegment: snapshot, masterMarketing: { startedAt, engagementDays: 365 } } } });
    const welcome = await prisma.marketingResource.findUniqueOrThrow({ where: { shop_kind_key: { shop: currentShop, kind: "FLOW", key: "welcome" } } });
    await prisma.marketingResource.update({ where: { id: welcome.id }, data: { enabled: true, data: store.json({ ...welcome.data as object, reviewed: true }) } });
    const consentAt = new Date().toISOString();
    const emailConsent = { state: "subscribed", consent_updated_at: consentAt };
    const address = "checkout-welcome-new@example.com";
    await ingest.ingestShopify("checkouts/create", "checkout-welcome-checked", {
      id: "checkout-welcome-1", email: address, customer: { id: "7001", email: address },
      updated_at: consentAt,
      // A checkout's email alone is not permission to market to it.
    });
    assert.equal(await prisma.marketingMessage.count({ where: { shop: currentShop, flowKey: "welcome" } }), 0);
    customer = { ...customer, id: "gid://shopify/Customer/7001", legacyResourceId: "7001", email: address,
      emailMarketingConsent: { marketingState: "SUBSCRIBED", consentUpdatedAt: consentAt }, tags: [] };
    // Consent webhooks without an email hydrate the exact Shopify customer first.
    await ingest.ingestShopify("customers_email_marketing_consent/update", "checkout-welcome-consent", {
      customer_id: "7001", updated_at: consentAt, email_marketing_consent: emailConsent,
    });
    const profile = await prisma.marketingProfile.findUniqueOrThrow({ where: { shop_email: { shop: currentShop, email: address } } });
    assert.equal(await prisma.marketingMessage.count({ where: { profileId: profile.id, flowKey: "welcome" } }), 4);
    const audience = (await prisma.marketingResource.findUniqueOrThrow({ where: { shop_kind_key: { shop: currentShop, kind: "SEGMENT", key: "mailable" } } })).data;
    assert.equal(await prisma.marketingProfile.count({ where: { AND: [{ id: profile.id }, store.audienceWhere(audience as never)] } }), 1);
    await ingest.ingestShopify("customers_email_marketing_consent/update", "checkout-welcome-consent", { customer_id: "7001" });
    await ingest.ingestShopify("orders/create", "checkout-welcome-order", {
      id: "7001-order", created_at: consentAt, customer: { id: "7001", email: address, email_marketing_consent: emailConsent },
    });
    assert.equal(await prisma.marketingMessage.count({ where: { profileId: profile.id, flowKey: "welcome" } }), 4, "different/replayed events never duplicate Welcome");
    for (const [suffix, options] of [
      ["seed", { seed: true }], ["existing", { subscribed: true }],
      ["suppressed", { suppressed: true }], ["historical", { historical: true }],
      ["stale", { stale: true }], ["new-order", {}],
    ] as const) {
      const flags = options as { seed?: boolean; subscribed?: boolean; suppressed?: boolean; historical?: boolean; stale?: boolean };
      const email = `checkout-welcome-${suffix}@example.com`;
      const p = await prisma.marketingProfile.create({ data: {
        shop: currentShop, email, shopifyId: suffix,
        properties: flags.seed ? { klaviyoMailable: { ...snapshot, canReceiveMarketing: true } } : {},
        consents: { create: { channel: "EMAIL", status: flags.suppressed ? "UNSUBSCRIBED" : flags.subscribed ? "SUBSCRIBED" : "NEVER_SUBSCRIBED", suppressed: !!flags.suppressed, source: "test", occurredAt: new Date(0) } },
      } });
      await ingest.ingestShopify("orders/create", `checkout-welcome-${suffix}-order`, {
        id: `${suffix}-order`, created_at: consentAt,
        customer: { id: suffix, email, email_marketing_consent: { ...emailConsent, consent_updated_at: flags.stale ? new Date(0).toISOString() : consentAt } },
      }, !!flags.historical);
      assert.equal(await prisma.marketingMessage.count({ where: { profileId: p.id, flowKey: "welcome" } }), suffix === "new-order" ? 4 : 0, suffix);
    }
  } finally {
    process.env.SHOPIFY_SHOP_DOMAIN = previousShop;
    customer = previousCustomer;
  }
});

test("365-day master engagement expires automatically and opens renew eligibility without changing consent or membership history", async () => {
  const previousShop = process.env.SHOPIFY_SHOP_DOMAIN;
  process.env.SHOPIFY_SHOP_DOMAIN = "master-engagement.myshopify.com";
  const currentShop = process.env.SHOPIFY_SHOP_DOMAIN;
  try {
    const { segment, matches } = await import("../lib/marketing/rules");
    const { masterAudienceAllows } = await import("../lib/marketing/master-audience");
    const { resolveCampaignAudience, resolvedAudienceWhere, resolvedAudienceMatches, campaignConsentEligible } = await import("../lib/marketing/campaign-audience");
    const now = new Date();
    const ago = (days: number) => new Date(+now - days * 86400000);
    const startedAt = ago(410).toISOString();
    const snapshot = { id: "Rr5yRa", batch: crypto.randomUUID(), syncedAt: ago(400).toISOString() };
    const rule = segment({ klaviyoSegment: snapshot, masterMarketing: { startedAt, engagementDays: 365 } });
    await prisma.marketingResource.create({ data: { shop: currentShop, kind: "SEGMENT", key: "mailable", name: "2025 Mailable Subscribers", data: store.json(rule) } });
    const create = (name: string, joinedDays: number | null, openedDays: number | null, seed = false) => prisma.marketingProfile.create({ data: {
      shop: currentShop, email: name + "@example.com", lastOpenedAt: openedDays === null ? null : ago(openedDays),
      properties: seed ? { klaviyoMailable: { ...snapshot, canReceiveMarketing: true } }
        : joinedDays === null ? {} : { masterMarketing: { startedAt, joinedAt: ago(joinedDays).toISOString(), source: "shopify" } },
      consents: { create: { channel: "EMAIL", status: "SUBSCRIBED", suppressed: false, source: "test", occurredAt: ago(400) } },
    }, include: { consents: true } });
    const expired = await create("engagement-expired", 366, null);
    const fresh = await create("engagement-fresh", 364, null);
    const edge = await create("engagement-boundary", 365, null);
    const opened = await create("engagement-opened", 400, 2);
    const seed = await create("engagement-seed-expired", null, null, true);
    const outsider = await create("engagement-outsider", null, 1);
    const resolved = await resolveCampaignAudience(prisma, { version: 2, includeKeys: ["mailable"], excludeKeys: [] });
    for (const [p, expected] of [[expired, false], [fresh, true], [edge, true], [opened, true], [seed, false], [outsider, false]] as const) {
      assert.equal(matches(p, rule, now), expected, p.email!);
      assert.equal(resolvedAudienceMatches(p, resolved, now), expected);
      assert.equal(campaignConsentEligible(p, resolved, "EMAIL", now), expected, "frozen recipients also obey engagement eligibility");
      assert.equal(await prisma.marketingProfile.count({ where: { AND: [{ id: p.id }, resolvedAudienceWhere(resolved, "EMAIL", now)] } }), expected ? 1 : 0, "SQL and send-time rules agree");
    }
    assert.equal(await masterAudienceAllows(prisma, currentShop, expired.id), false);
    const migrationRule = segment({ ...rule, klaviyoSegment: { ...snapshot, syncedAt: now.toISOString() } });
    assert.equal(matches(seed, migrationRule, now), true, "migration baseline preserves members with missing history");
    assert.equal(await prisma.marketingProfile.count({ where: { AND: [{ id: seed.id }, store.audienceWhere(migrationRule, "EMAIL", now)] } }), 1);
    assert.equal(matches(seed, migrationRule, new Date(+now + 366 * 86400000)), false);
    const message = await prisma.marketingMessage.create({ data: { shop: currentShop, key: "engagement-reopen", profileId: expired.id, channel: "EMAIL", subject: "Earlier campaign", content: defaultContent, status: "SENT", sentAt: ago(366), dueAt: ago(366), providerId: "engagement-reopen-provider" } });
    await ingest.deliveryEvent("resend:engagement-reopen", message.providerId!, "OPENED", now, {});
    const renewed = await prisma.marketingProfile.findUniqueOrThrow({ where: { id: expired.id }, include: { consents: true } });
    assert.equal(matches(renewed, rule, now), true);
    assert.equal(await masterAudienceAllows(prisma, currentShop, expired.id), true);
    assert.deepEqual(renewed.properties, expired.properties);
    assert.deepEqual(renewed.consents, expired.consents);
    assert.equal(matches(renewed, rule, new Date(+now + 366 * 86400000)), false);
    await store.atomic((tx) => store.consent(tx, expired.id, "EMAIL", "UNSUBSCRIBED", "unsubscribe-link", new Date()));
    assert.equal(await prisma.marketingProfile.count({ where: { AND: [{ id: expired.id }, store.audienceWhere(rule)] } }), 0);
  } finally { process.env.SHOPIFY_SHOP_DOMAIN = previousShop; }
});

test("Welcome activity lists timestamped live customer enrollments with bounded history and no delivery secrets", async () => {
  const previousShop = process.env.SHOPIFY_SHOP_DOMAIN;
  process.env.SHOPIFY_SHOP_DOMAIN = "welcome-activity.myshopify.com";
  const currentShop = process.env.SHOPIFY_SHOP_DOMAIN;
  try {
    const { welcomeActivity } = await import("../lib/marketing/welcome-activity");
    const activation = new Date(Date.now() - 10000);
    await prisma.marketingEvent.create({ data: { shop: currentShop, key: "welcome-enabled:activity-test", type: "CONFIG_CHANGED", occurredAt: activation } });
    const profiles = [];
    for (let index = 0; index < 30; index++) {
      const profile = await prisma.marketingProfile.create({ data: { shop: currentShop, name: `Activity customer ${index}`, email: `welcome-activity-${index}@example.com` } });
      profiles.push(profile);
      const entryAt = new Date(+activation + (index === 28 ? -100 : 100 + index));
      await prisma.marketingEvent.create({ data: {
        shop: currentShop, key: `welcome-entry-${index}`, type: "WELCOME_ENTERED", profileId: profile.id,
        createdAt: entryAt, occurredAt: index === 0 ? new Date(+activation - 86400000) : entryAt,
        payload: index === 27 ? {} : { test: index === 29 },
      } });
      if (index < 27) await prisma.marketingMessage.create({ data: {
        shop: currentShop, profileId: profile.id, key: `activity-message-${index}`, flowKey: "welcome", flowStep: 0,
        channel: "EMAIL", subject: "Welcome", content: { ...defaultContent, body: "PRIVATE_EMAIL_CONTENT" },
        status: index < 2 ? "SENT" : index === 2 ? "FAILED" : "PENDING",
        sentAt: index < 2 ? entryAt : null, dueAt: entryAt,
        token: `PRIVATE_UNSUBSCRIBE_TOKEN_${index}`, providerId: `PRIVATE_PROVIDER_ID_${index}`,
        error: index === 2 ? "Provider rejected request" : null,
      } });
    }
    const message = await prisma.marketingMessage.findUniqueOrThrow({ where: { key: "activity-message-0" } });
    for (const [index, type] of ["DELIVERED", "DELIVERED", "OPENED"].entries())
      await prisma.marketingEvent.create({ data: { shop: currentShop, key: `activity-event-${index}`, profileId: profiles[0].id, messageId: message.id, type, occurredAt: new Date(+activation + 1000 + index) } });
    const url = (suffix = "") => new URL("https://app.example/api/marketing?view=welcome-activity" + suffix);
    const first = await welcomeActivity(url());
    assert.equal(first.liveSince, activation.toISOString());
    assert.deepEqual(first.totals, { joined: 28, sent: 2, waiting: 24, attention: 1 });
    assert.equal(first.rows.length, 25);
    assert.ok(first.nextCursor);
    const second = await welcomeActivity(url("&cursor=" + first.nextCursor));
    assert.equal(second.rows.length, 3);
    assert.equal(second.nextCursor, null);
    assert.equal(new Set([...first.rows, ...second.rows].map((row) => row.id)).size, 28);
    const searched = await welcomeActivity(url("&q=welcome-activity-0%40example.com"));
    assert.equal(searched.totals.joined, 1);
    assert.equal(searched.rows[0].profile?.id, profiles[0].id);
    assert.ok(searched.rows[0].signupAt < activation, "late processed signups are included based on actual enrollment time");
    assert.ok(searched.rows[0].triggeredAt > activation);
    assert.deepEqual(searched.rows[0].messages[0].events.map((event) => event.type), ["DELIVERED", "OPENED"]);
    const secondMessage = await prisma.marketingMessage.findUniqueOrThrow({ where: { key: "activity-message-1" } });
    for (const [index, type] of ["BOUNCED", "BOUNCED", "COMPLAINED"].entries())
      await prisma.marketingEvent.create({ data: { shop: currentShop, key: `activity-delivery-issue-${index}`, profileId: profiles[1].id, messageId: secondMessage.id, type, occurredAt: new Date() } });
    assert.equal((await welcomeActivity(url())).totals.attention, 2, "failed messages and bounced/complained customer enrollments count once each");
    const campaignMessage = await prisma.marketingMessage.create({ data: { shop: currentShop, key: "activity-non-welcome-bounce", profileId: profiles[3].id, channel: "EMAIL", subject: "Other email", content: defaultContent, status: "SENT", sentAt: new Date(), dueAt: new Date() } });
    await prisma.marketingEvent.create({ data: { shop: currentShop, key: "activity-unrelated-bounce", profileId: profiles[3].id, messageId: campaignMessage.id, type: "BOUNCED", occurredAt: new Date() } });
    assert.equal((await welcomeActivity(url())).totals.attention, 2, "unrelated email bounces do not inflate Welcome's counter");
    assert.doesNotMatch(JSON.stringify(searched), /PRIVATE_EMAIL_CONTENT|PRIVATE_UNSUBSCRIBE_TOKEN|PRIVATE_PROVIDER_ID/);
    assert.equal((await welcomeActivity(url("&scope=all"))).totals.joined, 29, "old customers are available separately, tests remain excluded");
    await assert.rejects(welcomeActivity(url("&scope=invalid")), /valid activity period/);
    const foreign = await prisma.marketingEvent.create({ data: { shop: "elsewhere.myshopify.com", key: "foreign-entry", type: "WELCOME_ENTERED", occurredAt: new Date() } });
    await assert.rejects(welcomeActivity(url("&cursor=" + foreign.id)), /first page/);
    const api = await import("../app/api/marketing/route");
    assert.equal((await api.GET(new Request(url()))).status, 401);
    process.env.DASHBOARD_USERNAME = "staff";
    process.env.DASHBOARD_PASSWORD = "test-password";
    const response = await api.GET(new Request(url("&q=welcome-activity-0%40example.com"), { headers: { authorization: "Basic " + Buffer.from("staff:test-password").toString("base64") } }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    process.env.SHOPIFY_SHOP_DOMAIN = "no-welcome-activation.myshopify.com";
    assert.equal((await welcomeActivity(url())).totals.joined, 0);
    assert.equal((await welcomeActivity(url())).liveSince, null);
  } finally { process.env.SHOPIFY_SHOP_DOMAIN = previousShop; }
});

test("maintained master audience preserves reviewed members, admits new consent before Welcome, and gates flow sends", async () => {
 const oldShop=process.env.SHOPIFY_SHOP_DOMAIN;
 process.env.SHOPIFY_SHOP_DOMAIN="master-marketing.myshopify.com";
 const currentShop=process.env.SHOPIFY_SHOP_DOMAIN;
 try {
  const {segment,matches}=await import("../lib/marketing/rules");
  const {masterAudienceAllows}=await import("../lib/marketing/master-audience");
  const {resolveCampaignAudience,campaignConsentEligible,resolvedAudienceWhere}=await import("../lib/marketing/campaign-audience");
  const {POST}=await import("../app/api/marketing/storefront/route");
  await store.seed();
  const startedAt=new Date(Date.now()-1000).toISOString();
  const snapshot={id:"Rr5yRa",batch:crypto.randomUUID(),syncedAt:startedAt};
  const rule=segment({klaviyoSegment:snapshot,masterMarketing:{startedAt}});
  await prisma.marketingResource.update({where:{shop_kind_key:{shop:currentShop,kind:"SEGMENT",key:"mailable"}},data:{data:store.json(rule)}});
  await prisma.marketingResource.create({data:{shop:currentShop,kind:"SETTINGS",key:"global",name:"Settings",data:{postalAddress:"123 Test Street",operations:{sendingEnabled:true,ingestEnabled:true,migrationConfirmed:true,formEnabled:true}}}});
  const create=async(name:string,seed=false,status="SUBSCRIBED",suppressed=false)=>prisma.marketingProfile.create({data:{shop:currentShop,email:name+"@example.com",tags:["b2b"],properties:seed?{klaviyoMailable:{...snapshot,canReceiveMarketing:true}}:{},consents:{create:{channel:"EMAIL",status,suppressed,source:"test",occurredAt:new Date()}}},include:{consents:true}});
  const seeded=await create("master-seed",true);
  await create("master-reviewed-legacy",true,"NEVER_SUBSCRIBED");
  const blocked=await create("master-blocked",true,"UNSUBSCRIBED",true);
  const outsider=await create("master-outside");
  assert.equal(await prisma.marketingProfile.count({where:store.audienceWhere(rule)}),2);
  assert.equal(await masterAudienceAllows(prisma,currentShop,seeded.id),true);
  assert.equal(await masterAudienceAllows(prisma,currentShop,outsider.id),false);
  const accepted=await create("master-shopify-new",false,"NEVER_SUBSCRIBED");
  await store.atomic(tx=>store.consent(tx,accepted.id,"EMAIL","SUBSCRIBED","shopify",new Date()));
  assert.equal(await masterAudienceAllows(prisma,currentShop,accepted.id),true);
  await store.atomic(tx=>store.consent(tx,accepted.id,"EMAIL","SUBSCRIBED","shopify",new Date()));
  assert.equal(await prisma.marketingEvent.count({where:{profileId:accepted.id,type:"MASTER_AUDIENCE_JOINED"}}),1);
  await store.atomic(tx=>store.consent(tx,blocked.id,"EMAIL","SUBSCRIBED","shopify",new Date()));
  assert.equal((await prisma.marketingConsent.findUniqueOrThrow({where:{profileId_channel:{profileId:blocked.id,channel:"EMAIL"}}})).suppressed,true);
  const imported=await create("master-historical",false,"NEVER_SUBSCRIBED");
  await store.atomic(tx=>store.consent(tx,imported.id,"EMAIL","SUBSCRIBED","klaviyo:api",new Date()));
  assert.equal(await masterAudienceAllows(prisma,currentShop,imported.id),false);
  const older=await create("master-older",false,"NEVER_SUBSCRIBED");
  await store.atomic(tx=>store.consent(tx,older.id,"EMAIL","SUBSCRIBED","shopify",new Date(+new Date(startedAt)-1000)));
  assert.equal(await masterAudienceAllows(prisma,currentShop,older.id),false);
  const welcome=await prisma.marketingResource.findUniqueOrThrow({where:{shop_kind_key:{shop:currentShop,kind:"FLOW",key:"welcome"}}});
  await prisma.marketingResource.update({where:{id:welcome.id},data:{enabled:true,data:store.json({...welcome.data as object,reviewed:true})}});
  const signup=await POST(new Request("https://app.example/api/marketing/storefront",{method:"POST",headers:{origin:"https://store.example"},body:JSON.stringify({action:"signup",email:"master-popup@example.com",emailConsent:true,timezone:"America/Los_Angeles"})}));
  assert.equal(signup.status,200,JSON.stringify(await signup.clone().json()));
  const unverified = await prisma.marketingProfile.findUniqueOrThrow({ where: { shop_email: { shop: currentShop, email: "master-popup@example.com" } } });
  assert.equal(await masterAudienceAllows(prisma,currentShop,unverified.id),false, "unconfirmed popup may not enter the audience");
  assert.equal(await prisma.marketingMessage.count({where:{profileId:unverified.id,flowKey:"welcome"}}),0);
  const firstProof = await prisma.marketingMessage.findFirstOrThrow({ where: { profileId: unverified.id, flowKey: "email-confirmation" } });
  const { POST: confirm } = await import("../app/api/marketing/confirm/route");
  assert.equal((await confirm(new Request((firstProof.content as {url:string}).url, { method:"POST" }))).status, 200);
  const joined=await prisma.marketingProfile.findUniqueOrThrow({where:{shop_email:{shop:currentShop,email:"master-popup@example.com"}},include:{consents:true}});
  assert.equal(await masterAudienceAllows(prisma,currentShop,joined.id),true,"timezone save must preserve membership");
  assert.equal(await prisma.marketingMessage.count({where:{profileId:joined.id,flowKey:"welcome"}}),4,"signup joined before Welcome enrollment");
  assert.equal(matches(joined,rule),true);
  const resolved=await resolveCampaignAudience(prisma,{version:2,includeKeys:["mailable"],excludeKeys:[]});
  assert.equal(campaignConsentEligible(joined,resolved),true);
  const other=await resolveCampaignAudience(prisma,{version:2,includeKeys:["b2b"],excludeKeys:[]});
  assert.equal(campaignConsentEligible(outsider,other),false,"other campaign audiences also stay within the master audience");
  assert.equal(await prisma.marketingProfile.count({where:{AND:[{id:outsider.id},resolvedAudienceWhere(other)]}}),0);
  assert.equal(await prisma.marketingProfile.count({where:resolvedAudienceWhere(resolved)}),4);
  const flow=await prisma.marketingResource.findUniqueOrThrow({where:{shop_kind_key:{shop:currentShop,kind:"FLOW",key:"b2b-welcome"}}});
  await prisma.marketingResource.update({where:{id:flow.id},data:{enabled:true,data:store.json({...flow.data as object,reviewed:true})}});
  for(const p of [outsider,accepted]){
   const m=await prisma.marketingMessage.create({data:{shop:currentShop,key:"master-guard:"+p.id,profileId:p.id,flowKey:"b2b-welcome",channel:"EMAIL",subject:"Master guard",content:store.json(defaultContent),dueAt:new Date()}});
   await worker.runMarketing(m.id);
   const result=await prisma.marketingMessage.findUniqueOrThrow({where:{id:m.id}});
   assert.equal(result.status,p.id===outsider.id?"CANCELLED":"SENT");
   if(p.id===outsider.id)assert.equal(result.error,"Not in 2025 Mailable Subscribers");
  }
  await store.atomic(tx=>store.consent(tx,joined.id,"EMAIL","UNSUBSCRIBED","unsubscribe-link",new Date()));
  assert.equal(await prisma.marketingProfile.count({where:{AND:[{id:joined.id},store.audienceWhere(rule)]}}),0,"unsubscribing excludes membership from campaigns immediately");
  const fresh=await prisma.marketingProfile.findUniqueOrThrow({where:{id:joined.id},include:{consents:true}});
  assert.equal(campaignConsentEligible(fresh,resolved),false);
  const resubscribed=await POST(new Request("https://app.example/api/marketing/storefront",{method:"POST",headers:{origin:"https://store.example"},body:JSON.stringify({action:"signup",email:joined.email,emailConsent:true,timezone:"America/New_York"})}));
  assert.equal(resubscribed.status,200);
  const confirmation=await prisma.marketingMessage.findFirstOrThrow({where:{profileId:joined.id,flowKey:"email-confirmation",id:{not:firstProof.id}},orderBy:{createdAt:"desc"}});
  assert.equal((await confirm(new Request((confirmation.content as {url:string}).url,{method:"POST"}))).status,200);
  assert.equal(await prisma.marketingProfile.count({where:{AND:[{id:joined.id},store.audienceWhere(rule)]}}),1,"confirmed resubscription restores eligibility");
  assert.equal(await prisma.marketingMessage.count({where:{profileId:joined.id,flowKey:"welcome"}}),4,"resubscription must not restart Welcome");
  const {alignMailableSource}=await import("../lib/marketing/mailable-alignment");
  await assert.rejects(alignMailableSource({id:"Rr5yRa",name:"2025 Mailable Subscribers",checkedAt:new Date().toISOString(),members:[{id:"source",email:seeded.email!,canReceiveMarketing:true}]}),/maintained master audience/);
 }finally{process.env.SHOPIFY_SHOP_DOMAIN=oldShop;}
});

test("free email screening blocks invalid signup/send domains, retries DNS outages and preserves consent", async () => {
  const previousShop = process.env.SHOPIFY_SHOP_DOMAIN;
  const currentShop = "email-screen.myshopify.com";
  process.env.SHOPIFY_SHOP_DOMAIN = currentShop;
  try {
    await store.seed();
    await prisma.marketingResource.create({ data: { shop: currentShop, kind: "SETTINGS", key: "global", name: "Settings", data: { postalAddress: "123 Test Street", operations: { sendingEnabled: true, ingestEnabled: true, migrationConfirmed: true, formEnabled: true } } } });
    const flow = await prisma.marketingResource.findUniqueOrThrow({ where: { shop_kind_key: { shop: currentShop, kind: "FLOW", key: "welcome" } } });
    await prisma.marketingResource.update({ where: { id: flow.id }, data: { enabled: true, data: store.json({ ...(flow.data as object), reviewed: true }) } });
    const { POST } = await import("../app/api/marketing/storefront/route");
    const signup = (email: string, extra = {}) => POST(new Request("https://app.example/api/marketing/storefront", { method: "POST", headers: { origin: "https://store.example" }, body: JSON.stringify({ action: "signup", email, emailConsent: true, anonymousId: crypto.randomUUID(), ...extra }) }));
    assert.equal((await signup("reef@invalid-mail.example")).status, 400);
    assert.equal((await signup("reef@temporary-mail.example")).status, 503);
    const suggested = await signup("reef@gmial.com");
    assert.equal((await suggested.json()).emailSuggestion, "reef@gmail.com");
    assert.equal(await prisma.marketingProfile.count({ where: { shop: currentShop } }), 0, "validation and suggestions must not create profiles, consent or Welcome runs");
    assert.equal((await signup("reef@gmial.com", { confirmEmailDomain: "reef@gmial.com" })).status, 200, "visitor can explicitly keep a routable domain");
    await prisma.marketingMessage.updateMany({ where: { shop: currentShop }, data: { status: "CANCELLED" } });
    const campaign = await prisma.marketingCampaign.create({ data: { shop: currentShop, name: "Email checks", subject: "Email checks", content: store.json(defaultContent), audience: {}, status: "SENDING", recipientMode: "SCHEDULE_TIME", smartSendingHours: 0 } });
    const before = sent.length;
    for (const [label, domain] of [["invalid", "invalid-mail.example"], ["temporary", "temporary-mail.example"], ["valid", "gmail.com"]]) {
      await prisma.marketingCampaign.update({ where: { id: campaign.id }, data: { status: "SENDING" } });
      const profile = await prisma.marketingProfile.create({ data: { shop: currentShop, email: `screen-${label}@${domain}`, consents: { create: { channel: "EMAIL", status: "SUBSCRIBED", suppressed: false, source: "test", occurredAt: new Date() } } } });
      const consentBefore = await prisma.marketingConsent.findUniqueOrThrow({ where: { profileId_channel: { profileId: profile.id, channel: "EMAIL" } } });
      const message = await prisma.marketingMessage.create({ data: { shop: currentShop, key: `screen-${label}`, profileId: profile.id, campaignId: campaign.id, channel: "EMAIL", subject: "Email checks", content: store.json(defaultContent), dueAt: new Date(), attempts: label === "temporary" ? 9 : 0 } });
      await worker.runMarketing();
      const updated = await prisma.marketingMessage.findUniqueOrThrow({ where: { id: message.id } });
      assert.equal(updated.status, label === "invalid" ? "CANCELLED" : label === "temporary" ? "PENDING" : "SENT", updated.error || label);
      if (label !== "valid") { assert.match(updated.error!, /Email check:/); assert.equal(updated.providerId, null); }
      if (label === "temporary") assert.ok(updated.dueAt.getTime() > Date.now());
      assert.deepEqual(await prisma.marketingConsent.findUniqueOrThrow({ where: { profileId_channel: { profileId: profile.id, channel: "EMAIL" } } }), consentBefore);
    }
    assert.equal(sent.length, before + 1, "only the valid domain reaches Resend");
    const { resendProvider, DeliveryError } = await import("../lib/marketing/delivery");
    await assert.rejects(resendProvider.send({ id: "preview-screen", to: "reef@invalid-mail.example", channel: "EMAIL", subject: "Preview", content: defaultContent, unsubscribe: "https://app.example/unsubscribe", internalPreview: true }), (e: unknown) => e instanceof DeliveryError && e.addressCheck && !e.uncertain);
    assert.equal(sent.length, before + 1, "direct preview also uses the final provider guard");
  } finally { process.env.SHOPIFY_SHOP_DOMAIN = previousShop; }
});

test("Shopify audience exclusions survive Klaviyo refresh and block frozen campaigns without altering other audiences", async () => {
 const previousShop=process.env.SHOPIFY_SHOP_DOMAIN;process.env.SHOPIFY_SHOP_DOMAIN="shopify-consent-scope.myshopify.com";
 const currentShop=process.env.SHOPIFY_SHOP_DOMAIN;
 try{
  const {alignMailableSource}=await import("../lib/marketing/mailable-alignment");
  const {resolveCampaignAudience,resolvedAudienceWhere}=await import("../lib/marketing/campaign-audience");
  await store.seed();
  const settings=await prisma.marketingResource.create({data:{shop:currentShop,kind:"SETTINGS",key:"global",name:"Settings",data:{postalAddress:"123 Test Street",operations:{sendingEnabled:false,ingestEnabled:true,migrationConfirmed:true}}}});
  const review={source:"shopify",state:"NOT_SUBSCRIBED",checkedAt:new Date().toISOString()};
  await prisma.marketingResource.update({where:{shop_kind_key:{shop:currentShop,kind:"SEGMENT",key:"mailable"}},data:{data:{klaviyoSegment:{id:"Rr5yRa",batch:crypto.randomUUID(),syncedAt:review.checkedAt,shopifyConsentCheckedAt:review.checkedAt}}}});
  const profile=await prisma.marketingProfile.create({data:{shop:currentShop,email:"scope-shopify@example.com",tags:["ordinary"],properties:{keep:"original",klaviyoMailable:{id:"Rr5yRa",batch:crypto.randomUUID(),canReceiveMarketing:false,klaviyoCanReceiveMarketing:true,shopifyConsent:review}},consents:{create:{channel:"EMAIL",status:"SUBSCRIBED",suppressed:false,source:"test",occurredAt:new Date()}}}});
  const consentBefore=await prisma.marketingConsent.findUniqueOrThrow({where:{profileId_channel:{profileId:profile.id,channel:"EMAIL"}}});
  const report=await alignMailableSource({id:"Rr5yRa",name:"2025 Mailable Subscribers",checkedAt:new Date().toISOString(),members:[{id:"target",email:profile.email!,canReceiveMarketing:true}]},true);
  assert.equal(report.shopifyExcluded,1);assert.equal(report.eligible,0);assert.equal(report.locallyBlocked,0);
  const reviewedAudience=await prisma.marketingResource.findUniqueOrThrow({where:{shop_kind_key:{shop:currentShop,kind:"SEGMENT",key:"mailable"}}});
  assert.equal((reviewedAudience.data as {klaviyoSegment:{shopifyConsentCheckedAt:string}}).klaviyoSegment.shopifyConsentCheckedAt,review.checkedAt);
  const refreshed=await prisma.marketingProfile.findUniqueOrThrow({where:{id:profile.id}});
  assert.equal((refreshed.properties as {klaviyoMailable:{canReceiveMarketing:boolean}}).klaviyoMailable.canReceiveMarketing,false);
  assert.deepEqual((refreshed.properties as {klaviyoMailable:{shopifyConsent:unknown}}).klaviyoMailable.shopifyConsent,review);
  const audience={version:2,includeKeys:["mailable"],excludeKeys:[]};
  assert.equal(await prisma.marketingProfile.count({where:resolvedAudienceWhere(await resolveCampaignAudience(prisma,audience))}),0);
  const campaigns=[];
  for(const [name,rules] of [["mailable",audience],["ordinary",{tag:"ordinary"}]] as const){
   const campaign=await prisma.marketingCampaign.create({data:{shop:currentShop,name,subject:name,content:store.json(defaultContent),audience:store.json(rules),status:"SENDING",recipientMode:"SCHEDULE_TIME",smartSendingHours:0}});campaigns.push(campaign);
   await prisma.marketingMessage.create({data:{shop:currentShop,key:`shopify-scope-${name}`,profileId:profile.id,campaignId:campaign.id,channel:"EMAIL",subject:name,content:store.json(defaultContent),dueAt:new Date()}});
  }
  await prisma.marketingResource.update({where:{id:settings.id},data:{data:{postalAddress:"123 Test Street",operations:{sendingEnabled:true,ingestEnabled:true,migrationConfirmed:true}}}});
  await worker.runMarketing();
  assert.equal((await prisma.marketingMessage.findUniqueOrThrow({where:{key:"shopify-scope-mailable"}})).status,"CANCELLED");
  assert.equal((await prisma.marketingMessage.findUniqueOrThrow({where:{key:"shopify-scope-ordinary"}})).status,"SENT");
  assert.deepEqual(await prisma.marketingConsent.findUniqueOrThrow({where:{profileId_channel:{profileId:profile.id,channel:"EMAIL"}}}),consentBefore);
 }finally{process.env.SHOPIFY_SHOP_DOMAIN=previousShop;}
});
