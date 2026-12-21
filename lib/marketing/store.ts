import { defaultStockConfig } from "./stock-config";
import { defaultWelcome, welcomeSteps } from "./welcome-config";
import {
  defaultDeliveryUpsell,
  deliveryUpsellStep,
} from "./delivery-upsell-config";
import { validateFlow } from "./flow-config";
import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import { marketingShop } from "./context";
import { Prisma } from "@/app/generated/prisma/client";
import { joinMasterAudience } from "./master-audience";
import { currentMarketingBrand } from "./context";
import { macroShopifySubscriberWhere } from "./macro-subscriber-eligibility";
import {
  Channel,
  DAY,
  defaultContent,
  email,
  flowDefaults,
  phone,
  Segment,
} from "./rules";

export const shop = marketingShop;
export const json = (value: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value));
export type Tx = Prisma.TransactionClient;
export async function atomic<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  for (let n = 0; ; n++) {
    try {
      return await prisma.$transaction(fn, {
        isolationLevel: "Serializable",
        timeout: 15000,
      });
    } catch (e) {
      if (
        n < 3 &&
        e instanceof Prisma.PrismaClientKnownRequestError &&
        ["P2034", "P2002"].includes(e.code)
      )
        continue;
      throw e;
    }
  }
}
export class IdentityConflictError extends Error {
  declare readonly identityHints: { email?: string; phone?: string; shopifyId?: string };

  constructor(message: string, hints: IdentityConflictError["identityHints"] = {}) {
    super(message);
    // Scope a hold without putting addresses in an error string or serialized error.
    Object.defineProperty(this, "identityHints", { value: hints });
  }
}

