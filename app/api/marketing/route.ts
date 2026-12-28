import { historyStatus, syncHistory } from "@/lib/marketing/cart-history";
import {
  audienceBackfillStatus,
  syncAudienceBackfill,
} from "@/lib/marketing/audience-backfill";
import { cartReport } from "@/lib/marketing/cart-report";
import { flowReport, type ReportedFlow } from "@/lib/marketing/flow-report";
import { campaignReport } from "@/lib/marketing/campaign-report";
import { marketingAnalytics } from "@/lib/marketing/analytics";
import {
  engagementBackfillStatus,
  setEngagementBackfillRunning,
} from "@/lib/marketing/engagement-backfill";
import {
  campaignAudience,
  resolveCampaignAudience,
  resolvedAudienceWhere,
  campaignConsentEligible,
} from "@/lib/marketing/campaign-audience";
import { cartProducts } from "@/lib/marketing/cart";
import { cartReadiness, cancelDisabledCartFinals } from "@/lib/marketing/cart";
import { CART_ABANDONMENT_STATE_KEY } from "@/lib/marketing/cart-abandonment";
import { readStock, lowStock } from "@/lib/marketing/stock";
import { validateStock } from "@/lib/marketing/stock-config";
import { isDashboardRequestAuthorized } from "@/lib/dashboard-request-auth";
import { prisma } from "@/lib/prisma";
import { saveCampaignContent } from "@/lib/marketing/content-storage";
import {
  audienceWhere,
  atomic,
  consent,
  json,
  record,
  seed,
  shop,
} from "@/lib/marketing/store";
import {
  content,
  date,
  defaultContent,
  email,
  eligible,
  extractEmailBranding,
  MarketingSettings,
  render,
  segment,
  sharedEmailFooter,
  withBranding,
} from "@/lib/marketing/rules";
import { campaignDeliveryOrigin, resendProvider, setup } from "@/lib/marketing/delivery";
import { campaignDesignBrand, validateCampaignDesign, validateCampaignEmailSize } from "@/lib/marketing/campaign-designs";
import { processMarketingInbox, inboxUnresolved, ingestionEnabled } from "@/lib/marketing/inbox";
import { assertShopifyTestAllowed, shopifyHold } from "@/lib/marketing/inbox-safety";
import { welcomeActivity } from "@/lib/marketing/welcome-activity";
import { audienceDirectory, contactDetails } from "@/lib/marketing/audiences";
import { runMarketing } from "@/lib/marketing/worker";
import { importProfiles } from "@/lib/marketing/ingest";
import {
  cancelTestMessage,
  clearUnsentTestMessages,
  sendTestMessageNow,
} from "@/lib/marketing/message-test";
import { validateFlow } from "@/lib/marketing/flow-config";
import { deliveryDateFromTags, deliveryUpsellDueAt } from "@/lib/marketing/delivery-upsell-config";
import { enrollExistingWelcomeTest, removeProfileFromList } from "@/lib/marketing/profile-testing";
import { shopifyGraphql } from "@/lib/marketing/shopify";
import { manualBlackFridayProducts, manualMacroHolidayProducts, manualReefmasProducts, manualNewsletterProducts, resolveCampaignProductFeeds, resolveWelcomeSocialProducts } from "@/lib/marketing/campaign-product-feed";
import { inspectOrderIdentity } from "@/lib/marketing/identity-review";
import { deliveryReviewConfig, orderUpdateSkipReason } from "@/lib/marketing/order-update-review";
import { currentMarketingBrand, marketingEnv, runWithMarketingBrand } from "@/lib/marketing/context";
import { defaultMacroCampaignContent, marketingBrand, marketingBrands, type MarketingBrand } from "@/lib/marketing/brands";
import { scopedMarketingSettings as marketingSettings, validateMarketingSender } from "@/lib/marketing/settings";
import { shopifySubscriberStatus, syncShopifySubscribers, setShopifySubscriberSyncRunning } from "@/lib/marketing/shopify-subscribers";
import { previewCoralsFlowDesign, applyCoralsFlowDesign, coralsFlowDesignEvidence } from "@/lib/marketing/flow-design-rollout";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
async function loadMarketingSettings() {
  const row = await prisma.marketingResource.findUnique({
    where: { shop_kind_key: { shop: shop(), kind: "SETTINGS", key: "global" } },
  });
  const settings = marketingSettings(row?.data);
  if (settings.branding.footerConfigured) return settings;
  const delivery = await prisma.marketingResource.findUnique({
    where: {
      shop_kind_key: {
        shop: shop(),
        kind: "FLOW",
        key: "delivery-upsell",
      },
    },
  });
  const source =
    (
      delivery?.data as
        | { steps?: { content?: unknown }[] }
        | undefined
    )?.steps?.[0]?.content || {
      ...defaultContent,
      template: "b2b-wholesale",
      footerTitle: "Thank you for your business ❤️",
      footerBackgroundColor: "#244b7b",
      footerTextColor: "#ffffff",
    };
  const updated = marketingSettings({
    ...settings,
    branding: {
      ...settings.branding,
      ...sharedEmailFooter(
        withBranding(content(source), settings.branding),
      ),
    },
  });
  await prisma.marketingResource.upsert({
    where: {
      shop_kind_key: { shop: shop(), kind: "SETTINGS", key: "global" },
    },
    create: {
      shop: shop(),
      kind: "SETTINGS",
      key: "global",
      name: "Marketing settings",
      data: json(updated),
      enabled: true,
    },
    update: { data: json(updated), enabled: true },
  });
  return updated;
}
async function saveDiscoveredBranding(value: unknown, footerSource?: unknown, options: { preserveExistingLogo?: boolean } = {}) {
  const extracted = extractEmailBranding(value);
  const discovered = footerSource
    ? { ...extracted, ...sharedEmailFooter(footerSource) }
    : {
        ...(extracted.logo ? { logo: extracted.logo } : {}),
        ...(extracted.logoScale !== undefined
          ? { logoScale: extracted.logoScale }
          : {}),
      };
  const independentHeader = (() => {
    const hasReefLayout = (node: unknown): boolean => {
      if (!node || typeof node !== "object") return false;
      const v = node as Record<string, unknown>;
      return v.layout === "corals-reef" || Object.entries(v).some(([key, child]) => key !== "reefDesign" && hasReefLayout(child));
    };
    return hasReefLayout(footerSource) || hasReefLayout(value);
  })();
  if (independentHeader) {
    delete discovered.logo;
    delete discovered.logoScale;
  }
  if (!Object.keys(discovered).length) return;
  // Reef headers belong to the individual email. Avoid the legacy footer
  // migration here as it can discover a header from another saved flow too.
  const existing = independentHeader ? marketingSettings((await prisma.marketingResource.findUnique({
    where: { shop_kind_key: { shop: shop(), kind: "SETTINGS", key: "global" } },
  }))?.data) : await loadMarketingSettings();
  // A flow's saved steps can contain older, email-specific artwork. Main flow
  // saves may discover a missing header, but only an explicit designer save
  // should replace an already configured shared header and its matching scale.
  if (options.preserveExistingLogo && !footerSource && existing.branding.logo) {
    delete discovered.logo;
    delete discovered.logoScale;
    if (!Object.keys(discovered).length) return;
  }
  const updated = marketingSettings({
    ...existing,
    branding: { ...existing.branding, ...discovered },
  });
  await prisma.marketingResource.upsert({
    where: {
      shop_kind_key: { shop: shop(), kind: "SETTINGS", key: "global" },
    },
    create: {
      shop: shop(),
      kind: "SETTINGS",
      key: "global",
      name: "Marketing settings",
      data: json(updated),
      enabled: true,
    },
    update: { data: json(updated), enabled: true },
  });
}

