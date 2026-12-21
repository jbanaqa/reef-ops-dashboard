import { prisma } from "@/lib/prisma";
import { shopifyGraphql } from "./shopify";
import { atomic, consent, identify, IdentityConflictError, json, record, shop, type Tx } from "./store";
import { date, phone } from "./rules";
import { enroll } from "./flows";
import { cartCheckoutKey, completeCart } from "./cart";
import { cartMerchandise } from "./cart-merchandise";
import {
  deliveryDateFromTags,
  deliveryUpsellDueAt,
} from "./delivery-upsell-config";
import { validateFlow } from "./flow-config";
import { orderPaymentDirtyUpdate } from "./order-payments";
import { compactOrderEvidence, orderStateUpdate, type OrderEvidence } from "./order-evidence";
import { deliveryReviewConfig, orderUpdateSkipReason } from "./order-update-review";
import { applyMacroShopifyConsent, macroConsentObservationCurrent } from "./macro-subscriber-eligibility";
import { currentMarketingBrand } from "./context";
import { inMacroOrderScope } from "./macro-order-scope";

type Customer = {
  id?: string | number;
  admin_graphql_api_id?: string;
  email?: string;
  phone?: string;
  first_name?: string;
  last_name?: string;
  tags?: string | string[];
  updated_at?: string;
  email_marketing_consent?: {
    state: string | null;
    consent_updated_at?: string | null;
  };
  sms_marketing_consent?: {
    state: string | null;
    consent_updated_at?: string | null;
  };
};
type Payload = Customer & {
  contact_email?: string;
  buyer_accepts_marketing?: boolean;
  buyer_accepts_sms_marketing?: boolean;
  name?: string;
  line_items?: import("./cart").CartLine[];
  customer?: Customer;
  customerId?: string | number;
  customer_id?: string | number;
  email_address?: string;
  occurredAt?: string;
  created_at?: string;
  completed_at?: string | null;
  total_price?: string;
  currency?: string;
  presentment_currency?: string;
  subtotal_price?: string;
  taxes_included?: boolean;
  test?: boolean;
  order_id?: string | number;
  expected_delivery_at?: string;
  abandoned_checkout_url?: string;
  financial_status?: string;
  cancelled_at?: string | null;
  checkout_token?: string | null;
  discount_codes?: { code?: string }[] | null;
  token?: string;
  shopify_current_tags?: string[];
};

function isCustomerTagTopic(topic: string) {
  return [
    "customer.tags_added",
    "customer.tags_removed",
    "customers/tags_added",
    "customers/tags_removed",
  ].includes(topic);
}

function isCustomerConsentTopic(topic: string) {
  return [
    "customers_email_marketing_consent/update",
    "customers_marketing_consent/update",
  ].includes(topic);
}