export async function identify(
  tx: Tx,
  input: { email?: string; phone?: string; shopifyId?: string; name?: string },
) {
  const identity = {
    email: input.email ? email(input.email) : undefined,
    phone: input.phone ? phone(input.phone) : undefined,
    shopifyId: input.shopifyId
      ? String(input.shopifyId).replace(/^gid:\/\/shopify\/Customer\//, "")
      : undefined,
  };
  const keys = Object.entries(identity)
    .filter(([, v]) => v)
    .map(([k, v]) => ({ [k]: v }));
  if (!keys.length)
    throw new Error("A verified customer identity is required.");
  const profiles = await tx.marketingProfile.findMany({
    where: { shop: shop(), OR: keys },
  });
  let existing: (typeof profiles)[number] | undefined = profiles[0];
  const updateIdentity = { ...identity };
  if (profiles.length > 1) {
    const emailProfile = identity.email
      ? profiles.find((profile) => profile.email === identity.email)
      : undefined;
    const shopifyProfile = identity.shopifyId
      ? profiles.find((profile) => profile.shopifyId === identity.shopifyId)
      : undefined;
    if (emailProfile && shopifyProfile && emailProfile.id !== shopifyProfile.id)
      throw new IdentityConflictError(
        "Identity conflict: email and Shopify customer belong to different profiles. No consent was transferred.",
        identity,
      );
    existing = shopifyProfile || emailProfile;
    if (!existing)
      throw new IdentityConflictError(
        "Identity conflict: reconcile profiles before retrying. No consent was transferred.",
        identity,
      );
    const existingId = existing.id;
    const onlyPhoneAlias = profiles
      .filter((profile) => profile.id !== existingId)
      .every(
        (profile) =>
          !!identity.phone &&
          profile.phone === identity.phone &&
          profile.email !== identity.email &&
          profile.shopifyId !== identity.shopifyId,
      );
    if (!onlyPhoneAlias)
      throw new IdentityConflictError(
        "Identity conflict: reconcile profiles before retrying. No consent was transferred.",
        identity,
      );
    // A phone number can remain attached to an older email profile after a
    // customer changes addresses. Keep that phone and its SMS consent where
    // they are; the verified email/Shopify profile can still receive the event.
    delete updateIdentity.phone;
  }
  if (
    existing &&
    Object.entries(updateIdentity).some(
      ([k, v]) =>
        v &&
        existing[k as keyof typeof identity] &&
        existing[k as keyof typeof identity] !== v,
    )
  )
    throw new IdentityConflictError(
      "Identity change requires review; consent cannot move to another address.",
      identity,
    );
  return existing
    ? tx.marketingProfile.update({
        where: { id: existing.id },
        data: { ...updateIdentity, ...(input.name ? { name: input.name } : {}) },
      })
    : tx.marketingProfile.create({
        data: { shop: shop(), ...identity, name: input.name || "" },
      });
}
export async function record(
  tx: Tx,
  input: {
    key: string;
    type: string;
    profileId?: string;
    anonymousId?: string;
    messageId?: string;
    payload?: unknown;
    occurredAt?: Date;
  },
) {
  return tx.marketingEvent.upsert({
    where: { shop_key: { shop: shop(), key: input.key } },
    create: {
      ...input,
      shop: shop(),
      payload: json(input.payload || {}),
      occurredAt: input.occurredAt || new Date(),
    },
    update: {},
  });
}
export async function consent(
  tx: Tx,
  profileId: string,
  channel: Channel,
  status: string,
  source: string,
  occurredAt: Date,
  reason?: string,
  recordEvent = true,
) {
  if (!["SUBSCRIBED", "UNSUBSCRIBED", "NEVER_SUBSCRIBED"].includes(status))
    throw new Error("Invalid consent status.");
  const current = await tx.marketingConsent.findUnique({
    where: { profileId_channel: { profileId, channel } },
  });
  const suppress = status === "UNSUBSCRIBED" || !!reason;
  // Absence of consent in another system is not a revocation of known consent.
  // Preserve both the decision and its provenance when rejecting a snapshot.
  const absentEvidence = status === "NEVER_SUBSCRIBED" && !suppress && !!current;
  const stickySuppression = !!current?.suppressed && !suppress;
  const olderEvidence = !!current && current.status !== "NEVER_SUBSCRIBED" &&
    current.occurredAt > occurredAt && !suppress;
  const ignored = absentEvidence || stickySuppression || olderEvidence;
  if (recordEvent)
    await record(tx, {
      key: `consent:${profileId}:${channel}:${source}:${occurredAt.toISOString()}:${status}:${reason || ""}`,
      type: "CONSENT",
      profileId,
      occurredAt,
      payload: {
        channel,
        status,
        source,
        reason,
        ignored,
        ...(ignored ? { ignoredReason: absentEvidence ? "Missing consent does not revoke existing consent" : stickySuppression ? "Existing suppression preserved" : "Older consent evidence" } : {}),
      },
    });
  // Suppressions are sticky. Neither imports nor delayed customer updates can undo them.
  if (ignored) return;
  const data = {
    status: current?.suppressed && !suppress ? current.status : status,
    suppressed: suppress || current?.suppressed || false,
    reason: reason || current?.reason,
    source,
    occurredAt:
      current && current.status !== "NEVER_SUBSCRIBED" && current.occurredAt > occurredAt
        ? current.occurredAt
        : occurredAt,
  };
  await tx.marketingConsent.upsert({
    where: { profileId_channel: { profileId, channel } },
    create: { profileId, channel, ...data },
    update: data,
  });
  const newlyJoined = channel === "EMAIL" && status === "SUBSCRIBED" && !data.suppressed
    ? await joinMasterAudience(tx, shop(), profileId, source, occurredAt)
    : false;
  if (suppress)
    await tx.marketingMessage.updateMany({
      where: { profileId, channel, status: "PENDING" },
      data: { status: "CANCELLED", error: "Channel suppressed" },
    });
  return !!newlyJoined && current?.status !== "SUBSCRIBED";
}
export function audienceWhere(
  audience: Segment,
  channel = "EMAIL",
  now = new Date(),
): Prisma.MarketingProfileWhereInput {
  return {
    AND: [
      {
        shop: shop(),
        ...(channel === "EMAIL"
          ? { email: { not: null } }
          : { phone: { not: null } }),
        ...(channel === "EMAIL" && audience.klaviyoSegment
          ? { consents: { none: { channel, OR: [{ suppressed: true }, { status: { notIn: ["SUBSCRIBED", "NEVER_SUBSCRIBED"] } }] } } }
          : { consents: { some: { channel, status: "SUBSCRIBED", suppressed: false } } }),
      },
      ...(channel === "EMAIL" && currentMarketingBrand() === "macroalgae-farms" ? [macroShopifySubscriberWhere(now)] : []),
      segmentWhere(audience, now),
    ],
  };
}
export function segmentWhere(
  audience: Segment,
  now = new Date(),
): Prisma.MarketingProfileWhereInput {
  const engagement: Prisma.MarketingProfileWhereInput[] = [];
  if (audience.masterMarketing?.engagementDays && audience.klaviyoSegment) {
    const cutoff = new Date(+now - audience.masterMarketing.engagementDays * DAY);
    engagement.push({ lastOpenedAt: { gte: cutoff, lte: now } });
    engagement.push({ AND: [
      { properties: { path: ["masterMarketing", "startedAt"], equals: audience.masterMarketing.startedAt } },
      { properties: { path: ["masterMarketing", "joinedAt"], gte: cutoff.toISOString(), lte: now.toISOString() } },
    ] });
    const baseline = new Date(audience.klaviyoSegment.syncedAt);
    if (baseline >= cutoff && baseline <= now) engagement.push({ AND: [
      { properties: { path: ["klaviyoMailable", "id"], equals: audience.klaviyoSegment.id } },
      { properties: { path: ["klaviyoMailable", "batch"], equals: audience.klaviyoSegment.batch } },
      { properties: { path: ["klaviyoMailable", "canReceiveMarketing"], equals: true } },
    ] });
  }
  return {
    ...(audience.klaviyoSegment ? { AND: [audience.masterMarketing ? { OR: [
      { AND: [
        { properties: { path: ["klaviyoMailable", "id"], equals: audience.klaviyoSegment.id } },
        { properties: { path: ["klaviyoMailable", "batch"], equals: audience.klaviyoSegment.batch } },
        { properties: { path: ["klaviyoMailable", "canReceiveMarketing"], equals: true } },
      ] },
      { properties: { path: ["masterMarketing", "startedAt"], equals: audience.masterMarketing.startedAt } },
    ] } : { AND: [
      { properties: { path: ["klaviyoMailable", "id"], equals: audience.klaviyoSegment.id } },
      { properties: { path: ["klaviyoMailable", "batch"], equals: audience.klaviyoSegment.batch } },
      { properties: { path: ["klaviyoMailable", "canReceiveMarketing"], equals: true } },
    ] }, ...(engagement.length ? [{ OR: engagement }] : [])] } : {}),
    ...(audience.openedDays
      ? {
          lastOpenedAt: {
            gte: new Date(+now - audience.openedDays * DAY),
            lte: now,
          },
        }
      : {}),
    ...(audience.tag ? { tags: { has: audience.tag } } : {}),
    ...(audience.list ? { lists: { has: audience.list } } : {}),
    ...(audience.purchasedDays
      ? {
          lastOrderAt: {
            gte: new Date(+now - audience.purchasedDays * DAY),
            lte: now,
          },
        }
      : {}),
    ...(audience.excludePurchasedDays
      ? {
          OR: [
            { lastOrderAt: null },
            {
              lastOrderAt: {
                lt: new Date(+now - audience.excludePurchasedDays * DAY),
              },
            },
          ],
        }
      : {}),
  };
}
const b2bContent = {
  heading: "Welcome to Corals Anonymous Wholesale!",
  body: [
    'Hi {{ first_name|default:"Friend!" }}!',
    "",
    "We are thrilled to welcome you to the Corals Anonymous Wholesale family!",
    "",
    "Here is what you can look forward to as a Corals Anonymous Wholesale customer:",
    "",
    "- ROTATING SUPER SALES EVERY WEEK with new items added daily. Ensure to keep an eye out for our newest arrivals!",
    "- WYSIWYG WEEKENDS, where selected WYSIWYG items are 50-80% OFF, every Friday at 7 AM PST.",
    "- 10% OFF COUPON CODE for your first order by signing up for our newsletter located at our homepage left bottom corner.",
    "",
    "Get started by logging into your wholesale account. Click the button below to visit our homepage and sign in. Please reach out if you have any questions!",
    "",
    "Best regards,",
    "Corals Anonymous Team",
  ].join(String.fromCharCode(10)),
  button: "Sign In & Buy Now!",
  url: "https://coralsanonymous.com",
  preview: "Welcome to Corals Anonymous Wholesale!",
  template: "b2b-wholesale",
};
export async function seed() {
  if ((await import("./context")).currentMarketingBrand() === "macroalgae-farms") {
    await (await import("./macro-seed")).seedMacroMarketing();
    return;
  }
  for (const f of flowDefaults)
    await prisma.marketingResource.upsert({
      where: { shop_kind_key: { shop: shop(), kind: "FLOW", key: f.key } },
      create: {
        shop: shop(),
        kind: "FLOW",
        key: f.key,
        name: f.name,
        data: json({
          ...(f.key === "low-stock" ? { stock: defaultStockConfig } : {}),
          ...(f.key === "welcome" ? { welcome: defaultWelcome } : {}),
          ...(f.key === "delivery-upsell"
            ? { delivery: defaultDeliveryUpsell }
            : {}),
          trigger: f.trigger,
          description: f.description,
          reviewed: false,
          steps:
            f.key === "welcome" ? welcomeSteps : f.key === "delivery-upsell"
              ? [deliveryUpsellStep] : f.key === "low-stock"
              ? validateFlow("low-stock", { stock: defaultStockConfig }).steps
              : f.delays.map((delay, index) => ({
                  minutes: delay,
                  subject:
                    index === 0 && f.key === "abandoned-cart"
                      ? "Soft cart reminder"
                      : f.name,
                  channel:
                    "EMAIL",
                  content:
                    f.key === "b2b-welcome" ? b2bContent : defaultContent,
                })),
          ...(f.key === "abandoned-cart"
            ? {
                smsContent: {
                  ...defaultContent,
                  heading: "Still thinking it over?",
                  body: "Your cart is waiting for you at Corals Anonymous.",
                  button: "Complete your order",
                },
                orderBranch: {
                  yes: {
                    subject: "Another Soft Push",
                    content: {
                      ...defaultContent,
                      heading: "Your corals are still waiting",
                      body: "Your order is not complete yet, but your cart is still saved.",
                      button: "Return to your cart",
                    },
                  },
                  no: {
                    subject: "Discount Offer",
                    content: {
                      ...defaultContent,
                      heading: "A little something for your cart",
                      body: "Complete your order and enjoy 10% off your corals.",
                      button: "Claim your offer",
                    },
                  },
                },
              }
            : {}),
        }),
      },
      update: {},
    });
  for (const [key, name, data] of [
    [
      "mailable",
      "2025 Mailable Subscribers",
      { openedDays: 365 },
    ],
    ["b2b", "B2B Customers", { tag: "b2b" }],
  ] as const)
    await prisma.marketingResource.upsert({
      where: { shop_kind_key: { shop: shop(), kind: "SEGMENT", key } },
      create: { shop: shop(), kind: "SEGMENT", key, name, data: json(data) },
      update: key === "mailable" ? { name } : {},
    });
  await prisma.marketingResource.upsert({
    where: {
      shop_kind_key: { shop: shop(), kind: "TEMPLATE", key: "corals-standard" },
    },
    create: {
      shop: shop(),
      kind: "TEMPLATE",
      key: "corals-standard",
      name: "Corals Anonymous standard",
      data: json(defaultContent),
    },
    update: {},
  });
}
export function equal(a: string, b: string) {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
export function signature(
  body: string,
  supplied: string | null,
  secret: string | undefined,
) {
  return (
    !!secret &&
    !!supplied &&
    equal(
      crypto.createHmac("sha256", secret).update(body).digest("base64"),
      supplied,
    )
  );
}