const campaignOptions = (body: Record<string, unknown>) => ({
  smartSendingHours: body.smartSending === false ? 0 : 16,
  recipientMode:
    body.recipientMode === "SCHEDULE_TIME" ? "SCHEDULE_TIME" : "SEND_TIME",
});

function campaignContent(value: unknown) {
  const normalized = content(value);
  const designBrand = campaignDesignBrand(normalized.layout);
  if (designBrand && currentMarketingBrand() !== designBrand)
    throw new Error(`This campaign template is for ${marketingBrand(designBrand).name}.`);
  return normalized;
}

function usesPresetFooter(layout: unknown) {
  return layout === "macro-black-friday" || layout === "macro-holiday" || layout === "macro-new-year" || layout === "reefmas";
}

async function checkCampaignDesignSend(value: unknown) {
  if (!campaignDesignBrand((value as { layout?: string } | null)?.layout)) return;
  const source = campaignContent(value);
  validateCampaignDesign(source);
  const settings = await loadMarketingSettings();
  validateCampaignEmailSize(render(source, "#unsubscribe", settings.postalAddress, undefined,
    settings.organizationName, settings.branding, campaignDeliveryOrigin()));
}

async function checkedCampaignAudience(value: unknown) {
  const parsed = campaignAudience(value);
  const resolved = await atomic((tx) => resolveCampaignAudience(tx, parsed));
  if (resolved.missingKeys.length)
    throw new Error(
      `Selected audience no longer exists: ${resolved.missingKeys.join(", ")}`,
    );
  return { parsed, resolved };
}

async function scheduleCampaign(id: string, scheduledAt: Date) {
  const campaign = await prisma.marketingCampaign.findFirst({
    where: { id, shop: shop(), status: "DRAFT" },
  });
  if (!campaign) throw new Error("Only drafts can be scheduled.");
  await checkCampaignDesignSend(campaign.content);
  const { resolved } = await checkedCampaignAudience(campaign.audience);
  if (campaign.recipientMode === "SCHEDULE_TIME") {
    const storedContent = await saveCampaignContent(prisma, shop(), campaign.content);
    const profiles = await prisma.marketingProfile.findMany({
      where: resolvedAudienceWhere(resolved, campaign.channel),
      select: { id: true },
      orderBy: { id: "asc" },
    });
    await prisma.marketingMessage.deleteMany({
      where: { campaignId: campaign.id },
    });
    for (let offset = 0; offset < profiles.length; offset += 1000)
      await prisma.marketingMessage.createMany({
        data: profiles.slice(offset, offset + 1000).map((profile) => ({
          shop: shop(),
          key: `campaign:${campaign.id}:${profile.id}`,
          campaignId: campaign.id,
          profileId: profile.id,
          channel: campaign.channel,
          subject: campaign.subject,
          content: storedContent,
          dueAt: scheduledAt,
        })),
        skipDuplicates: true,
      });
    const result = await prisma.marketingCampaign.updateMany({
      where: { id: campaign.id, shop: shop(), status: "DRAFT" },
      data: {
        status: "SCHEDULED",
        scheduledAt,
        expandedAt: new Date(),
      },
    });
    if (!result.count) throw new Error("Campaign scheduling changed; reload it.");
    return profiles.length;
  }
  const result = await prisma.marketingCampaign.updateMany({
    where: { id: campaign.id, shop: shop(), status: "DRAFT" },
    data: { status: "SCHEDULED", scheduledAt, expandedAt: null },
  });
  if (!result.count) throw new Error("Only drafts can be scheduled.");
  return null;
}