function customerIdFromTagPayload(p: Payload) {
  const id = String(p.customerId || p.customer_id || p.id || "");
  return id.replace(/^gid:\/\/shopify\/Customer\//, "");
}

function webhookTags(value: Customer["tags"]) {
  return (Array.isArray(value) ? value : String(value || "").split(","))
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
}

type ShopifyCustomerLookup = {
  data?: {
    customer?: {
      id: string;
      legacyResourceId?: string | null;
      email?: string | null;
      phone?: string | null;
      firstName?: string | null;
      lastName?: string | null;
      tags?: string[];
      emailMarketingConsent?: {
        marketingState?: string | null;
        consentUpdatedAt?: string | null;
      } | null;
      smsMarketingConsent?: {
        marketingState?: string | null;
        consentUpdatedAt?: string | null;
      } | null;
    } | null;
  };
};

const SHOPIFY_CUSTOMER_LOOKUP = `
  query MarketingCustomer($id: ID!) {
    customer(id: $id) {
      id
      legacyResourceId
      email
      phone
      firstName
      lastName
      tags
      emailMarketingConsent { marketingState consentUpdatedAt }
      smsMarketingConsent { marketingState consentUpdatedAt }
    }
  }
`;

/**
 * Shopify's dedicated customer tag webhook contains the customer ID and a
 * tag delta, but it is not a reliable source for identity or consent. Always
 * hydrate the current customer so a tag change also refreshes consent that
 * may have been set before marketing webhooks were connected.
 */
async function hydrateCustomerTagPayload(
  topic: string,
  p: Payload,
): Promise<Payload> {
  const consentTopic = isCustomerConsentTopic(topic);
  if (!isCustomerTagTopic(topic) && !(consentTopic &&
      (!(p.email_address || p.email) || !p.email_marketing_consent))) return p;
  const id = customerIdFromTagPayload(p);
  if (!id) throw new Error("Shopify customer tag event is missing customerId.");

  try {
    const result = await shopifyGraphql<ShopifyCustomerLookup>(
      SHOPIFY_CUSTOMER_LOOKUP,
      { id: `gid://shopify/Customer/${id}` },
    );
    const c = result.data?.customer;
    if (!c)
      throw new Error("Shopify customer could not be loaded; retry required.");
    const normalizeConsent = (
      value:
        | { marketingState?: string | null; consentUpdatedAt?: string | null }
        | null
        | undefined,
    ) =>
      value?.marketingState
        ? {
            state: value.marketingState.toLowerCase(),
            consent_updated_at: value.consentUpdatedAt || undefined,
          }
        : undefined;
    return {
      ...p,
      id: c.legacyResourceId || id,
      email: c.email || undefined,
      phone: c.phone || undefined,
      first_name: c.firstName || undefined,
      last_name: c.lastName || undefined,
      email_marketing_consent: consentTopic && p.email_marketing_consent
        ? p.email_marketing_consent : normalizeConsent(c.emailMarketingConsent),
      sms_marketing_consent: normalizeConsent(c.smsMarketingConsent),
      shopify_current_tags: c.tags || undefined,
    };
  } catch (error) {
    // Do not acknowledge partial tag updates: the inbox retries hydration.
    throw new Error(
      "Could not hydrate Shopify customer tag event: " +
        (error instanceof Error ? error.message : "lookup failed"),
    );
  }
}

const deliveryScheduleErrors = [
  "Delivery date removed or invalid",
  "Delivery reminder window passed",
];

async function syncDeliveryUpsellAt(
  tx: Tx,
  profileId: string,
  orderId: string,
  at: Date,
  dueAt: Date | null,
) {
  const existing = await tx.marketingMessage.findFirst({
    where: {
      shop: shop(),
      profileId,
      flowKey: "delivery-upsell",
      key: { startsWith: `delivery-upsell:${profileId}:${orderId}:` },
    },
  });
  if (!dueAt || dueAt <= new Date()) {
    if (existing?.status === "PENDING")
      await tx.marketingMessage.update({
        where: { id: existing.id },
        data: {
          status: "CANCELLED",
          error: dueAt
            ? "Delivery reminder window passed"
            : "Delivery date removed or invalid",
        },
      });
    return;
  }
  if (
    existing &&
    (existing.status === "PENDING" ||
      (existing.status === "CANCELLED" &&
        deliveryScheduleErrors.includes(existing.error || "")))
  ) {
    await tx.marketingMessage.update({
      where: { id: existing.id },
      data: {
        dueAt,
        triggerAt: at,
        status: "PENDING",
        attemptedAt: null,
        sentAt: null,
        attempts: 0,
        providerId: null,
        error: null,
      },
    });
    return;
  }
  await enroll(tx, "delivery-upsell", profileId, orderId, at, {
    expectedDeliveryAt: dueAt,
  });
}

async function syncTaggedDeliveryUpsell(
  tx: Tx,
  profileId: string,
  orderId: string,
  at: Date,
  tags: Customer["tags"],
) {
  const deliveryDate = deliveryDateFromTags(tags);
  if (!deliveryDate) {
    await syncDeliveryUpsellAt(tx, profileId, orderId, at, null);
    return;
  }
  const flow = await tx.marketingResource.findUnique({
    where: {
      shop_kind_key: {
        shop: shop(),
        kind: "FLOW",
        key: "delivery-upsell",
      },
    },
  });
  if (!flow) return;
  const config = validateFlow("delivery-upsell", flow.data);
  if (!config.reviewed || !config.delivery) return;
  await syncDeliveryUpsellAt(
    tx,
    profileId,
    orderId,
    at,
    deliveryUpsellDueAt(deliveryDate, config.delivery),
  );
}

/** A checkout address is not necessarily an address on the Shopify customer.
 * Only use this exception for an unlinked email and a separately verified,
 * phone-only account. No profile, name, tag or consent moves between them. */
async function identifyWebhookContact(tx: Tx, topic: string, p: Payload, c: Customer) {
  try {
    const profile = await identify(tx, {
      email: c.email || p.email,
      phone: c.phone || p.phone,
      shopifyId: c.id ? String(c.id) : undefined,
      name: [c.first_name, c.last_name].filter(Boolean).join(" "),
    });
    return { profile, split: null };
  } catch (error) {
    if (!(error instanceof IdentityConflictError)) throw error;
    const order = topic === "orders/create" || topic === "orders/updated";
    const checkout = topic === "checkouts/create" || topic === "checkouts/update";
    const { email, phone: number, shopifyId } = error.identityHints;
    if (currentMarketingBrand() !== "corals-anonymous" || p.test || p.buyer_accepts_marketing || p.buyer_accepts_sms_marketing ||
        (!order && !checkout) || (order && !p.id) || (checkout && !(p.token || p.id)) ||
        !email || !number || !shopifyId || !c.id || c.email || !c.phone || !p.phone ||
        [c.admin_graphql_api_id, p.customerId, p.customer_id].some(value =>
          value != null && String(value).replace(/^gid:\/\/shopify\/Customer\//, "") !== shopifyId) ||
        (p.contact_email && p.contact_email.trim().toLowerCase() !== email) ||
        c.email_marketing_consent?.state || c.sms_marketing_consent?.state ||
        p.email_marketing_consent?.state || p.sms_marketing_consent?.state) throw error;
    // identify() normalized the nested phone. Require independent agreement
    // from the top-level checkout contact before using either profile.
    let contactPhone;
    try { contactPhone = phone(p.phone); } catch { throw error; }
    if (contactPhone !== number) throw error;
    const profiles = await tx.marketingProfile.findMany({
      where: { shop: shop(), OR: [
        { email, shopifyId: null, phone: null, consents: { none: { channel: { not: "EMAIL" } } } },
        { shopifyId, phone: number, email: null, consents: { none: {} } },
      ] },
    });
    const contact = profiles.find(row => row.email === email);
    const account = profiles.find(row => row.shopifyId === shopifyId);
    if (!contact || !account) throw error;
    const canonical = order ? await tx.marketingEvent.findUnique({
      where: { shop_key: { shop: shop(), key: `order:${p.id}` } },
      select: { type: true, profileId: true, occurredAt: true },
    }) : null;
    // Keep one revenue event and respect its original owner, even if the
    // order was first seen without an email. Do not adopt another buyer's order.
    const profile = canonical ? profiles.find(row => row.id === canonical.profileId) : contact;
    if (!profile || (canonical && canonical.type !== "ORDER")) throw error;
    const orderAt = canonical?.occurredAt || (order && p.created_at ? date(p.created_at) : null);
    if (order && (!orderAt || +orderAt > Date.now() + 300000)) throw error;
    return { profile, split: { ids: [contact.id, account.id], orderAt } };
  }
}

async function notePurchase(tx: Tx, ids: string[], orderAt: Date) {
  await tx.marketingProfile.updateMany({
    where: { shop: shop(), id: { in: ids }, OR: [{ lastOrderAt: null }, { lastOrderAt: { lt: orderAt } }] },
    data: { lastOrderAt: orderAt },
  });
  await tx.marketingMessage.updateMany({
    where: { shop: shop(), profileId: { in: ids }, flowKey: "abandoned-cart",
      status: "PENDING", triggerAt: { lte: orderAt } },
    data: { status: "CANCELLED", error: "Order placed" },
  });
}

export async function ingestShopify(
  topic: string,
  key: string,
  p: Payload,
  historical = false,
) {
  // Shopify can retry rejected deliveries after the connection is restored.
  // Do not import earlier sales via that path, even on a later edit.
  if (currentMarketingBrand() === "macroalgae-farms" &&
      (topic === "orders/create" || topic === "orders/updated") &&
      !inMacroOrderScope(String(p.id || ""), Date.parse(p.created_at || "")))
    return { skipped: true };
  p = await hydrateCustomerTagPayload(topic, p);
  return atomic(async (tx) => {
    if (
      await tx.marketingEvent.findUnique({
        where: { shop_key: { shop: shop(), key } },
      })
    )
      return { duplicate: true };
    const tagTopic = isCustomerTagTopic(topic);
    const consentTopic = isCustomerConsentTopic(topic);
    const c = tagTopic
      ? p
      : consentTopic
        ? { ...p, id: p.customer_id || p.id, email: p.email_address || p.email }
        : topic.startsWith("customers/")
          ? p
          : p.customer || {};
    if (
      topic.startsWith("checkouts/") &&
      !(c.email || p.email || c.phone || p.phone || c.id)
    ) {
      await record(tx, {
        key,
        type: "CHECKOUT_UNIDENTIFIED",
        payload: { checkoutId: String(p.id || p.token || "") },
      });
      return { skipped: true };
    }
    const at = date(
      p.updated_at ||
        p.created_at ||
        p.occurredAt ||
        p.email_marketing_consent?.consent_updated_at ||
        p.sms_marketing_consent?.consent_updated_at ||
        new Date().toISOString(),
    );
    if (at > new Date(Date.now() + 300000))
      throw new Error("Future event timestamp rejected.");
    let resolved;
    try {
      resolved = await identifyWebhookContact(tx, topic, p, c);
    } catch (error) {
      if (
        topic !== "orders/updated" ||
        !(error instanceof IdentityConflictError) ||
        !p.id
      ) throw error;
      const skipReason = orderUpdateSkipReason(p.tags, await deliveryReviewConfig(tx));
      if (!skipReason) throw error;
      // An expired or removed delivery schedule cannot send a notice. Preserve
      // identities and consent, and never cancel a future notice from a newer update.
      await tx.marketingMessage.updateMany({
        where: {
          shop: shop(),
          flowKey: "delivery-upsell",
          status: "PENDING",
          key: { contains: `:${p.id}:` },
          ...(skipReason === "Delivery reminder window passed"
            ? { dueAt: { lte: new Date() } }
            : { OR: [{ triggerAt: null }, { triggerAt: { lte: at } }] }),
        },
        data: { status: "CANCELLED", error: skipReason },
      });
      await record(tx, {
        key,
        type: "ORDER_UPDATE_IDENTITY_CONFLICT_SKIPPED",
        occurredAt: at,
        payload: { orderId: String(p.id), orderLabel: String(p.name || p.id), reason: error.message, skipReason },
      });
      return { skipped: true };
    }
    const { profile, split } = resolved;
    await record(tx, {
      key,
      type: topic,
      profileId: profile.id,
      occurredAt: at,
      payload: split ? { ...p, marketingContactMode: "separate" } : p,
    });
    if (split) {
      if (!split.orderAt) {
        // Do not enroll either profile from a split checkout, including a
        // checkout started before the separate email address was supplied.
        const checkout = String(p.token || p.id);
        if (p.completed_at) {
          for (const id of split.ids) await completeCart(tx, id, checkout, date(p.completed_at));
          return { profileId: profile.id, completed: true };
        }
        const roots = split.ids.map(id => cartCheckoutKey(id, checkout));
        await tx.marketingResource.updateMany({
          where: { shop: shop(), kind: "CART_CANDIDATE", key: { in: roots } },
          data: { enabled: false },
        });
        await tx.marketingMessage.updateMany({
          where: { shop: shop(), profileId: { in: split.ids }, flowKey: "abandoned-cart",
            status: "PENDING", OR: roots.map(root => ({ key: { startsWith: root + ":" } })) },
          data: { status: "CANCELLED", error: "Separate Shopify checkout and customer contacts" },
        });
        return { profileId: profile.id };
      }
      // Order edits can be the first time we see the checkout email.
      if (p.checkout_token)
        for (const id of split.ids) await completeCart(tx, id, p.checkout_token, split.orderAt);
      await notePurchase(tx, split.ids, split.orderAt);
      await tx.marketingMessage.updateMany({
        where: { shop: shop(), status: "PENDING", flowKey: "delivery-upsell", profileId: { in: split.ids },
          OR: split.ids.map(id => ({ key: { startsWith: `delivery-upsell:${id}:${p.id}:` } })),
          AND: [{ OR: [{ triggerAt: null }, { triggerAt: { lte: at } }] }] },
        data: { status: "CANCELLED", error: "Separate Shopify checkout and customer contacts" },
      });
    }
    if (topic.startsWith("customers/") || tagTopic) {
      const incomingTags = webhookTags(p.tags);
      const removedTags =
        tagTopic && topic.endsWith("tags_removed")
          ? new Set(incomingTags)
          : new Set<string>();
      const currentShopifyTags =
        tagTopic && Array.isArray(p.shopify_current_tags)
          ? webhookTags(p.shopify_current_tags)
          : null;
      // Full customer payloads are authoritative. Dedicated tag events are
      // deltas, so merge or remove only the tags named in the event.
      const tags = tagTopic
        ? currentShopifyTags || [
            ...new Set(
              topic.endsWith("tags_removed")
                ? profile.tags.filter((t) => !removedTags.has(t))
                : [...profile.tags, ...incomingTags],
            ),
          ]
        : p.tags == null
          ? profile.tags
          : incomingTags;
      // Full customer payloads are authoritative and use the timestamp guard.
      // Tag webhooks are deltas; a neighboring customers/update event must not
      // erase them because newer Shopify payloads intentionally omit tags.
      const newer = tagTopic
        ? null
        : await tx.marketingEvent.findFirst({
            where: {
              profileId: profile.id,
              type: {
                in: [
                  "customers/create",
                  "customers/update",
                  "customer.tags_added",
                  "customer.tags_removed",
                  "customers/tags_added",
                  "customers/tags_removed",
                ],
              },
              occurredAt: { gt: at },
            },
          });
      if (!newer) {
        await tx.marketingProfile.update({
          where: { id: profile.id },
          data: { tags },
        });
        const b2bAdded =
          tagTopic &&
          topic.endsWith("tags_added") &&
          incomingTags.includes("b2b");
        if (
          !historical &&
          tags.includes("b2b") &&
          (!profile.tags.includes("b2b") || b2bAdded) &&
          !topic.endsWith("tags_removed")
        )
          await enroll(tx, "b2b-welcome", profile.id, key, at);
      }
    }
    for (const [channel, value] of [
      ["EMAIL", c.email_marketing_consent],
      ["SMS_MARKETING", c.sms_marketing_consent],
    ] as const) {
      if (!split && value) {
        if (channel === "EMAIL" && !(await macroConsentObservationCurrent(tx, profile.id, date(value.consent_updated_at || at.toISOString()))))
          continue;
        const newSubscriber = await consent(
          tx,
          profile.id,
          channel,
          value.state === "subscribed"
            ? "SUBSCRIBED"
            : value.state === "unsubscribed"
              ? "UNSUBSCRIBED"
              : "NEVER_SUBSCRIBED",
          "shopify",
          date(value.consent_updated_at || at.toISOString()),
        );
        if (channel === "EMAIL") await applyMacroShopifyConsent(tx, profile.id,
          String(value.state || "UNKNOWN").toUpperCase(), date(value.consent_updated_at || at.toISOString()));
        if (newSubscriber && channel === "EMAIL" && !historical && !p.test && !tagTopic &&
            value.state === "subscribed" && value.consent_updated_at) {
          await enroll(tx, "welcome", profile.id, key, date(value.consent_updated_at));
        }
      }
    }
    // If consent arrived after the tag event, resume only an existing enrollment.
    // Imported B2B profiles without a tag-triggered message are never enrolled here.
    if (
      consentTopic &&
      c.email_marketing_consent?.state === "subscribed" &&
      profile.tags.includes("b2b") &&
      (await tx.marketingMessage.findFirst({
        where: {
          profileId: profile.id,
          flowKey: "b2b-welcome",
          status: "CANCELLED",
          error: "Not eligible for this channel",
        },
      }))
    ) {
      await enroll(tx, "b2b-welcome", profile.id, key, at);
    }
    if (topic === "orders/create" && !p.test) {
      if (!split && p.checkout_token) await completeCart(tx, profile.id, p.checkout_token, date(p.created_at || at.toISOString()));
      const orderKey = `order:${p.id}`;
      if (
        !(await tx.marketingEvent.findUnique({
          where: { shop_key: { shop: shop(), key: orderKey } },
        }))
      ) {
        const orderAt = date(p.created_at || at.toISOString());
        const orderPayload = {
          orderId: String(p.id), revenue: String(p.total_price ?? ""),
          orderLabel: String(p.name || p.id), currency: p.currency || "UNKNOWN",
          model: "email-last-touch-with-welcome-rules", historical,
          payment: null, ...orderPaymentDirtyUpdate({}, at),
          ...compactOrderEvidence(profile.id, p), ...orderStateUpdate({}, p, at),
        };
        await record(tx, {
          key: orderKey,
          type: "ORDER",
          profileId: profile.id,
          // Reports resolve attribution from verified payments and current engagement.
          // Do not perform remote payment lookups inside this ingestion transaction.
          occurredAt: orderAt,
          payload: orderPayload,
        });
        if (!split) await notePurchase(tx, [profile.id], orderAt);
      }
    }
    if (["orders/create", "orders/updated"].includes(topic) && p.id) {
      const order = await tx.marketingEvent.findUnique({
        where: { shop_key: { shop: shop(), key: `order:${p.id}` } },
        select: { id: true, payload: true, profileId: true },
      });
      if (order?.profileId === profile.id) {
        const saved = order.payload as OrderEvidence;
        const evidence = compactOrderEvidence(profile.id, p);
        const missing = {
          ...(saved.checkoutKey === undefined && evidence.checkoutKey !== undefined ? { checkoutKey: evidence.checkoutKey } : {}),
          ...(saved.discountCodes === undefined && evidence.discountCodes !== undefined ? { discountCodes: evidence.discountCodes } : {}),
        };
        const freshState = orderStateUpdate(order.payload, p, at);
        const paymentDirty = orderPaymentDirtyUpdate(order.payload, at);
        if (Object.keys(missing).length || Object.keys(freshState).length || Object.keys(paymentDirty).length) await tx.marketingEvent.update({
          where: { id: order.id }, data: { payload: json({ ...order.payload as object, ...missing, ...freshState, ...paymentDirty }) },
        });
      }
    }
    if (
      ["orders/create", "orders/updated"].includes(topic) &&
      !split &&
      !historical &&
      !p.test &&
      p.id
    )
      await syncTaggedDeliveryUpsell(
        tx,
        profile.id,
        String(p.id),
        at,
        p.tags,
      );
    if (
      ["checkouts/create", "checkouts/update"].includes(topic) &&
      !historical
    ) {
      const checkout = String(p.token || p.id || "");
      if (p.completed_at) {
        if (checkout) await completeCart(tx, profile.id, checkout, date(p.completed_at));
        return { profileId: profile.id, completed: true };
      }
      if (!p.abandoned_checkout_url || !checkout) return { profileId: profile.id };
      const createdAt = new Date(p.created_at || "");
      if (!Number.isFinite(+createdAt) || +createdAt > Date.now())
        return { profileId: profile.id, skipped: "Checkout creation time is unavailable" };
      if (topic === "checkouts/create")
        await record(tx, {
          key: "checkout-start:" + profile.id + ":" + checkout,
          type: "CHECKOUT_STARTED_TRUSTED",
          profileId: profile.id,
          occurredAt: createdAt,
          payload: { checkoutId: checkout },
        });
      await enroll(
        tx,
        "abandoned-cart",
        profile.id,
        String(p.token || p.id),
        createdAt,
        { url: p.abandoned_checkout_url, lines: p.line_items, observedAt: at,
          merchandise: p.line_items === undefined && p.subtotal_price === undefined && p.currency === undefined
            ? undefined : cartMerchandise(p) },
      );
    }
    if (topic === "delivery/scheduled" && !historical && p.expected_delivery_at)
      await syncDeliveryUpsellAt(
        tx,
        profile.id,
        String(p.order_id || p.id),
        at,
        date(p.expected_delivery_at),
      );
    return { profileId: profile.id };
  });
}

export async function deliveryEvent(
  key: string,
  providerId: string,
  type: string,
  at: Date,
  payload: unknown = {},
) {
  const allowed = [
    "DELIVERED",
    "OPENED",
    "CLICKED",
    "BOUNCED",
    "COMPLAINED",
    "UNSUBSCRIBED",
    "FAILED",
    "SMS_RECEIVED",
  ];
  if (!allowed.includes(type)) return;
  return atomic(async (tx) => {
    const m = await tx.marketingMessage.findFirst({
      where: { providerId, shop: shop() },
    });
    if (!m) {
      // Internal test sends are delivered through the provider without a
      // MarketingMessage/profile row. Resolve their provider ID mapping so
      // Resend can receive a successful response instead of retrying forever.
      const test = await tx.marketingEvent.findUnique({
        where: {
          shop_key: { shop: shop(), key: `test-provider:${providerId}` },
        },
      });
      if (!test) throw new Error("Message not recorded yet; retry event.");
      await record(tx, {
        key,
        type,
        occurredAt: at,
        payload: { ...((payload || {}) as object), test: true, providerId },
      });
      return;
    }
    if (at > new Date(Date.now() + 300000))
      throw new Error("Invalid event time.");
    await record(tx, {
      key,
      type,
      profileId: m.profileId,
      messageId: m.id,
      occurredAt: at,
      payload,
    });
    if (type === "OPENED" && m.channel === "EMAIL")
      await tx.marketingProfile.updateMany({
        where: {
          id: m.profileId,
          OR: [{ lastOpenedAt: null }, { lastOpenedAt: { lt: at } }],
        },
        data: { lastOpenedAt: at },
      });
    if (["BOUNCED", "COMPLAINED", "UNSUBSCRIBED"].includes(type))
      await consent(
        tx,
        m.profileId,
        m.channel as "EMAIL" | "SMS_MARKETING" | "SMS_TRANSACTIONAL",
        "UNSUBSCRIBED",
        "provider",
        at,
        type,
      );
  });
}

export type ImportRow = {
  email?: string;
  phone?: string;
  shopifyId?: string;
  name?: string;
  emailStatus?: string;
  smsStatus?: string;
  smsTransactionalStatus?: string;
  emailSuppressed?: boolean;
  smsSuppressed?: boolean;
  consentAt?: string;
  consentSource?: string;
  emailConsentAt?: string;
  smsConsentAt?: string;
  smsTransactionalConsentAt?: string;
  emailConsentSource?: string;
  smsConsentSource?: string;
  lastOpenedAt?: string;
  lastOrderAt?: string;
  lists?: string[];
  removeLists?: string[];
  tags?: string[];
  timezone?: string;
};
export async function importProfiles(
  rows: ImportRow[],
  dryRun: boolean,
  auditName = "Klaviyo migration",
  recordConsentEvents = true,
) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 500)
    throw new Error("Import 1–500 rows per batch.");
  const results: { row: number; status: string; error?: string }[] = [];
  for (let i = 0; i < rows.length; i++) {
    try {
      await atomic(async (tx) => {
        const row = rows[i];
        const p = await identify(tx, row);
        for (const [channel, status, suppressed, timestamp, source] of [
          [
            "EMAIL",
            row.emailStatus,
            row.emailSuppressed,
            row.emailConsentAt || row.consentAt,
            row.emailConsentSource || row.consentSource,
          ],
          [
            "SMS_MARKETING",
            row.smsStatus,
            row.smsSuppressed,
            row.smsConsentAt || row.consentAt,
            row.smsConsentSource || row.consentSource,
          ],
          [
            "SMS_TRANSACTIONAL",
            row.smsTransactionalStatus,
            row.smsSuppressed,
            row.smsTransactionalConsentAt,
            row.smsConsentSource || row.consentSource,
          ],
        ] as const) {
          if (status || suppressed) {
            if (status === "SUBSCRIBED" && (!timestamp || !source))
              throw new Error(
                "Subscribed imports require channel consent timestamp and source.",
              );
            if (timestamp && date(timestamp) > new Date())
              throw new Error("Consent cannot be in the future.");
            if (suppressed != null && typeof suppressed !== "boolean")
              throw new Error("Suppression fields must be true or false.");
            await consent(
              tx,
              p.id,
              channel,
              suppressed ? "UNSUBSCRIBED" : status || "NEVER_SUBSCRIBED",
              source || "klaviyo-import",
              // An undated absence is not an event that happened at import time.
              timestamp ? date(timestamp) : status === "NEVER_SUBSCRIBED" && !suppressed ? new Date(0) : new Date(),
              suppressed ? "Imported suppression" : undefined,
              recordConsentEvents,
            );
          }
        }
        const opened = row.lastOpenedAt ? date(row.lastOpenedAt) : null,
          ordered = row.lastOrderAt ? date(row.lastOrderAt) : null;
        if (
          (opened && opened > new Date()) ||
          (ordered && ordered > new Date())
        )
          throw new Error("Historical engagement cannot be in the future.");
        if (row.timezone)
          new Intl.DateTimeFormat("en", { timeZone: row.timezone }).format();
        await tx.marketingProfile.update({
          where: { id: p.id },
          data: {
            lists: [...new Set([...p.lists, ...(row.lists || [])])].filter(
              (list) => !(row.removeLists || []).includes(list),
            ),
            tags: [
              ...new Set([
                ...p.tags,
                ...(row.tags || []).map((t) => t.toLowerCase()),
              ]),
            ],
            properties: row.timezone
              ? json({ ...(p.properties as object), timezone: row.timezone })
              : undefined,
            lastOpenedAt:
              opened && (!p.lastOpenedAt || opened > p.lastOpenedAt)
                ? opened
                : undefined,
            lastOrderAt:
              ordered && (!p.lastOrderAt || ordered > p.lastOrderAt)
                ? ordered
                : undefined,
          },
        });
        if (dryRun) throw new Error("DRY_RUN_OK");
      });
      results.push({ row: i + 1, status: "IMPORTED" });
    } catch (e) {
      const message = e instanceof Error ? e.message : "Import failed";
      results.push(
        message === "DRY_RUN_OK"
          ? { row: i + 1, status: "VALID" }
          : { row: i + 1, status: "ERROR", error: message },
      );
    }
  }
  if (!dryRun)
    await prisma.marketingResource.create({
      data: {
        shop: shop(),
        kind: "IMPORT",
        key: crypto.randomUUID(),
        name: auditName,
        data: json({ at: new Date().toISOString(), results }),
      },
    });
  return results;
}