async function scheduleCampaignTest(id: string, to: string, scheduledAt: Date) {
  if (Number.isNaN(scheduledAt.valueOf()) || scheduledAt.valueOf() <= Date.now())
    throw new Error("Choose a future date and time for the campaign test.");
  const original = await prisma.marketingCampaign.findFirst({
    where: { id, shop: shop(), testOfCampaignId: null },
  });
  if (!original) throw new Error("Campaign not found.");
  if (original.channel !== "EMAIL")
    throw new Error("One-contact campaign tests currently support email only.");
  await checkCampaignDesignSend(original.content);
  const settings = await loadMarketingSettings();
  const readiness = setup(settings.operations, settings.postalAddress, settings.sender);
  if (!readiness.sendingEnabled || !readiness.emailReady || !readiness.migrationConfirmed)
    throw new Error("Complete email setup, migration review, and enable customer sending before running a campaign test.");
  const { resolved } = await checkedCampaignAudience(original.audience);
  return atomic(async (tx) => {
    const profile = await tx.marketingProfile.findFirst({
      where: { shop: shop(), email: to },
      include: { consents: true },
    });
    if (!profile)
      throw new Error("This test address is not in Profiles yet. Import or sync the contact before testing.");
    await assertShopifyTestAllowed(tx, profile);
    if (!campaignConsentEligible(profile, resolved, original.channel))
      throw new Error("This contact cannot receive marketing email. Check email consent and suppression in Audiences.");
    if (!(await tx.marketingProfile.count({
      where: { id: profile.id, AND: [resolvedAudienceWhere(resolved, original.channel)] },
    })))
      throw new Error("This contact is not in the campaign's selected audience. Choose another test contact or review the audience.");
    const pending = await tx.marketingCampaign.findFirst({
      where: {
        shop: shop(),
        testOfCampaignId: original.id,
        status: { in: ["SCHEDULED", "SENDING"] },
        messages: { some: { profileId: profile.id, status: { in: ["PENDING", "SENDING", "UNKNOWN"] } } },
      },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    if (pending)
      throw new Error("A campaign test for this contact is already scheduled or sending. Cancel it before choosing another time.");
    const now = new Date();
    const test = await tx.marketingCampaign.create({
      data: {
        shop: shop(),
        name: `Test run: ${original.name}`.slice(0, 200),
        subject: original.subject,
        channel: original.channel,
        content: json(original.content),
        audience: json(original.audience),
        smartSendingHours: 0,
        recipientMode: "SEND_TIME",
        testOfCampaignId: original.id,
        status: "SCHEDULED",
        scheduledAt,
        // The worker prepares dynamic products, then uses this one message.
        // A populated expandedAt prevents audience-wide expansion.
        expandedAt: now,
      },
    });
    await tx.marketingMessage.create({
      data: {
        shop: shop(),
        key: `campaign:${test.id}:${profile.id}`,
        campaignId: test.id,
        profileId: profile.id,
        channel: original.channel,
        subject: original.subject,
        content: await saveCampaignContent(tx, shop(), original.content),
        dueAt: scheduledAt,
      },
    });
    return { id: test.id, existing: false };
  });
}

function flowTestEmail(key: string, flow: ReturnType<typeof validateFlow>) {
  if (key === "abandoned-cart") return flow.cart?.testEmail;
  if (key === "welcome") return flow.welcome?.testEmail;
  if (key === "delivery-upsell") return flow.delivery?.testEmail;
  return flow.testEmail;
}

async function setTriggerFlowTest(key: string, to: string | null) {
  if (!["b2b-welcome", "abandoned-cart", "welcome", "delivery-upsell"].includes(key))
    throw new Error("This flow has no customer-triggered test mode.");
  const settings = await loadMarketingSettings();
  const ready = setup(settings.operations, settings.postalAddress, settings.sender);
  if (to && (!ready.sendingEnabled || !ready.emailReady || !ready.migrationConfirmed || !ready.ingestEnabled))
    throw new Error("Complete email setup and enable sending and Shopify ingestion before testing a real trigger.");
  return atomic(async (tx) => {
    const resource = await tx.marketingResource.findUnique({
      where: { shop_kind_key: { shop: shop(), kind: "FLOW", key } },
    });
    if (!resource) throw new Error("Flow not found.");
    const flow = validateFlow(key, resource.data);
    const prior = flowTestEmail(key, flow);
    if (to && !flow.reviewed)
      throw new Error("Review and save this flow's messages and timing before testing its real trigger.");
    if (to && resource.enabled && !prior)
      throw new Error("Pause this live flow before preparing a one-contact test.");
    if (to && !prior && await tx.marketingMessage.count({
      where: { shop: shop(), flowKey: key, status: "PENDING" },
    }))
      throw new Error("This flow still has pending customer messages. Review and clear them before starting one-contact test mode.");
    if (!to && !prior)
      throw new Error("This flow is not in one-contact test mode.");
    const inFlight = await tx.marketingMessage.count({
      where: { shop: shop(), flowKey: key, status: { in: ["SENDING", "UNKNOWN"] } },
    });
    if (inFlight)
      throw new Error("A message is sending or needs delivery review. Resolve it before changing the test contact.");
    if (to) {
      const profile = await tx.marketingProfile.findFirst({
        where: { shop: shop(), email: to },
        include: { consents: true },
      });
      await assertShopifyTestAllowed(tx, profile ?? { email: to });
      if (profile && !eligible(profile.consents.find((c) => c.channel === "EMAIL")))
        throw new Error("This contact cannot receive marketing email. Check consent and suppression in Audiences.");
      if (key === "welcome" && profile && (
        await tx.marketingMessage.count({ where: { shop: shop(), profileId: profile.id, flowKey: "welcome" } }) ||
        await tx.marketingResource.count({ where: { shop: shop(), kind: "WELCOME_RUN", key: profile.id } })
      ))
        throw new Error("This contact already entered Welcome. Use Send test email for a visual preview, or use a new subscriber to test the real signup flow.");
    }
    await tx.marketingMessage.updateMany({
      where: { shop: shop(), flowKey: key, status: "PENDING" },
      data: { status: "CANCELLED", error: "Flow test target changed by staff" },
    });
    const next = { ...flow };
    if (key === "abandoned-cart") next.cart = { ...flow.cart!, testEmail: to || undefined, bypassRecentEmailSuppression: false };
    else if (key === "welcome") next.welcome = { ...flow.welcome!, testEmail: to || undefined, bypassRecentEmailSuppression: false };
    else if (key === "delivery-upsell") next.delivery = { ...flow.delivery!, testEmail: to || undefined };
    else next.testEmail = to || undefined;
    const updated = await tx.marketingResource.update({
      where: { id: resource.id },
      data: { data: json(validateFlow(key, next)), enabled: !!to },
    });
    await record(tx, {
      key: `staff:${crypto.randomUUID()}`,
      type: "CONFIG_CHANGED",
      payload: { kind: "FLOW_TEST", key, enabled: !!to, target: to },
    });
    return updated;
  });
}

async function simulateDeliveryFlowTest(to: string, deliveryDate: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(deliveryDate))
    throw new Error("Choose a valid delivery date.");
  const [year, month, day] = deliveryDate.split("-").map(Number);
  const checked = new Date(Date.UTC(year, month - 1, day));
  if (checked.getUTCFullYear() !== year || checked.getUTCMonth() + 1 !== month || checked.getUTCDate() !== day)
    throw new Error("Choose a valid delivery date.");
  const row = await prisma.marketingResource.findUnique({
    where: { shop_kind_key: { shop: shop(), kind: "FLOW", key: "delivery-upsell" } },
  });
  if (!row) throw new Error("Delivery notice flow not found.");
  const flow = validateFlow("delivery-upsell", row.data);
  if (!flow.reviewed || !flow.delivery)
    throw new Error("Review and save the delivery notice before testing its schedule.");
  const dueAt = deliveryUpsellDueAt({ year, month, day }, flow.delivery);
  if (dueAt <= new Date())
    throw new Error("That delivery date places the reminder in the past. Choose a later date.");
  const settings = await loadMarketingSettings();
  const ready = setup(settings.operations, settings.postalAddress, settings.sender);
  if (!ready.sendingEnabled || !ready.emailReady || !ready.migrationConfirmed)
    throw new Error("Complete email setup, migration review, and sending controls before scheduling a simulated notice.");
  return atomic(async (tx) => {
    const profile = await tx.marketingProfile.findFirst({
      where: { shop: shop(), email: to }, include: { consents: true },
    });
    if (!profile || !eligible(profile.consents.find((c) => c.channel === "EMAIL")))
      throw new Error("This address needs an existing subscribed, unsuppressed profile for a timed delivery test.");
    await assertShopifyTestAllowed(tx, profile);
    const step = flow.steps.find((item) => item.channel === "EMAIL");
    if (!step) throw new Error("Delivery notice has no email step.");
    const now = new Date();
    const test = await tx.marketingCampaign.create({
      data: {
        shop: shop(),
        name: `Test run: ${row.name}`.slice(0, 200),
        subject: step.subject,
        channel: "EMAIL",
        content: json(step.content),
        audience: json({ version: 2, includeKeys: [], excludeKeys: [] }),
        smartSendingHours: 0,
        recipientMode: "SEND_TIME",
        testOfCampaignId: "flow:delivery-upsell",
        status: "SCHEDULED",
        scheduledAt: dueAt,
        expandedAt: now,
      },
    });
    await tx.marketingMessage.create({
      data: {
        shop: shop(), key: `campaign:${test.id}:${profile.id}`,
        campaignId: test.id, profileId: profile.id, channel: "EMAIL",
        subject: step.subject, content: json(step.content), dueAt,
      },
    });
    return { id: test.id, dueAt: dueAt.toISOString() };
  });
}

const SHOPIFY_MARKETING_WEBHOOK_TOPICS = [
  "CUSTOMERS_CREATE",
  "CUSTOMERS_UPDATE",
  "CUSTOMER_TAGS_ADDED",
  "CUSTOMER_TAGS_REMOVED",
  "CUSTOMERS_EMAIL_MARKETING_CONSENT_UPDATE",
  "CUSTOMERS_MARKETING_CONSENT_UPDATE",
  "ORDERS_CREATE",
  "ORDERS_UPDATED",
  "CHECKOUTS_CREATE",
  "CHECKOUTS_UPDATE",
] as const;

type ShopifyWebhookList = {
  data?: {
    webhookSubscriptions?: {
      nodes?: { id: string; topic: string; uri: string }[];
    };
  };
};
type ShopifyWebhookCreate = {
  data?: {
    webhookSubscriptionCreate?: {
      webhookSubscription?: { id: string; topic: string; uri: string } | null;
      userErrors?: { field?: string[]; message: string }[];
    };
  };
};

const SHOPIFY_WEBHOOKS_QUERY = `
  query MarketingWebhookSubscriptions {
    webhookSubscriptions(first: 250) {
      nodes { id topic uri }
    }
  }
`;

const SHOPIFY_WEBHOOK_CREATE = `
  mutation MarketingWebhookCreate($topic: WebhookSubscriptionTopic!, $webhookSubscription: WebhookSubscriptionInput!) {
    webhookSubscriptionCreate(topic: $topic, webhookSubscription: $webhookSubscription) {
      webhookSubscription { id topic uri }
      userErrors { field message }
    }
  }
`;

async function registerShopifyMarketingWebhooks() {
  const publicBase =
    marketingEnv("APP_BASE_URL") || process.env.REEF_OPS_PUBLIC_URL;
  if (!publicBase)
    throw new Error(
      "APP_BASE_URL or REEF_OPS_PUBLIC_URL is required to register Shopify webhooks.",
    );
  const callback = new URL("/api/marketing/webhooks", publicBase);
  callback.searchParams.set("source", "shopify");
  if (currentMarketingBrand() === "macroalgae-farms") callback.searchParams.set("brand", "macroalgae-farms");
  const callbackUrl = callback.toString();
  const existing = await shopifyGraphql<ShopifyWebhookList>(
    SHOPIFY_WEBHOOKS_QUERY,
  );
  const current = existing.data?.webhookSubscriptions?.nodes || [];
  const results: {
    topic: string;
    status: "EXISTING" | "CREATED" | "SKIPPED";
    id?: string;
    message?: string;
  }[] = [];
  for (const topic of SHOPIFY_MARKETING_WEBHOOK_TOPICS) {
    if (currentMarketingBrand() === "macroalgae-farms" && !["CUSTOMERS_CREATE", "CUSTOMERS_UPDATE", "CUSTOMERS_EMAIL_MARKETING_CONSENT_UPDATE", "ORDERS_CREATE", "ORDERS_UPDATED"].includes(topic)) continue;
    const found = current.find(
      (w) => w.topic === topic && w.uri === callbackUrl,
    );
    if (found) {
      results.push({ topic, status: "EXISTING", id: found.id });
      continue;
    }
    const response = await shopifyGraphql<ShopifyWebhookCreate>(
      SHOPIFY_WEBHOOK_CREATE,
      { topic, webhookSubscription: { uri: callbackUrl } },
    );
    const created = response.data?.webhookSubscriptionCreate;
    const errors = created?.userErrors || [];
    if (errors.length) {
      const message = errors.map((e) => e.message).join("; ");
      // Shopify can report a duplicate when an equivalent subscription exists
      // but is not returned by the current page; it is safe to continue.
      if (/already exists|duplicate|taken/i.test(message)) {
        results.push({ topic, status: "SKIPPED", message });
        continue;
      }
      throw new Error(`Could not register ${topic}: ${message}`);
    }
    results.push({
      topic,
      status: "CREATED",
      id: created?.webhookSubscription?.id,
    });
  }
  return { callbackUrl, results };
}
function authorize(request: Request) {
  if (!isDashboardRequestAuthorized(request))
    return Response.json({ error: "Login required" }, { status: 401 });
  const origin = request.headers.get("origin");
  if (request.method !== "GET" && origin) {
    const allowed = new Set<string>();
    // The request URL may be the private origin used by a reverse proxy.
    allowed.add(new URL(request.url).origin);
    // Trust the public origin configured for links and storefront callbacks.
    if (process.env.APP_BASE_URL) {
      try {
        allowed.add(new URL(process.env.APP_BASE_URL).origin);
      } catch {
        /* invalid config is reported by setup */
      }
    }
    // Next/Vercel and common ingress proxies expose the browser-facing host.
    const forwardedHost =
      request.headers.get("x-forwarded-host") || request.headers.get("host");
    const forwardedProto = (
      request.headers.get("x-forwarded-proto") ||
      new URL(request.url).protocol.replace(":", "")
    )
      .split(",")[0]
      .trim();
    if (forwardedHost)
      allowed.add(`${forwardedProto}://${forwardedHost.split(",")[0].trim()}`);
    if (!allowed.has(origin))
      return Response.json({ error: "Invalid origin" }, { status: 403 });
  }
}
function requestedBrand(request: Request): MarketingBrand {
  const id = new URL(request.url).searchParams.get("brand") || "corals-anonymous";
  if (id !== "corals-anonymous" && id !== "macroalgae-farms") throw Error("Choose Corals Anonymous or Macroalgae Farms.");
  return id;
}
export async function GET(request: Request) {
  try { return await runWithMarketingBrand(requestedBrand(request), () => getMarketing(request)); }
  catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Unknown marketing brand." }, { status: 400 }); }
}
async function getMarketing(request: Request) {
  const denied = authorize(request);
  if (denied) return denied;
  try {
    const url = new URL(request.url),
      view = url.searchParams.get("view") || "overview";
    const macro = currentMarketingBrand() === "macroalgae-farms";
    if (view === "reefmas-products" || view === "snowglobe-products" || view === "last-call-products") {
      if (macro) return Response.json({ error: "Choose Corals Anonymous to select Reefmas picks." }, { status: 400 });
      const products = await manualReefmasProducts(url.searchParams.get("q") || "", {
        allVariants: view !== "reefmas-products",
        withStock: view === "last-call-products",
      });
      return Response.json({ products }, { headers: { "Cache-Control": "no-store" } });
    }
    if (view === "macro-holiday-products") {
      if (!macro) return Response.json({ error: "Choose Macroalgae Farms to select Holiday Sale products." }, { status: 400 });
      return Response.json({ products: await manualMacroHolidayProducts(url.searchParams.get("q") || "") }, { headers: { "Cache-Control": "no-store" } });
    }
    if (macro) {
      if (["welcome-activity", "cart-report", "flow-report", "cart-history", "audience-backfill", "engagement-backfill", "tracking-pixel", "stock-status", "flow-design-preview", "flow-design-evidence"].includes(view))
        return Response.json({ error: "Macroalgae Farms currently supports campaigns. Customer flows and signup forms are separate." }, { status: 400 });
      await seed();
    }
    if (view === "shopify-subscribers") return Response.json(await shopifySubscriberStatus(), { headers: { "Cache-Control": "no-store" } });
    if (view === "flow-design-preview") return Response.json(await previewCoralsFlowDesign(), { headers: { "Cache-Control": "no-store" } });
    if (view === "flow-design-evidence") return Response.json(await coralsFlowDesignEvidence(url.searchParams.get("id") || "", url.searchParams.get("after") || undefined), { headers: { "Cache-Control": "no-store" } });
    if (view === "welcome-activity")
      return Response.json(await welcomeActivity(url), { headers: { "Cache-Control": "no-store" } });
    if (view === "cart-report")
      return Response.json(await cartReport(), {
        headers: { "Cache-Control": "no-store" },
      });
    if (view === "flow-report")
      return Response.json(await flowReport(url.searchParams.get("key") as ReportedFlow,
        Number(url.searchParams.get("days") || 30), Number(url.searchParams.get("ordersPage") || 1)),
      { headers: { "Cache-Control": "no-store" } });
    if (view === "campaign-report")
      return Response.json(
        await campaignReport(url.searchParams.get("id") || "", Number(url.searchParams.get("ordersPage") || 1)),
        { headers: { "Cache-Control": "no-store" } },
      );
    if (view === "analytics")
      return Response.json(
        await marketingAnalytics(Number(url.searchParams.get("days") || 30)),
        { headers: { "Cache-Control": "no-store" } },
      );
    if (view === "cart-history")
      return Response.json(await historyStatus(), {
        headers: { "Cache-Control": "no-store" },
      });
    if (view === "audience-backfill")
      return Response.json(await audienceBackfillStatus(), {
        headers: { "Cache-Control": "no-store" },
      });
    if (view === "engagement-backfill")
      return Response.json(await engagementBackfillStatus(), {
        headers: { "Cache-Control": "no-store" },
      });
    if (view === "tracking-pixel") {
      const template = await (
        await import("node:fs/promises")
      ).readFile(
        process.cwd() + "/shopify/reef-marketing-custom-pixel.js",
        "utf8",
      );
      const base = process.env.APP_BASE_URL || process.env.REEF_OPS_PUBLIC_URL;
      if (!base || new URL(base).protocol !== "https:")
        throw new Error("Configure the public Reef Ops URL first.");
      return new Response(
        template.replace("https://YOUR-REEF-OPS-HOST", new URL(base).origin),
        {
          headers: {
            "Content-Type": "text/javascript",
            "Content-Disposition":
              "attachment; filename=reef-marketing-custom-pixel.js",
            "Cache-Control": "no-store",
          },
        },
      );
    }
    if (view === "stock-status") {
      const status = await prisma.marketingResource.findUnique({
        where: {
          shop_kind_key: { shop: shop(), kind: "SYSTEM", key: "stock-check" },
        },
      });
      return Response.json(
        { status: status?.data || null },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (view === "contact")
      return Response.json(
        { profile: await contactDetails(url.searchParams.get("id") || "") },
        { headers: { "Cache-Control": "no-store" } },
      );
    if (view === "audience")
      return Response.json(await audienceDirectory(url), {
        headers: { "Cache-Control": "no-store" },
      });
    if (view === "campaign-products") {
      return Response.json({ products: await manualNewsletterProducts(url.searchParams.get("q") || "") }, { headers: { "Cache-Control": "no-store" } });
    }
    if (view === "black-friday-products") {
      return Response.json({ products: await manualBlackFridayProducts(url.searchParams.get("q") || "") }, { headers: { "Cache-Control": "no-store" } });
    }
    if (view === "preview") {
      const s = await loadMarketingSettings();
      return new Response(
        render(
          macro ? defaultMacroCampaignContent : defaultContent,
          "#unsubscribe",
          s.postalAddress,
          undefined,
          s.organizationName,
          s.branding,
        ),
        {
          headers: { "Content-Type": "text/html", "Cache-Control": "no-store" },
        },
      );
    }
    if (view === "profile") {
      const profile = await prisma.marketingProfile.findFirst({
        where: { shop: shop(), id: url.searchParams.get("id") || "" },
        include: {
          consents: true,
          events: { orderBy: { occurredAt: "desc" }, take: 100 },
          messages: { orderBy: { createdAt: "desc" }, take: 100 },
        },
      });
      return Response.json({ profile });
    }
    const mailableAudience = await prisma.marketingResource.findUnique({
      where: { shop_kind_key: { shop: shop(), kind: "SEGMENT", key: "mailable" } },
    });
    const campaignVisibility = url.searchParams.get("campaignVisibility") === "archived" ? "archived" : "current";
    const [
      profiles,
      campaigns,
      archivedCampaignCount,
      campaignTests,
      resources,
      counts,
      messageCounts,
      eventCounts,
    ] = await Promise.all([
      prisma.marketingProfile.findMany({
        where: {
          shop: shop(),
          ...(url.searchParams.get("q")
            ? {
                OR: [
                  {
                    email: {
                      contains: url.searchParams.get("q")!,
                      mode: "insensitive" as const,
                    },
                  },
                  {
                    name: {
                      contains: url.searchParams.get("q")!,
                      mode: "insensitive" as const,
                    },
                  },
                ],
              }
            : {}),
        },
        orderBy: { id: "asc" },
        take: 100,
        ...(url.searchParams.get("cursor")
          ? { cursor: { id: url.searchParams.get("cursor")! }, skip: 1 }
          : {}),
        include: { consents: true },
      }),
      prisma.marketingCampaign.findMany({
        where: {
          shop: shop(), testOfCampaignId: null,
          archivedAt: campaignVisibility === "archived" ? { not: null } : null,
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 100,
        include: { _count: { select: { messages: true } } },
      }),
      prisma.marketingCampaign.count({
        where: { shop: shop(), testOfCampaignId: null, archivedAt: { not: null } },
      }),
      prisma.marketingCampaign.findMany({
        where: { shop: shop(), testOfCampaignId: { not: null } },
        orderBy: { createdAt: "desc" },
        take: 100,
        include: {
          _count: { select: { messages: true } },
          messages: { take: 1, select: { status: true, error: true, profile: { select: { email: true } } } },
        },
      }),
      prisma.marketingResource.findMany({
        where: {
          shop: shop(),
          kind: { in: ["FLOW", "SEGMENT", "TEMPLATE", "SYSTEM", "SETTINGS"] },
        },
        orderBy: [{ kind: "asc" }, { updatedAt: "desc" }],
        take: 200,
      }),
      Promise.all([
        prisma.marketingProfile.count({ where: { shop: shop() } }),
        prisma.marketingProfile.count({
          where: audienceWhere(segment(mailableAudience?.data || { openedDays: 365 })),
        }),
        prisma.marketingConsent.count({
          where: { suppressed: true, profile: { shop: shop() } },
        }),
      ]),
      prisma.marketingMessage.groupBy({
        by: ["status", "channel", "campaignId", "flowKey"],
        where: { shop: shop() },
        _count: true,
      }),
      prisma.marketingEvent.groupBy({
        by: ["type"],
        where: { shop: shop() },
        _count: true,
      }),
    ]);
    const campaignNames = Object.fromEntries((await prisma.marketingCampaign.findMany({
      where: { shop: shop(), id: { in: [...new Set(messageCounts.flatMap(count => count.campaignId ? [count.campaignId] : []))] } },
      select: { id: true, name: true },
    })).map(campaign => [campaign.id, campaign.name]));
    const settings = await loadMarketingSettings();
    const inboxRows = await prisma.marketingWebhookInbox.findMany({
        where: { shop: shop(), status: { not: "DONE" } },
        orderBy: { createdAt: "asc" },
        take: 20,
        select: {
          id: true,
          topic: true,
          status: true,
          attempts: true,
          error: true,
          createdAt: true,
          dueAt: true,
          payload: true,
        },
      });
    const reviewConfig = await deliveryReviewConfig(prisma);
    const skippedReviews = await prisma.marketingEvent.findMany({
      where: { shop: shop(), type: "ORDER_UPDATE_IDENTITY_CONFLICT_SKIPPED" },
      orderBy: { createdAt: "desc" }, take: 10,
      select: { id: true, payload: true, createdAt: true },
    });
    const [abandonmentState, awaitingAbandonment] = await Promise.all([
      prisma.marketingResource.findUnique({
        where: { shop_kind_key: { shop: shop(), kind: "SYSTEM", key: CART_ABANDONMENT_STATE_KEY } },
        select: { data: true },
      }),
      prisma.marketingResource.count({
        where: { shop: shop(), kind: "CART_CANDIDATE", enabled: true },
      }),
    ]);
    const abandonmentData = abandonmentState?.data && typeof abandonmentState.data === "object" && !Array.isArray(abandonmentState.data)
      ? abandonmentState.data as Record<string, unknown> : {};
    const abandonmentTime = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : null;
    const unresolved = await inboxUnresolved();
    const health = {
      cartAbandonment: {
        cutoverAt: abandonmentTime(abandonmentData.cutoverAt),
        checkedAt: abandonmentTime(abandonmentData.checkedAt),
        pending: awaitingAbandonment,
        ...(typeof abandonmentData.error === "string" && abandonmentData.error ? { error: abandonmentData.error } : {}),
      },
      skippedOrderReviews: skippedReviews.map((row) => {
        const payload = row.payload as { orderId?: string; orderLabel?: string; skipReason?: string };
        return { id: row.id, label: payload.orderLabel || payload.orderId || "Unknown order", reason: payload.skipReason || "Delivery date removed or invalid", createdAt: row.createdAt };
      }),
      inbox: inboxRows.map(({ payload, ...row }) => {
        const order = row.topic === "orders/updated" && payload && typeof payload === "object" && !Array.isArray(payload)
          ? payload as { id?: string | number; name?: string; tags?: unknown }
          : null;
        return {
          ...row,
          order: order ? {
            label: String(order.name || order.id || "Unknown order"),
            deliveryDateTag: order.tags == null ? null : !!deliveryDateFromTags(order.tags),
            skipReason: /^(Identity conflict:|Identity change requires review;)/.test(row.error || "")
              ? orderUpdateSkipReason(order.tags, reviewConfig) : null,
          } : null,
        };
      }),
      unresolved,
      shopifyHold: unresolved ? (await shopifyHold(prisma)) ?? "recipient" : null,
      skippedOrderUpdates: await prisma.marketingEvent.count({
        where: {
          shop: shop(),
          type: "ORDER_UPDATE_IDENTITY_CONFLICT_SKIPPED",
          createdAt: { gte: new Date(Date.now() - 30 * 86400000) },
        },
      }),
      lastProcessed: await prisma.marketingWebhookInbox.findFirst({
        where: { shop: shop(), status: "DONE", processedAt: { not: null } },
        orderBy: { processedAt: "desc" },
        select: { processedAt: true, topic: true },
      }),
      oldestPending: await prisma.marketingMessage.findFirst({
        where: { shop: shop(), status: "PENDING" },
        orderBy: { dueAt: "asc" },
        select: { dueAt: true, error: true },
      }),
    };
    return Response.json(
      {
        brand: marketingBrands.find(brand => brand.id === currentMarketingBrand()),
        brands: marketingBrands,
        health,
        profiles,
        nextCursor: profiles.length === 100 ? profiles[99].id : null,
        campaigns,
        campaignNames,
        archivedCampaignCount,
        campaignVisibility,
        campaignTests,
        resources,
        settings,
        counts: {
          profiles: counts[0],
          mailable: counts[1],
          suppressions: counts[2],
        },
        messageCounts,
        eventCounts,
        setup: setup(settings.operations, settings.postalAddress, settings.sender),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    console.error("Marketing read failed", e);
    return Response.json(
      {
        error:
          currentMarketingBrand() === "macroalgae-farms"
            ? "Macroalgae Farms marketing data is unavailable. Check the database and Macroalgae Farms Shopify connection."
            : "Marketing data is unavailable. Apply the marketing migration and configure DATABASE_URL and SHOPIFY_SHOP_DOMAIN.",
      },
      { status: 503 },
    );
  }
}
export async function POST(request: Request) {
  try { return await runWithMarketingBrand(requestedBrand(request), () => postMarketing(request)); }
  catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Unknown marketing brand." }, { status: 400 }); }
}
async function postMarketing(request: Request) {
  const denied = authorize(request);
  if (denied) return denied;
  try {
    const raw = await request.text();
    if (raw.length > 12000000) throw new Error("Request too large.");
    const b = JSON.parse(raw);
    if (currentMarketingBrand() === "macroalgae-farms") {
      const campaignActions = new Set(["initialize", "preview", "preview-campaign-feeds", "test-email", "run-campaign-test", "send-test-message-now", "cancel-test-message", "clear-unsent-test-messages", "run-delivery", "import", "save-settings", "audience-count", "suppress", "save-campaign", "schedule", "send-now", "cancel", "archive-campaign", "restore-campaign", "save-resource", "sync-shopify-subscribers", "pause-shopify-subscribers", "register-shopify-webhooks", "process-inbox"]);
      if (!campaignActions.has(b.action) || (b.action === "save-resource" && !["SEGMENT", "TEMPLATE"].includes(b.kind)))
        throw Error("Macroalgae Farms currently supports campaigns. Corals Anonymous flows and signup forms are separate.");
      await seed();
    }
    if (b.action === "sync-shopify-subscribers") {
      await setShopifySubscriberSyncRunning(true);
      return Response.json(await syncShopifySubscribers());
    }
    if (b.action === "apply-flow-design") return Response.json(await applyCoralsFlowDesign(String(b.fingerprint || "")));
    if (b.action === "pause-shopify-subscribers") return Response.json(await setShopifySubscriberSyncRunning(false));
    if (b.action === "check-stock") return Response.json(await lowStock());
    if (b.action === "remove-profile-list") {
      if (typeof b.profileId !== "string" || typeof b.list !== "string")
        throw new Error("Choose a contact and one of their lists.");
      return Response.json(await removeProfileFromList(b.profileId, b.list));
    }
    if (b.action === "enroll-existing-welcome-test") {
      if (typeof b.profileId !== "string")
        throw new Error("Choose a contact first.");
      return Response.json(await enrollExistingWelcomeTest(b.profileId));
    }
    if (b.action === "preview-stock") {
      const s = validateStock(b.stock);
      const snapshot = await readStock(s);
      const tracked = snapshot.variants.filter(
        (v) => v.inventoryItem.tracked && v.inventoryQuantity !== null,
      );
      return Response.json({
        collection: snapshot.collectionName,
        checked: tracked.length,
        low: tracked.filter((v) => v.inventoryQuantity! < s.threshold).length,
        variants: tracked
          .filter((v) => v.inventoryQuantity! < s.threshold)
          .slice(0, 50)
          .map((v) => ({
            id: v.id,
            product: v.product.title,
            variant: v.title,
            quantity: v.inventoryQuantity,
          })),
        at: snapshot.observedAt.toISOString(),
      });
    }
    if (
      b.action === "send-test-message-now" ||
      b.action === "send-cart-test-now"
    ) {
      if (typeof b.profileId !== "string" || typeof b.messageId !== "string")
        throw new Error("Choose a test message.");
      return Response.json(await sendTestMessageNow(b.profileId, b.messageId));
    }
    if (
      b.action === "cancel-test-message" ||
      b.action === "cancel-cart-test-message"
    ) {
      if (typeof b.profileId !== "string" || typeof b.messageId !== "string")
        throw new Error("Choose a test message.");
      await cancelTestMessage(b.profileId, b.messageId);
      return Response.json({ ok: true });
    }
    if (
      b.action === "clear-unsent-test-messages" ||
      b.action === "clear-cart-test-history"
    ) {
      if (typeof b.profileId !== "string")
        throw new Error("Choose a contact first.");
      return Response.json({
        cleared: await clearUnsentTestMessages(b.profileId),
      });
    }
    if (b.action === "run-delivery") {
      return Response.json(await runMarketing());
    }
    if (b.action === "process-inbox") {
      const result = await processMarketingInbox();
      if (result.disabled)
        return Response.json(
          {
            error:
              "Shopify ingestion is disabled. Enable and save ingestion settings first.",
          },
          { status: 409 },
        );
      return Response.json({ ...result, unresolved: await inboxUnresolved() });
    }
    if (b.action === "inspect-order-identity") {
      if (typeof b.id !== "string" || !b.id)
        throw new Error("Choose an order update to review.");
      return Response.json(await inspectOrderIdentity(b.id));
    }
    if (b.action === "retry-conflicted-order-updates") {
      if (!(await ingestionEnabled()))
        return Response.json({ error: "Shopify ingestion is disabled." }, { status: 409 });
      const rows = await prisma.marketingWebhookInbox.findMany({
        where: {
          shop: shop(), topic: "orders/updated",
          status: { in: ["PENDING", "FAILED"] },
          OR: [
            { error: { startsWith: "Identity conflict:" } },
            { error: { startsWith: "Identity change requires review;" } },
          ],
        },
        select: { id: true, payload: true },
        take: 100,
      });
      const reviewConfig = await deliveryReviewConfig(prisma);
      const ids = rows.filter((row) => {
        const order = row.payload as { tags?: unknown };
        return !!orderUpdateSkipReason(order.tags, reviewConfig);
      }).map((row) => row.id);
      if (!ids.length)
        return Response.json({ retried: 0, processed: 0, unresolved: await inboxUnresolved() });
      const reset = await prisma.marketingWebhookInbox.updateMany({
        where: { id: { in: ids }, shop: shop(), status: { in: ["PENDING", "FAILED"] } },
        data: { status: "PENDING", dueAt: new Date(), claimedAt: null },
      });
      const result = await processMarketingInbox(100, ids);
      if (result.disabled)
        return Response.json({ error: "Shopify ingestion is disabled." }, { status: 409 });
      return Response.json({ retried: reset.count, processed: result.processed, unresolved: await inboxUnresolved() });
    }
    if (b.action === "retry-inbox") {
      const result = await prisma.marketingWebhookInbox.updateMany({
        where: {
          id: String(b.id),
          shop: shop(),
          status: { in: ["FAILED", "PENDING"] },
        },
        data: {
          status: "PENDING",
          attempts: 0,
          dueAt: new Date(),
          error: null,
        },
      });
      if (!result.count)
        throw new Error("Event is already processing or complete.");
      return Response.json({ ok: true });
    }
    if (b.action === "initialize") {
      await seed();
      return Response.json({ ok: true });
    }
    if (b.action === "register-shopify-webhooks")
      return Response.json(await registerShopifyMarketingWebhooks());
    if (b.action === "preview") {
      const s = await loadMarketingSettings();
      const previewContent = await resolveCampaignProductFeeds(
        campaignContent(b.content),
        `campaign-preview:${crypto.randomUUID()}`,
      );
      return Response.json({
        html: render(
          previewContent,
          "#unsubscribe",
          s.postalAddress,
          undefined,
          s.organizationName,
          usesPresetFooter(previewContent.layout) ? s.branding : undefined,
          usesPresetFooter(previewContent.layout) ? new URL(request.url).origin : undefined,
        ),
      });
    }
    if (b.action === "preview-campaign-feeds")
      return Response.json({
        content: await resolveCampaignProductFeeds(
          campaignContent(b.content),
          `campaign-preview:${crypto.randomUUID()}`,
        ),
      });
    if (b.action === "preview-welcome-social-feed")
      return Response.json({
        content: await resolveWelcomeSocialProducts(content(b.content), `welcome-social-preview:${crypto.randomUUID()}`),
      });
    if (b.action === "test-email") {
      const to = email(b.to);
      const s = await loadMarketingSettings();
      if (!setup(s.operations, s.postalAddress, s.sender).emailReady)
        throw new Error("Complete email provider setup first.");
      const id = crypto.randomUUID();
      const testContent = await resolveCampaignProductFeeds(
        campaignContent(b.content),
        `campaign-test:${id}`,
      );
      const testBranding = usesPresetFooter(testContent.layout) ? s.branding : {
        ...s.branding,
        ...sharedEmailFooter(testContent),
      };
      await assertShopifyTestAllowed(prisma, { email: to });
      const providerId = await resendProvider.send({
        id,
        to,
        channel: "EMAIL",
        subject: `[TEST] ${String(b.subject || "Campaign preview").slice(0, 190)}`,
        content: testContent,
        address: s.postalAddress,
        organizationName: s.organizationName,
        branding: testBranding,
        sender: s.sender,
        internalPreview: true,
        beforeSend: () => assertShopifyTestAllowed(prisma, { email: to }),
        unsubscribe: `${marketingEnv("APP_BASE_URL")}/api/marketing/unsubscribe?preview=1&brand=${currentMarketingBrand()}`,
      });
      // Test sends do not have a profile/message row, so persist the provider
      // ID under a deterministic key for delivery webhooks to resolve.
      await atomic((tx) =>
        record(tx, {
          key: `test-provider:${providerId}`,
          type: "TEST_SENT",
          payload: { to, providerId },
        }),
      );
      return Response.json({ ok: true });
    }
    if (b.action === "run-campaign-test")
      return Response.json(await scheduleCampaignTest(String(b.id || ""), email(b.to), new Date(String(b.at || ""))));
    if (b.action === "prepare-flow-test")
      return Response.json(await setTriggerFlowTest(String(b.key || ""), email(b.to)));
    if (b.action === "stop-flow-test")
      return Response.json(await setTriggerFlowTest(String(b.key || ""), null));
    if (b.action === "simulate-delivery-test")
      return Response.json(await simulateDeliveryFlowTest(email(b.to), String(b.deliveryDate || "")));
    if (b.action === "import")
      return Response.json({
        results: await importProfiles(b.rows, b.dryRun !== false),
      });
    if (b.action === "save-settings") {
      const existing = await loadMarketingSettings();
      const incoming = (b.settings || {}) as Partial<MarketingSettings>;
      const s = marketingSettings({
        ...existing,
        ...incoming,
        operations: { ...existing.operations, ...(incoming.operations || {}) },
      });
      validateMarketingSender(s);
      const result = await prisma.marketingResource.upsert({
        where: {
          shop_kind_key: { shop: shop(), kind: "SETTINGS", key: "global" },
        },
        create: {
          shop: shop(),
          kind: "SETTINGS",
          key: "global",
          name: "Marketing settings",
          data: json(s),
          enabled: true,
        },
        update: { data: json(s), enabled: true },
      });
      await atomic((tx) =>
        record(tx, {
          key: `staff:settings:${crypto.randomUUID()}`,
          type: "CONFIG_CHANGED",
          payload: {
            kind: "SETTINGS",
            key: "global",
            operations: s.operations,
            attribution: s.attribution,
          },
        }),
      );
      return Response.json({ ...result, settings: s });
    }
    if (b.action === "audience-count") {
      const { resolved } = await checkedCampaignAudience(b.audience);
      return Response.json({
        count: await prisma.marketingProfile.count({
          where: resolvedAudienceWhere(resolved),
        }),
      });
    }
    if (b.action === "suppress") {
      const p = await prisma.marketingProfile.findFirst({
        where: { id: b.id, shop: shop() },
      });
      if (!p) throw new Error("Profile not found.");
      if (!["EMAIL", "SMS_MARKETING", "SMS_TRANSACTIONAL"].includes(b.channel))
        throw new Error("Invalid channel.");
      await atomic((tx) =>
        consent(
          tx,
          p.id,
          b.channel,
          "UNSUBSCRIBED",
          "staff",
          new Date(),
          "Staff suppression",
        ),
      );
      return Response.json({ ok: true });
    }
    if (b.action === "save-campaign") {
      if (!String(b.name || "").trim() || !String(b.subject || "").trim())
        throw new Error("Campaign name and subject are required.");
      const { parsed } = await checkedCampaignAudience(b.audience);
      const source = campaignContent(b.content);
      const data = {
        name: String(b.name).slice(0, 200),
        subject: String(b.subject).slice(0, 200),
        content: json(source),
        audience: json(parsed),
        ...campaignOptions(b),
      };
      if (!campaignDesignBrand(source.layout)) await saveDiscoveredBranding(data.content, b.brandingSource);
      if (b.id) {
        const result = await prisma.marketingCampaign.updateMany({
          where: { id: b.id, shop: shop(), status: "DRAFT" },
          data,
        });
        if (!result.count) throw new Error("Only drafts can be edited.");
        return Response.json({ id: b.id });
      }
      const result = await prisma.marketingCampaign.create({
        data: { shop: shop(), ...data },
      });
      return Response.json({ id: result.id });
    }
    if (b.action === "schedule") {
      const scheduledAt = date(b.at);
      if (scheduledAt < new Date())
        throw new Error("Choose a future send time.");
      const recipients = await scheduleCampaign(String(b.id), scheduledAt);
      const s = await loadMarketingSettings();
      return Response.json({
        ok: true,
        recipients,
        sendingEnabled: setup(s.operations, s.postalAddress, s.sender).sendingEnabled,
      });
    }
    if (b.action === "send-now") {
      const recipients = await scheduleCampaign(String(b.id), new Date());
      const s = await loadMarketingSettings();
      return Response.json({
        ok: true,
        recipients,
        sendingEnabled: setup(s.operations, s.postalAddress, s.sender).sendingEnabled,
      });
    }
    if (b.action === "archive-campaign" || b.action === "restore-campaign") {
      if (typeof b.id !== "string" || !b.id.trim())
        throw new Error("Choose a campaign first.");
      const archiving = b.action === "archive-campaign";
      await atomic(async (tx) => {
        const campaign = await tx.marketingCampaign.findFirst({
          where: { id: b.id, shop: shop(), testOfCampaignId: null },
          select: { id: true },
        });
        if (!campaign) throw new Error("Campaign not found.");
        await tx.marketingCampaign.updateMany({
          where: {
            id: campaign.id, shop: shop(), testOfCampaignId: null,
            archivedAt: archiving ? null : { not: null },
          },
          data: { archivedAt: archiving ? new Date() : null },
        });
      });
      return Response.json({ ok: true });
    }
    if (b.action === "cancel") {
      await atomic(async (tx) => {
        const c = await tx.marketingCampaign.findFirst({
          where: { id: b.id, shop: shop() },
        });
        if (!c) throw new Error("Campaign not found.");
        await tx.marketingCampaign.update({
          where: { id: c.id },
          data: { status: "CANCELLED" },
        });
        await tx.marketingMessage.updateMany({
          where: { campaignId: c.id, status: "PENDING" },
          data: { status: "CANCELLED" },
        });
      });
      return Response.json({ ok: true });
    }
    if (b.action === "sync-cart-history")
      return Response.json(await syncHistory());
    if (b.action === "sync-klaviyo-audience")
      return Response.json(await syncAudienceBackfill());
    if (b.action === "start-klaviyo-opens")
      return Response.json(await setEngagementBackfillRunning(true));
    if (b.action === "pause-klaviyo-opens")
      return Response.json(await setEngagementBackfillRunning(false));
    if (b.action === "preview-cart-products") {
      const address = email(b.email);
      const p = await prisma.marketingProfile.findUnique({
        where: { shop_email: { shop: shop(), email: address } },
        select: { id: true },
      });
      if (!p)
        throw new Error("Find or import this customer in Audiences first.");
      const f = validateFlow("abandoned-cart", b.flow);
      if (!f.cart) throw new Error("Review the cart flow first.");
      const products = await cartProducts({
        profileId: p.id,
        config: f,
        productIds: [],
        url: "https://coralsanonymous.com/cart",
      });
      return Response.json({ products });
    }
    if (b.action === "cart-readiness")
      return Response.json(await cartReadiness());
    if (b.action === "save-resource") {
      if (!["SEGMENT", "TEMPLATE", "FLOW"].includes(b.kind))
        throw new Error("Unsupported resource.");
      let data: ReturnType<typeof json>;
      if (b.kind === "SEGMENT") {
        const current = await prisma.marketingResource.findUnique({
          where: { shop_kind_key: { shop: shop(), kind: "SEGMENT", key: String(b.key || "") } },
        });
        if ((current?.data as { klaviyoSegment?: unknown })?.klaviyoSegment ||
            (b.data as { klaviyoSegment?: unknown })?.klaviyoSegment)
          throw new Error("This audience is aligned directly from Klaviyo; its membership is managed by the scoped alignment.");
      }
      if (b.kind === "FLOW") {
        const current = await prisma.marketingResource.findUnique({
          where: { shop_kind_key: { shop: shop(), kind: "FLOW", key: String(b.key || "") } },
        });
        const incoming = b.key === "abandoned-cart" && b.data?.cart?.finalOfferEnabled === undefined &&
          (current?.data as { cart?: { finalOfferEnabled?: boolean } })?.cart?.finalOfferEnabled === false
          ? { ...b.data, cart: { ...b.data?.cart, finalOfferEnabled: false } } : b.data;
        const f = validateFlow(String(b.key || ""), incoming);
        if (current && flowTestEmail(String(b.key || ""), current.data as unknown as ReturnType<typeof validateFlow>) !== flowTestEmail(String(b.key || ""), f))
          throw new Error("Change the real-flow test address in the Test this flow panel.");
        if (b.enabled && !f.reviewed)
          throw new Error("Review the flow configuration before enabling.");
        if (b.enabled && b.key === "low-stock") validateStock(f.stock, true);
        if (b.enabled && b.key === "welcome" && !f.welcome)
          throw new Error("Open and review the updated welcome flow before enabling it.");
        if (b.enabled && b.key === "delivery-upsell" && !f.delivery)
          throw new Error("Open and review the updated delivery upsell before enabling it.");
        if (b.enabled && b.key === "abandoned-cart" && !f.cart)
          throw new Error(
            "Open and review the updated cart flow before enabling it.",
          );
        data = json(f);
      } else
        data = json(b.kind === "SEGMENT" ? segment(b.data) : campaignContent(b.data));
      const key = String(b.key || crypto.randomUUID()).slice(0, 100);
      const result = await atomic(async tx => {
        if (b.kind === "FLOW" && key === "abandoned-cart" && b.data?.cart?.finalOfferEnabled === undefined) {
          // A stale editor that does not know this control cannot restore a removed offer.
          const current = await tx.marketingResource.findUnique({ where: {
            shop_kind_key: { shop: shop(), kind: "FLOW", key },
          }, select: { data: true } });
          if ((current?.data as { cart?: { finalOfferEnabled?: boolean } })?.cart?.finalOfferEnabled === false) {
            const flow = data as unknown as ReturnType<typeof validateFlow>;
            data = json(validateFlow(key, { ...flow, cart: { ...flow.cart, finalOfferEnabled: false } }));
          }
        }
        const result = await tx.marketingResource.upsert({
        where: { shop_kind_key: { shop: shop(), kind: b.kind, key } },
        create: {
          shop: shop(),
          kind: b.kind,
          key,
          name: String(b.name).slice(0, 200),
          data,
          enabled: !!b.enabled,
        },
        update: {
          name: String(b.name).slice(0, 200),
          data,
          enabled: !!b.enabled,
        },
        });
        const removed = b.kind === "FLOW" && key === "abandoned-cart" &&
          (data as unknown as { cart?: { finalOfferEnabled?: boolean } }).cart?.finalOfferEnabled === false
          ? (await cancelDisabledCartFinals(tx)).count : undefined;
        await record(tx, {
          key: `staff:${crypto.randomUUID()}`,
          type: "CONFIG_CHANGED",
          payload: { kind: b.kind, key, enabled: !!b.enabled, ...(removed !== undefined ? { cancelledCartFinalOffers: removed } : {}) },
        });
        return result;
      });
      if (!campaignDesignBrand((data as { layout?: string }).layout))
        await saveDiscoveredBranding(data, b.brandingSource, { preserveExistingLogo: b.kind === "FLOW" });
      return Response.json(result);
    }
    throw new Error("Unknown action.");
  } catch (e) {
    return Response.json(
      { error: e instanceof Error ? e.message : "Request failed" },
      { status: 400 },
    );
  }
}
