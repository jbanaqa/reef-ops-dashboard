import { cartEmailNextAllowed } from "./cart-schedule";
import { emailReservationScope, emailSpacingHistory, isIndependentCartEmail } from "./email-spacing";
import { cartStepIndex, isCartCondition } from "./cart-sequence";
import { ensureCartDiscount, CartDiscountStopped } from "./cart-discount";
import { cartBuyerHistory, cartBuyerProofValid, isCartFollowup, CART_RETURNING_CUSTOMER, CART_BUYER_WAIT, type CartBuyerCheck } from "./cart-buyer";
import { authorizeDelivery } from "./send-guard";
import { cartTestBlock, cartFinalOfferBlock, CART_FINAL_OFFER_DISABLED, type CartConfig } from "./cart-config";
import { customerMarketingFlows, masterAudienceAllows } from "./master-audience";
import {
  CartRun,
  advanceCart,
  loadCart,
  cartLastOrder,
  cartDependency,
  cartProducts,
  cartCoupon,
  cartPurchasable,
  currentCart,
  cancelCart,
  cartRunKey,
  cartSequenceStop,
  reconcileUnverifiedCartMessages,
} from "./cart";
import { syncCartAbandonments, checkCartAbandonment } from "./cart-abandonment";
import { prisma } from "@/lib/prisma";
import { saveCampaignContent, resolveCampaignContent, isCampaignContentReference } from "./content-storage";
import { resolveCartContent, saveCartContent } from "./cart-storage";
import { atomic, json, record, shop } from "./store";
import {
  Content,
  content,
  DAY,
  eligible,
} from "./rules";
import { scopedMarketingSettings as marketingSettings } from "./settings";
import { currentMarketingBrand, marketingEnv, runWithMarketingBrand } from "./context";
import { marketingBrands, type MarketingBrand } from "./brands";
import { syncShopifySubscribers } from "./shopify-subscribers";
import { reconcileMacroOrders } from "./macro-orders";
import { refreshOrderPayments } from "./order-payments";
import { DeliveryError, DeliveryStopped, checkEmailBeforeSending, resendProvider, setup, smsProvider } from "./delivery";
import { lowStock, stockStateKey } from "./stock";
import {
  validateStock,
  stockQuietHours,
  type StockConfig,
} from "./stock-config";
import { validateFlow } from "./flow-config";
import type { WelcomeConfig } from "./welcome-config";
import type { DeliveryUpsellConfig } from "./delivery-upsell-config";
import { resolveCampaignProductFeeds } from "./campaign-product-feed";
import { inboxUnresolved, processMarketingInbox } from "./inbox";
import { shopifyHold } from "./inbox-safety";
import { emailBacklogCutoff } from "./backlog-hold";
import { canConfirmEmailResubscription } from "./confirmation";
import { syncShopifyEmailUnsubscribes, unsubscribeUrl } from "./unsubscribe";
import {
  resolveCampaignAudience,
  resolvedAudienceMatches,
  resolvedAudienceWhere,
  campaignConsentEligible,
} from "./campaign-audience";
import {
  loadWelcome,
  welcomeHasOrderedSince,
  welcomeAudienceBlock,
  welcomeDependency,
  prepareWelcome,
  advanceWelcome,
  type WelcomeRun,
} from "./welcome";

export async function runMarketing(onlyMessageId?: string) {
  const campaignsOnly = currentMarketingBrand() === "macroalgae-farms";
  const inbox = onlyMessageId ? null : await processMarketingInbox();
  if (!onlyMessageId) await refreshOrderPayments().catch(error => {
    console.error("Order payment refresh failed:", error);
  });
  if (!onlyMessageId && !campaignsOnly) await reconcileUnverifiedCartMessages();
  if (!onlyMessageId && campaignsOnly) await syncShopifySubscribers();
  if (!onlyMessageId) await syncShopifyEmailUnsubscribes().catch((error) => {
    console.error("Shopify unsubscribe synchronization failed:", error);
  });
  const settingsRow = await prisma.marketingResource.findUnique({
    where: { shop_kind_key: { shop: shop(), kind: "SETTINGS", key: "global" } },
  });
  const settings = marketingSettings(settingsRow?.data),
    config = setup(settings.operations, settings.postalAddress, settings.sender);
  const inboxCount = await inboxUnresolved();
  const unresolved = inboxCount && (await shopifyHold(prisma)) === "global" ? inboxCount : 0;
  const heartbeat = async (data: object) => {
    if (onlyMessageId) return;
    return prisma.marketingResource.upsert({
      where: { shop_kind_key: { shop: shop(), kind: "SYSTEM", key: "worker" } },
      create: {
        shop: shop(),
        kind: "SYSTEM",
        key: "worker",
        name: "Last worker run",
        data: json({ at: new Date().toISOString(), inbox, ...data }),
      },
      update: { data: json({ at: new Date().toISOString(), inbox, ...data }) },
    });
  };
  const now = new Date();
  await prisma.marketingMessage.updateMany({
    where: {
      shop: shop(),
      status: "SENDING",
      ...(campaignsOnly ? { campaignId: { not: null } } : {}),
      ...(onlyMessageId ? { id: onlyMessageId } : {}),
      attemptedAt: { lt: new Date(+now - 300000) },
    },
    data: {
      status: "UNKNOWN",
      error: "Worker stopped during delivery. Reconcile with provider.",
    },
  });
  let stockCheck: Awaited<ReturnType<typeof lowStock>> | null = null;
  try {
    if (!onlyMessageId && !campaignsOnly) stockCheck = await lowStock();
  } catch (error) {
    await prisma.marketingResource.upsert({
      where: {
        shop_kind_key: { shop: shop(), kind: "SYSTEM", key: "stock-check" },
      },
      create: {
        shop: shop(),
        kind: "SYSTEM",
        key: "stock-check",
        name: "Last stock check",
        data: {
          at: new Date().toISOString(),
          error: error instanceof Error ? error.message : "Stock check failed",
        },
      },
      update: {
        data: {
          at: new Date().toISOString(),
          error: error instanceof Error ? error.message : "Stock check failed",
        },
      },
    });
  }
  if (
    !config.sendingEnabled ||
    !config.migrationConfirmed ||
    !config.emailReady ||
    unresolved
  ) {
    const skipped = unresolved
      ? "Resolve or drain Shopify inbox before sending: " +
        unresolved +
        " event(s)."
      : "Complete setup and migration, then enable sending.";
    await heartbeat({ skipped, sent: 0 });
    return { skipped };
  }
  const cutoff = await emailBacklogCutoff(prisma);
  const abandonments = onlyMessageId || campaignsOnly ? null : await syncCartAbandonments();
  now.setTime(Date.now());
  const deadline = Date.now() + 180000;
  const campaigns = onlyMessageId
    ? []
    : await prisma.marketingCampaign.findMany({
        where: { shop: shop(), status: "SCHEDULED", scheduledAt: { lte: now }, ...(campaignsOnly ? { channel: "EMAIL" } : {}) },
        take: 5,
        orderBy: { scheduledAt: "asc" },
      });
  for (const campaign of campaigns) {
    let preparedContent: Content;
    try {
      const savedSnapshot = await prisma.marketingResource.findUnique({
        where: {
          shop_kind_key: {
            shop: shop(),
            kind: "CAMPAIGN_FEED",
            key: campaign.id,
          },
        },
      });
      const savedContent = (savedSnapshot?.data as { content?: unknown } | null)?.content;
      preparedContent = savedContent
        ? content(savedContent)
        : await resolveCampaignProductFeeds(
            content(campaign.content),
            `campaign:${campaign.id}`,
          );
      if (!savedContent)
        await prisma.marketingResource.upsert({
          where: {
            shop_kind_key: {
              shop: shop(),
              kind: "CAMPAIGN_FEED",
              key: campaign.id,
            },
          },
          create: {
            shop: shop(),
            kind: "CAMPAIGN_FEED",
            key: campaign.id,
            name: `Campaign product snapshot: ${campaign.name}`,
            data: json({
              at: new Date().toISOString(),
              content: preparedContent,
            }),
          },
          update: {
            name: `Campaign product snapshot: ${campaign.name}`,
            data: json({
              at: new Date().toISOString(),
              content: preparedContent,
            }),
          },
        });
    } catch (error) {
      await prisma.marketingResource.upsert({
        where: {
          shop_kind_key: {
            shop: shop(),
            kind: "CAMPAIGN_FEED",
            key: campaign.id,
          },
        },
        create: {
          shop: shop(),
          kind: "CAMPAIGN_FEED",
          key: campaign.id,
          name: `Campaign product feed: ${campaign.name}`,
          data: json({
            at: new Date().toISOString(),
            error: error instanceof Error ? error.message : "Product feed failed",
          }),
        },
        update: {
          data: json({
            at: new Date().toISOString(),
            error: error instanceof Error ? error.message : "Product feed failed",
          }),
        },
      });
      continue;
    }
    const storedCampaignContent = await saveCampaignContent(prisma, shop(), preparedContent);
    // Resolve the audience and select the next page outside an interactive
    // transaction. On larger stores the anti-join against existing campaign
    // messages can take tens of seconds, which would otherwise expire the
    // transaction before its writes can commit.
    const expansionSource = await prisma.marketingCampaign.findUnique({
      where: { id: campaign.id },
    });
    if (expansionSource?.status !== "SCHEDULED") continue;

    if (expansionSource.testOfCampaignId) {
      await atomic(async (tx) => {
        const current = await tx.marketingCampaign.findUnique({
          where: { id: campaign.id },
        });
        if (
          current?.status !== "SCHEDULED" ||
          current.updatedAt.getTime() !== expansionSource.updatedAt.getTime()
        )
          return;
        await tx.marketingCampaign.update({
          where: { id: current.id },
          data: { content: json(preparedContent) },
        });
        const count = await tx.marketingMessage.count({
          where: { campaignId: current.id },
        });
        if (count !== 1) {
          await tx.marketingMessage.updateMany({
            where: { campaignId: current.id, status: "PENDING" },
            data: { status: "CANCELLED", error: "Campaign test must have exactly one recipient" },
          });
          await tx.marketingCampaign.update({
            where: { id: current.id },
            data: { status: "CANCELLED" },
          });
          return;
        }
        await tx.marketingMessage.updateMany({
          where: { campaignId: current.id, status: "PENDING" },
          data: { content: storedCampaignContent },
        });
        await tx.marketingCampaign.update({
          where: { id: current.id },
          data: { status: "SENDING" },
        });
      });
      continue;
    }

    if (expansionSource.expandedAt) {
      const claimed = await atomic(async (tx) => {
        const current = await tx.marketingCampaign.findUnique({
          where: { id: campaign.id },
        });
        if (
          current?.status !== "SCHEDULED" ||
          !current.expandedAt ||
          current.updatedAt.getTime() !== expansionSource.updatedAt.getTime()
        )
          return null;
        return tx.marketingCampaign.update({
          where: { id: current.id },
          data: { content: json(preparedContent) },
        });
      });
      if (!claimed) continue;
      await prisma.marketingMessage.updateMany({
        where: { campaignId: claimed.id, status: "PENDING" },
        data: { content: storedCampaignContent },
      });
      await prisma.marketingCampaign.updateMany({
        where: {
          id: claimed.id,
          status: "SCHEDULED",
          updatedAt: claimed.updatedAt,
        },
        data: { status: "SENDING" },
      });
      continue;
    }

    const resolved = await resolveCampaignAudience(
      prisma,
      expansionSource.audience,
    );
    const profiles = await prisma.marketingProfile.findMany({
      where: {
        AND: [
          resolvedAudienceWhere(resolved, expansionSource.channel),
          { messages: { none: { campaignId: campaign.id } } },
        ],
      },
      orderBy: { id: "asc" },
      take: 500,
    });

    // Claim this page with one short transaction. The idempotent bulk insert is
    // intentionally outside the transaction because duplicating a full email
    // payload across hundreds of recipients can take longer than its timeout.
    const claimed = await atomic(async (tx) => {
      const current = await tx.marketingCampaign.findUnique({
        where: { id: campaign.id },
      });
      if (
        current?.status !== "SCHEDULED" ||
        current.expandedAt ||
        current.testOfCampaignId ||
        current.updatedAt.getTime() !== expansionSource.updatedAt.getTime()
      )
        return null;
      return tx.marketingCampaign.update({
        where: { id: current.id },
        data: { content: json(preparedContent) },
      });
    });
    if (!claimed) continue;

    const profileIds = profiles.map((profile) => profile.id);
    for (let index = 0; index < profiles.length; index += 50) {
      const page = profiles.slice(index, index + 50);
      await prisma.marketingMessage.createMany({
        data: page.map((p) => ({
          shop: shop(),
          key: "campaign:" + campaign.id + ":" + p.id,
          campaignId: campaign.id,
          profileId: p.id,
          channel: claimed.channel,
          subject: claimed.subject,
          content: storedCampaignContent,
          dueAt: now,
        })),
        skipDuplicates: true,
      });
    }

    const stillClaimed = await prisma.marketingCampaign.findFirst({
      where: {
        id: claimed.id,
        status: "SCHEDULED",
        updatedAt: claimed.updatedAt,
      },
      select: { id: true },
    });
    if (!stillClaimed) {
      if (profileIds.length)
        await prisma.marketingMessage.updateMany({
          where: {
            campaignId: claimed.id,
            profileId: { in: profileIds },
            status: "PENDING",
          },
          data: {
            status: "CANCELLED",
            error: "Campaign changed during audience expansion",
          },
        });
      continue;
    }
    if (profiles.length < 500)
      await prisma.marketingCampaign.updateMany({
        where: {
          id: claimed.id,
          status: "SCHEDULED",
          updatedAt: claimed.updatedAt,
        },
        data: { status: "SENDING", expandedAt: now },
      });
  }
  // Quarantine late backfills before they can consume the send batch.
  if (cutoff) await prisma.marketingMessage.updateMany({
    where: { shop: shop(), channel: "EMAIL", status: "PENDING", dueAt: { lte: cutoff } },
    data: { status: "HELD" },
  });
  // Reserve capacity for both automation and campaign email; SMS never crowds
  // either out. Deferred records receive a future dueAt before the next run.
  const emailFlow = campaignsOnly && !onlyMessageId ? [] : await prisma.marketingMessage.findMany({
    where: {
      ...(onlyMessageId ? { id: onlyMessageId } : {}),
      shop: shop(),
      status: "PENDING",
      channel: "EMAIL",
      ...(campaignsOnly ? { campaignId: { not: null }, flowKey: null, flowCondition: null } : { campaignId: null }),
      dueAt: { lte: now },
    },
    orderBy: [{ dueAt: "asc" }, { id: "asc" }],
    take: 100,
  });
  const emailCampaign = onlyMessageId
    ? []
    : await prisma.marketingMessage.findMany({
        where: {
          shop: shop(),
          status: "PENDING",
          channel: "EMAIL",
          campaignId: { not: null },
          ...(campaignsOnly ? { flowKey: null, flowCondition: null } : {}),
          dueAt: { lte: now },
        },
        orderBy: [{ dueAt: "asc" }, { id: "asc" }],
        take: 100,
      });
  const sms = onlyMessageId || campaignsOnly
    ? []
    : await prisma.marketingMessage.findMany({
        where: {
          shop: shop(),
          status: "PENDING",
          channel: { not: "EMAIL" },
          dueAt: { lte: now },
        },
        orderBy: [{ dueAt: "asc" }, { id: "asc" }],
        take: 50,
      });
  const pending = [...emailFlow, ...emailCampaign, ...sms];
  let sent = 0,
    inspected = 0,
    lastEmailAttempt = 0;
  for (const candidate of pending) {
    if (Date.now() > deadline) break;
    // Pace email within this process; provider 429 responses still back off.
    if (candidate.channel === "EMAIL" && Date.now() - lastEmailAttempt < 550)
      await new Promise((resolve) =>
        setTimeout(resolve, 550 - (Date.now() - lastEmailAttempt)),
      );
    inspected++;
    // Skip remote preparation (including coupon generation) for affected shoppers.
    if (inboxCount) {
      const hold = await shopifyHold(prisma, { id: candidate.profileId });
      if (hold === "global") break;
      if (hold) {
        await prisma.marketingMessage.updateMany({
          where: { id: candidate.id, status: "PENDING", dueAt: { lte: now } },
          data: { dueAt: new Date(Date.now() + 900000), error: "Waiting for this customer's Shopify profile review" },
        });
        continue;
      }
    }
    let cartRun: CartRun | null = null;
    let cartBuyerCheck: CartBuyerCheck | null = null;
    let welcomeRun: WelcomeRun | null = null;
    let welcomePurchased = false;
    if (candidate.flowCondition?.startsWith("welcome-v1:")) {
      try {
        welcomeRun = await loadWelcome(candidate.profileId);
        if (candidate.flowStep === 1 || candidate.flowStep === 2) {
          const p = await prisma.marketingProfile.findUniqueOrThrow({
            where: { id: candidate.profileId },
          });
          if (!p.email) throw new Error("Subscriber email missing");
          const enteredAt = new Date(welcomeRun.enteredAt);
          welcomePurchased =
            (!!p.lastOrderAt && p.lastOrderAt >= enteredAt) ||
            (await welcomeHasOrderedSince(p.email, enteredAt));
        }
      } catch (error) {
        await prisma.marketingMessage.updateMany({
          where: { id: candidate.id, status: "PENDING" },
          data: {
            dueAt: new Date(Date.now() + 900000),
            error:
              "Waiting for welcome checks: " +
              (error instanceof Error ? error.message : "lookup failed"),
          },
        });
        continue;
      }
    }
    let shopifyOrder: Date | null = null;
    if (isCartCondition(candidate.flowCondition)) {
      try {
        cartRun = await loadCart(candidate.key);
        const inactive = cartFinalOfferBlock(cartRun.config.cart, candidate.flowCondition);
        if (inactive) {
          await prisma.marketingMessage.updateMany({ where: { id: candidate.id, status: "PENDING" },
            data: { status: "CANCELLED", error: inactive } });
          continue;
        }
        const p = await prisma.marketingProfile.findUniqueOrThrow({
          where: { id: candidate.profileId },
        });
        if (!p.email || !candidate.triggerAt)
          throw new Error("Checkout identity is incomplete");
        shopifyOrder = await cartLastOrder(p.email, candidate.triggerAt);
        if (isCartFollowup(candidate)) cartBuyerCheck = await cartBuyerHistory(candidate.profileId);
      } catch (error) {
        await prisma.marketingMessage.updateMany({
          where: { id: candidate.id, status: "PENDING" },
          data: {
            dueAt: new Date(Date.now() + 900000),
            error:
              "Waiting for checkout checks: " +
              (error instanceof Error ? error.message : "lookup failed"),
          },
        });
        continue;
      }
    }
    const claimed = await atomic(async (tx) => {
      const settingsRow = await tx.marketingResource.findUnique({
        where: {
          shop_kind_key: { shop: shop(), kind: "SETTINGS", key: "global" },
        },
      });
      const settings = marketingSettings(settingsRow?.data),
        config = setup(settings.operations, settings.postalAddress, settings.sender);
      if (
        !config.sendingEnabled ||
        !config.migrationConfirmed ||
        !config.emailReady
      )
        return { stop: true } as const;
      const m = await tx.marketingMessage.findUnique({
        where: { id: candidate.id },
        include: { profile: { include: { consents: true } }, campaign: true },
      });
      if (!m || m.status !== "PENDING" || m.dueAt > new Date()) return null;
      if (cutoff && m.channel === "EMAIL" && m.dueAt <= cutoff) {
        await tx.marketingMessage.update({ where: { id: m.id }, data: { status: "HELD" } });
        return null;
      }
      const hold = await shopifyHold(tx, m.profile);
      if (hold === "global") return { stop: true } as const;
      if (hold) {
        await tx.marketingMessage.update({
          where: { id: m.id },
          data: { dueAt: new Date(Date.now() + 900000), error: "Waiting for this customer's Shopify profile review" },
        });
        return null;
      }
      let stockSettings: StockConfig | null = null;
      let liveWelcomeConfig: WelcomeConfig | undefined;
      let liveDeliveryConfig: DeliveryUpsellConfig | undefined;
      const isStock = m.flowKey === "low-stock";
      const verification = m.flowKey === "email-confirmation",
        consent = m.profile.consents.find((c) => c.channel === m.channel);
      const campaignAudience = m.campaign
        ? await resolveCampaignAudience(tx, m.campaign.audience) : null;
      let reason =
        !verification && !isStock && !(campaignAudience
          ? campaignConsentEligible(m.profile, campaignAudience, m.channel)
          : eligible(consent))
          ? "Not eligible for this channel"
          : null;
      let deferred: string | null = null;
      if (m.flowKey && customerMarketingFlows.has(m.flowKey) && !(await masterAudienceAllows(tx, shop(), m.profileId)))
        reason = "Not in 2025 Mailable Subscribers";
      let deferredUntil: Date | null = null;
      if (m.channel === "EMAIL" ? !m.profile.email : !m.profile.phone)
        reason = "Recipient address missing";
      if (verification) {
        const session = await tx.marketingResource.findUnique({
          where: {
            shop_kind_key: {
              shop: shop(),
              kind: "SIGNUP",
              key: m.key.replace(/^confirmation:/, ""),
            },
          },
        });
        const d = session?.data as
          | {
              version?: number;
              expiresAt?: string;
              confirmed?: boolean;
              purpose?: string;
            }
          | undefined;
        const resubscription =
          d?.purpose === "resubscribe" &&
          canConfirmEmailResubscription(consent);
        if (
          (consent?.suppressed && !resubscription) ||
          !d ||
          d.version !== 2 ||
          d.confirmed ||
          !d.expiresAt ||
          new Date(d.expiresAt) <= new Date()
        )
          reason = "Confirmation expired, consumed, or suppressed";
      }
      if (m.campaign) {
        if (!["SENDING", "SCHEDULED"].includes(m.campaign.status))
          reason = "Campaign cancelled";
        else if (m.campaign.recipientMode === "SEND_TIME") {
          if (!resolvedAudienceMatches(m.profile, campaignAudience!))
            reason = "No longer in the campaign audience";
        }
      }
      if (m.flowKey && !verification) {
        const f = await tx.marketingResource.findUnique({
          where: {
            shop_kind_key: { shop: shop(), kind: "FLOW", key: m.flowKey },
          },
        });
        if (!f?.enabled || !(f.data as { reviewed?: boolean }).reviewed)
          deferred = "Flow paused";
        if (
          ["b2b-welcome", "abandoned-cart", "welcome", "delivery-upsell"].includes(m.flowKey) &&
          !config.ingestEnabled
        )
          deferred = "Shopify ingestion paused";
        if (isStock) {
          try {
            stockSettings = validateStock(
              (f?.data as { stock?: unknown })?.stock,
              true,
            );
            const s = stockSettings;
            const enabledChannel =
              m.channel === "EMAIL"
                ? s.emailEnabled
                : m.channel === "SMS_TRANSACTIONAL" && s.smsEnabled;
            if (
              !enabledChannel ||
              m.profile.email !== s.recipientEmail ||
              (m.channel !== "EMAIL" && m.profile.phone !== s.recipientPhone)
            )
              reason = "Staff recipient or alert channel changed";
            if (consent?.suppressed || consent?.status === "UNSUBSCRIBED")
              reason = "Staff alert channel suppressed";
            const match = m.flowCondition?.match(
              /^stock:(v2:[a-f0-9]+:[0-9]+):([0-9]+)$/,
            );
            if (!match) reason = "Legacy stock alert needs review";
            else {
              const state = await tx.marketingResource.findUnique({
                where: {
                  shop_kind_key: { shop: shop(), kind: "STOCK", key: match[1] },
                },
              });
              const d = state?.data as
                | {
                    low?: boolean;
                    cycle?: number;
                    variantId?: string;
                    observedAt?: string;
                  }
                | undefined;
              if (
                !d?.low ||
                d.cycle !== Number(match[2]) ||
                !d.variantId ||
                stockStateKey(s, d.variantId) !== match[1]
              )
                reason = "Stock recovered or monitoring rules changed";
              if (!stockCheck || !("observedAt" in stockCheck))
                deferred = "Waiting for a successful stock check";
              else if (
                !d?.observedAt ||
                new Date(d.observedAt) < new Date(stockCheck.observedAt)
              )
                reason = "Variant no longer monitored";
            }
            if (!config.ingestEnabled) deferred = "Shopify ingestion paused";
          } catch {
            deferred = "Review stock alert settings";
          }
        }
        if (m.flowKey === "b2b-welcome") {
          if (!m.profile.tags.includes("b2b")) reason = "B2B tag removed";
          const testEmail = (f?.data as { testEmail?: string } | undefined)?.testEmail;
          if (testEmail && testEmail !== m.profile.email)
            reason = "B2B test recipient changed";
        }
        if (m.flowKey === "delivery-upsell") {
          const live = f ? validateFlow("delivery-upsell", f.data) : null;
          liveDeliveryConfig = live?.delivery;
          if (!liveDeliveryConfig)
            deferred = "Review delivery upsell settings";
          else if (
            liveDeliveryConfig.testEmail &&
            liveDeliveryConfig.testEmail !== m.profile.email
          )
            reason = "Delivery upsell test audience changed";
        }
        if (
          m.flowKey === "welcome" &&
          (f?.data as { welcome?: unknown })?.welcome &&
          !welcomeRun
        )
          reason =
            "Legacy welcome replaced; existing subscribers are not re-enrolled";
        if (welcomeRun && f) {
          const live = validateFlow("welcome", f.data);
          liveWelcomeConfig = live.welcome;
          reason ||= welcomeAudienceBlock(live, welcomeRun, m.profile.email);
          const index = m.flowStep!;
          if (
            (index === 1 || index === 2) &&
            (welcomePurchased ||
              (!!m.profile.lastOrderAt &&
                m.profile.lastOrderAt >= new Date(welcomeRun.enteredAt)))
          )
            reason =
              "Customer ordered after joining this flow; discount reminder skipped";
          const dependency = await welcomeDependency(tx, m.profileId, index);
          if (dependency === "wait")
            deferred = "Waiting for welcome email delivery";
          else reason ||= dependency;
          if (index < 3) {
            const coupon = await tx.marketingResource.findUnique({
              where: {
                shop_kind_key: {
                  shop: shop(),
                  kind: "WELCOME_COUPON",
                  key: m.profileId,
                },
              },
            });
            const expires = (coupon?.data as { endsAt?: string } | undefined)
              ?.endsAt;
            if (expires && new Date(expires) <= new Date())
              reason = "Welcome discount expired; offer email skipped";
          }
        }
        if (m.flowKey === "abandoned-cart") {
          const inactive = cartFinalOfferBlock((f?.data as { cart?: CartConfig })?.cart, m.flowCondition);
          if (inactive) {
            await tx.marketingMessage.update({ where: { id: m.id }, data: { status: "CANCELLED", error: inactive } });
            return null;
          }
          const testBlock = cartTestBlock(
            (f?.data as { cart?: CartConfig })?.cart,
            cartRun,
            m.profile.email,
            m.channel,
          );
          if (testBlock) {
            await tx.marketingMessage.update({
              where: { id: m.id },
              data: { status: "CANCELLED", error: testBlock },
            });
            return null;
          }
          if (!cartRun)
            reason =
              "Checkout needs a verified Shopify abandonment";
          if (cartRun) {
            cartRun = await currentCart(tx, m.key, cartRun);
            const terminal = cartRun.stop || await cartSequenceStop(tx, m.key, m.flowCondition);
            if (terminal) {
              await cancelCart(tx, cartRunKey(m.key), terminal);
              return null;
            }
            if (isCartFollowup(m)) {
              if (m.profile.lastOrderAt || cartBuyerCheck?.hasOrders) {
                await cancelCart(tx, cartRunKey(m.key), CART_RETURNING_CUSTOMER);
                return null;
              }
              if (!cartBuyerProofValid(cartBuyerCheck, m.profile)) {
                await tx.marketingMessage.update({ where: { id: m.id }, data: {
                  dueAt: new Date(Date.now() + 900000), error: CART_BUYER_WAIT,
                } });
                return null;
              }
            }
            // Missing consent/audience may arrive later. Explicit opt-outs stay terminal.
            if (m.channel === "EMAIL" && ["Not eligible for this channel", "Not in 2025 Mailable Subscribers"].includes(reason || "")) {
              if (consent?.suppressed || consent?.status === "UNSUBSCRIBED") {
                await cancelCart(tx, cartRunKey(m.key), "Customer opted out or is suppressed");
                return null;
              }
              deferred = "Waiting for marketing consent and audience eligibility";
              reason = null;
            }
            if (m.channel !== "EMAIL")
              m.content = JSON.parse(
                JSON.stringify({ ...await resolveCartContent(tx, shop(), m.content), url: cartRun.url }),
              );
            if (m.flowCondition === "cart-v1:first" && m.attempts === 0) {
              m.subject = cartRun.config.steps[0].subject;
              m.content = JSON.parse(
                JSON.stringify({
                  ...cartRun.config.steps[0].content,
                  url: cartRun.url,
                  products: [],
                  couponCode: undefined,
                }),
              );
            }
            const sequenceIndex = cartStepIndex(m.flowCondition);
            if (cartRun.sequenceVersion === 2 && sequenceIndex !== null && m.attempts === 0) {
              const step = cartRun.config.steps[sequenceIndex];
              m.subject = step.subject;
              m.content = JSON.parse(JSON.stringify({ ...step.content,
                url: cartRun.url, products: [], couponCode: undefined }));
            }
            const purchased = [m.profile.lastOrderAt, shopifyOrder].some(
              (d) => d && m.triggerAt && d >= m.triggerAt,
            );
            if (purchased) reason = "Customer purchased after checkout";
            const dependency = await cartDependency(tx, m, cartRun);
            if (dependency && !reason) {
              await tx.marketingMessage.update({
                where: { id: m.id },
                data: {
                  dueAt: dependency,
                  error: "Waiting for the previous step and its delay",
                },
              });
              return null;
            }
            // Snapshot branch at first claim; retries keep the same email and code.
            if (m.flowCondition === "cart-v1:final" && m.attempts === 0) {
              const recent = [m.profile.lastOrderAt, shopifyOrder].some(
                (d) => d && +d >= Date.now() - 14 * DAY,
              );
              const branch = cartRun.config.orderBranch![recent ? "yes" : "no"];
              m.subject = branch.subject;
              m.content = JSON.parse(
                JSON.stringify({
                  ...branch.content,
                  url: cartRun.url,
                  products: [],
                  couponCode: undefined,
                }),
              );
              m.flowCondition = recent
                ? "cart-v1:final-yes"
                : "cart-v1:final-no";
            }
          } else if (
            !m.triggerAt ||
            m.triggerAt < new Date(Date.now() - 3 * DAY)
          )
            reason = "Checkout expired";
          else if (
            m.profile.lastOrderAt &&
            m.profile.lastOrderAt >= m.triggerAt
          )
            reason = "Customer purchased after checkout";
          else if (m.flowCondition === "ORDER_PLACED" && f) {
            // Legacy branch jobs always take the no-purchase branch. Snapshot
            // the validated output so history and retries reflect the send.
            try {
              const branch = validateFlow("abandoned-cart", f.data).orderBranch
                ?.no;
              if (branch) {
                m.subject = branch.subject;
                m.content = JSON.parse(
                  JSON.stringify({
                    ...branch.content,
                    url: (m.content as Content).url,
                  }),
                );
              }
            } catch {
              reason = "Invalid legacy cart branch configuration";
            }
          }
        }
      }
      if (!reason && cartRun && m.channel !== "EMAIL" && !config.smsReady)
        reason = "SMS unavailable; continuing by email";
      if (reason) {
        if (cartRun && ["Checkout completed", "Checkout expired", "Customer purchased after checkout"].includes(reason)) {
          await tx.marketingMessage.updateMany({ where: {
            shop: shop(), flowKey: "abandoned-cart", key: { startsWith: m.key.slice(0, m.key.lastIndexOf(":")) + ":" }, status: "PENDING",
          }, data: { status: "CANCELLED", error: reason } });
          return null;
        }
        await tx.marketingMessage.update({
          where: { id: m.id },
          data: { status: "CANCELLED", error: reason },
        });
        await advanceCart(tx, m);
        return null;
      }
      if (cartRun && cartRun.sequenceVersion !== 2 && m.channel === "EMAIL") {
        const next = cartEmailNextAllowed(cartRun.config.cart!, (m.profile.properties as { timezone?: string }).timezone);
        if (next) { deferred = "Outside cart email sending hours"; deferredUntil = next; }
      }
      if (m.channel !== "EMAIL") {
        const zone =
          stockSettings?.timezone ||
          (m.profile.properties as { timezone?: string }).timezone;
        if (!config.smsReady) deferred = "SMS gateway not configured";
        else if (!zone) deferred = "Recipient timezone required for SMS";
        else {
          try {
            const hour = Number(
              new Intl.DateTimeFormat("en-US", {
                timeZone: zone,
                hour: "numeric",
                hourCycle: "h23",
              }).format(new Date()),
            );
            if (
              stockSettings
                ? stockQuietHours(zone)
                : hour < (cartRun ? 11 : 10) || hour >= 20
            )
              deferred = "Recipient quiet hours";
          } catch {
            deferred = "Invalid recipient timezone";
          }
        }
      }
      if (
        (m.campaign ||
          cartRun ||
          welcomeRun ||
          liveDeliveryConfig ||
          m.flowKey === "b2b-welcome") &&
        !deferred
      ) {
        const intentBypassesRecentEmailSuppression =
          m.channel === "EMAIL" &&
          (isIndependentCartEmail(m) || m.flowKey === "delivery-upsell" ||
            m.flowKey === "b2b-welcome" ||
            (m.flowKey === "welcome" && m.flowStep === 0 &&
              welcomeRun?.respectRecentEmailSpacing !== true));
        const testBypassesRecentEmailSuppression =
          m.channel === "EMAIL" &&
          ((cartRun?.config.cart?.bypassRecentEmailSuppression === true &&
            !!cartRun?.config.cart.testEmail &&
            cartRun.config.cart.testEmail === m.profile.email) ||
            (welcomeRun?.testEmail === m.profile.email &&
              liveWelcomeConfig?.testEmail === m.profile.email &&
              liveWelcomeConfig.bypassRecentEmailSuppression === true));
        // Preserve duplicate protection inside each independent sending group.
        const reservation = await tx.marketingMessage.findFirst({
          where: {
            shop: shop(),
            profileId: m.profileId,
            id: { not: m.id },
            channel:
              m.channel === "EMAIL"
                ? "EMAIL"
                : { in: ["SMS_MARKETING", "SMS_TRANSACTIONAL"] },
            AND: [
              ...(m.channel === "EMAIL" ? [emailReservationScope(m)] : []),
              {
                OR: [
                  { flowKey: null },
                  { flowKey: { not: "email-confirmation" } },
                ],
              },
            ],
            status: { in: ["SENDING", "UNKNOWN"] },
          },
        });
        if (reservation) deferred = "Another message delivery is being checked";
        const campaignSmartSending =
          !m.campaign ||
          (!m.campaign.testOfCampaignId && m.campaign.smartSendingHours > 0);
        if (
          !reservation &&
          campaignSmartSending &&
          !intentBypassesRecentEmailSuppression &&
          !testBypassesRecentEmailSuppression
        ) {
          const windowHours = m.campaign
            ? m.campaign.smartSendingHours
            : m.channel === "EMAIL"
              ? 16
              : 24;
          const recent = await tx.marketingMessage.findFirst({
            where: {
              shop: shop(),
              profileId: m.profileId,
              id: { not: m.id },
              channel:
                m.channel === "EMAIL"
                  ? "EMAIL"
                  : { in: ["SMS_MARKETING", "SMS_TRANSACTIONAL"] },
              AND: [
                ...(m.channel === "EMAIL" ? [emailSpacingHistory()] : []),
                {
                  OR: [
                    { flowKey: null },
                    { flowKey: { not: "email-confirmation" } },
                  ],
                },
              ],
              status: "SENT",
              sentAt: {
                gte: new Date(Date.now() - windowHours * 3600000),
              },
            },
            orderBy: { sentAt: "desc" },
          });
          const externalEmail =
            m.channel === "EMAIL"
              ? await tx.marketingEvent.findFirst({
                  where: {
                    shop: shop(),
                    type: "EXTERNAL_EMAIL_SENT",
                    occurredAt: {
                      gte: new Date(Date.now() - windowHours * 3600000),
                      lte: new Date(),
                    },
                    OR: [
                      { profileId: m.profileId },
                      {
                        payload: {
                          path: ["email"],
                          equals: m.profile.email || "",
                        },
                      },
                    ],
                  },
                  orderBy: { occurredAt: "desc" },
                })
              : null;
          if (recent?.sentAt || externalEmail?.occurredAt) {
            if (m.campaign) {
              await tx.marketingMessage.update({
                where: { id: m.id },
                data: {
                  status: "CANCELLED",
                  error: `Smart Sending: received another email within ${windowHours} hours`,
                },
              });
              return null;
            }
            const latest = Math.max(
              recent?.sentAt?.getTime() || 0,
              externalEmail?.occurredAt.getTime() || 0,
            );
            deferred =
              m.channel === "EMAIL"
                ? "Waiting for 16-hour email spacing"
                : "Waiting for 24-hour text spacing";
            deferredUntil = new Date(latest + windowHours * 3600000 + 1000);
          }
        }
      }
      if (deferred) {
        await tx.marketingMessage.update({
          where: { id: m.id },
          data: {
            dueAt: deferredUntil || new Date(Date.now() + 900000),
            error: deferred,
          },
        });
        return null;
      }
      const storedMessageContent = m.content;
      try {
        m.content = JSON.parse(JSON.stringify(m.campaignId
          ? await resolveCampaignContent(tx, shop(), m.content)
          : cartRun ? await resolveCartContent(tx, shop(), m.content) : content(m.content)));
      } catch (e) {
        await tx.marketingMessage.update({
          where: { id: m.id },
          data: {
            status: "FAILED",
            error:
              "Invalid content: " +
              (e instanceof Error ? e.message : "validation failed"),
          },
        });
        return null;
      }
      const attemptedAt = new Date();
      const result = await tx.marketingMessage.updateMany({
        where: { id: m.id, status: "PENDING" },
        data: {
          status: "SENDING",
          attemptedAt,
          attempts: { increment: 1 },
          error: null,
          subject: m.subject,
          flowCondition: m.flowCondition,
          content: m.campaignId
            ? isCampaignContentReference(storedMessageContent)
              ? json(storedMessageContent)
              : await saveCampaignContent(tx, shop(), m.content)
            : cartRun ? await saveCartContent(tx, shop(), m.content) : json(m.content),
        },
      });
      return result.count ? { message: { ...m, attemptedAt }, settings } : null;
    });
    if (claimed && "stop" in claimed) break;
    if (!claimed) continue;
    const { message, settings } = claimed;
    try {
      if (message.channel === "EMAIL") await checkEmailBeforeSending(message.profile.email!);
      if (welcomeRun) {
        try {
          const readyKey = {
            shop: shop(),
            kind: "WELCOME_READY",
            key: message.id,
          };
          const ready = await prisma.marketingResource.findUnique({
            where: { shop_kind_key: readyKey },
          });
          if (ready) {
            const saved = ready.data as { content: Content; subject: string };
            message.content = JSON.parse(JSON.stringify(saved.content));
            message.subject = saved.subject;
          } else {
            message.content = JSON.parse(
              JSON.stringify(
                await prepareWelcome(
                  message.profileId,
                  message.flowStep!,
                  welcomeRun,
                ),
              ),
            );
            const live = await prisma.marketingResource.findUniqueOrThrow({
              where: {
                shop_kind_key: { shop: shop(), kind: "FLOW", key: "welcome" },
              },
            });
            message.subject = validateFlow("welcome", live.data).steps[
              message.flowStep!
            ].subject;
            await prisma.marketingResource.create({
              data: {
                ...readyKey,
                name: "Prepared welcome email",
                data: json({
                  content: message.content,
                  subject: message.subject,
                }),
              },
            });
          }
          await prisma.marketingMessage.update({
            where: { id: message.id },
            data: { content: json(message.content), subject: message.subject },
          });
          const latest = await prisma.marketingMessage.findUniqueOrThrow({
            where: { id: message.id },
            include: { profile: { include: { consents: true } } },
          });
          const live = await prisma.marketingResource.findUniqueOrThrow({
            where: {
              shop_kind_key: { shop: shop(), kind: "FLOW", key: "welcome" },
            },
          });
          const liveSettings = await prisma.marketingResource.findUnique({
            where: {
              shop_kind_key: { shop: shop(), kind: "SETTINGS", key: "global" },
            },
          });
          const state = marketingSettings(liveSettings?.data),
            gates = setup(state.operations, state.postalAddress, state.sender);
          const expired = (message.content as Content).couponExpiresAt;
          const enteredAt = new Date(welcomeRun.enteredAt);
          const purchased =
            (message.flowStep === 1 || message.flowStep === 2) &&
            ((!!latest.profile.lastOrderAt &&
              latest.profile.lastOrderAt >= enteredAt) ||
              (await welcomeHasOrderedSince(
                latest.profile.email!,
                enteredAt,
              )));
          const block = welcomeAudienceBlock(
            validateFlow("welcome", live.data),
            welcomeRun,
            latest.profile.email,
          );
          if (latest.status !== "SENDING") continue;
          if (
            block ||
            purchased ||
            !eligible(
              latest.profile.consents.find((c) => c.channel === "EMAIL"),
            ) ||
            (expired && new Date(expired) <= new Date())
          ) {
            await prisma.marketingMessage.update({
              where: { id: message.id },
              data: {
                status: "CANCELLED",
                error:
                  block ||
                  "Purchase, consent, or discount expiration changed during preparation",
              },
            });
            continue;
          }
          if (
            !live.enabled ||
            !(live.data as { reviewed?: boolean }).reviewed ||
            !gates.sendingEnabled ||
            !gates.ingestEnabled ||
            !gates.emailReady ||
            !gates.migrationConfirmed ||
            (await shopifyHold(prisma, latest.profile))
          ) {
            await prisma.marketingMessage.update({
              where: { id: message.id },
              data: {
                status: "PENDING",
                dueAt: new Date(Date.now() + 900000),
                error: "Sending paused during preparation",
              },
            });
            continue;
          }
        } catch (error) {
          throw new DeliveryError(
            "Welcome preparation: " +
              (error instanceof Error ? error.message : "failed"),
            false,
            true,
          );
        }
      }
      if (cartRun && message.channel === "EMAIL") {
        try {
          cartRun = await currentCart(prisma, message.key, cartRun);
          const checkedAt = cartRun.observedAt;
          const nativeStop = cartRun.stop || await checkCartAbandonment(cartRun);
          const availableAtPreparation = nativeStop ? false : await cartPurchasable(cartRun);
          cartRun = await currentCart(prisma, message.key, cartRun);
          const changedAtPreparation = cartRun.observedAt !== checkedAt;
          const stop = cartRun.stop || nativeStop || (!changedAtPreparation && !availableAtPreparation ? "No purchasable items remain in this checkout" : null);
          if (stop) {
            await atomic(async tx => {
              await cancelCart(tx, cartRunKey(message.key), stop);
              await tx.marketingMessage.update({ where: { id: message.id }, data: { status: "CANCELLED", error: stop } });
            });
            continue;
          }
          if (changedAtPreparation) {
            await prisma.marketingMessage.update({ where: { id: message.id }, data: {
              status: "PENDING", dueAt: new Date(Date.now() + 60000), error: "Checkout changed during stock check; checking again",
            } });
            continue;
          }
          const c = message.content as Content;
          const readyKey = {
            shop: shop(),
            kind: "CART_READY",
            key: message.id,
          };
          let ready = await prisma.marketingResource.findUnique({
            where: { shop_kind_key: readyKey },
          });
          if (ready && (ready.data as { checkoutObservedAt?: string }).checkoutObservedAt !== cartRun.observedAt) {
            await prisma.marketingResource.delete({ where: { id: ready.id } });
            ready = null;
          }
          const offerPercentage = cartRun.sequenceVersion === 2
            ? message.flowCondition === "cart-v2:discount10" ? 10 : message.flowCondition === "cart-v2:discount15" ? 15 : null
            : null;
          const preparedProducts = ready ? null : await cartProducts(cartRun);
          // Check the same allocation again on a prepared retry; never mint a
          // second code or send an expired/redeemed offer from a cached design.
          const sharedOffer = offerPercentage
            ? await ensureCartDiscount(cartRunKey(message.key), message.profileId, offerPercentage, cartRun.config.cart!.couponHours ?? 168)
            : null;
          if (ready) message.content = JSON.parse(JSON.stringify(await resolveCartContent(prisma, shop(), ready.data)));
          else {
            const products = preparedProducts!;
            const couponCode = sharedOffer?.code ||
              (message.flowCondition === "cart-v1:final-no"
                ? await cartCoupon(message.id)
                : undefined);
            message.content = JSON.parse(
              JSON.stringify(
                content({ ...c, url: cartRun.url, products, couponCode,
                  ...(sharedOffer ? { couponExpiresAt: sharedOffer.endsAt } : {}) }),
              ),
            );
            await prisma.marketingResource.create({
              data: {
                ...readyKey,
                name: "Prepared cart email",
                data: json({ ...await saveCartContent(prisma, shop(), message.content) as object, checkoutObservedAt: cartRun.observedAt }),
              },
            });
          }
          await prisma.marketingMessage.update({
            where: { id: message.id },
            data: { content: await saveCartContent(prisma, shop(), message.content) },
          });
          // Recheck local stop switches after product/discount API calls.
          const latest = await prisma.marketingMessage.findUniqueOrThrow({
            where: { id: message.id },
            include: { profile: { include: { consents: true } } },
          });
          const refreshedOrder = await cartLastOrder(
            latest.profile.email!,
            message.triggerAt!,
          );
          const liveFlow = await prisma.marketingResource.findUnique({
            where: {
              shop_kind_key: {
                shop: shop(),
                kind: "FLOW",
                key: "abandoned-cart",
              },
            },
          });
          const liveSettings = await prisma.marketingResource.findUnique({
            where: {
              shop_kind_key: { shop: shop(), kind: "SETTINGS", key: "global" },
            },
          });
          const liveSetup = setup(
            marketingSettings(liveSettings?.data).operations,
            settings.postalAddress,
            settings.sender,
          );
          if (latest.status !== "SENDING") continue;
          const testBlock = cartTestBlock(
            (liveFlow?.data as { cart?: CartConfig })?.cart,
            cartRun,
            latest.profile.email,
            message.channel,
          );
          if (testBlock) {
            await prisma.marketingMessage.update({
              where: { id: message.id },
              data: { status: "CANCELLED", error: testBlock },
            });
            continue;
          }
          const checkedCart = await currentCart(prisma, message.key, cartRun);
          const nativeStopNow = checkedCart.stop || await checkCartAbandonment(checkedCart);
          const available = nativeStopNow ? false : await cartPurchasable(checkedCart);
          // Stock lookups are network calls: a checkout may change while they are running.
          const beforeSend = await currentCart(prisma, message.key, cartRun);
          const changedDuringStockCheck = beforeSend.observedAt !== checkedCart.observedAt;
          const stopNow = beforeSend.stop || nativeStopNow || (!changedDuringStockCheck && !available ? "No purchasable items remain in this checkout" : null);
          if (stopNow) {
            await atomic(async tx => {
              await cancelCart(tx, cartRunKey(message.key), stopNow);
              await tx.marketingMessage.update({ where: { id: message.id }, data: { status: "CANCELLED", error: stopNow } });
            });
            continue;
          }
          const dependency = await cartDependency(prisma, message, beforeSend);
          const quietUntil = beforeSend.sequenceVersion === 2 ? null : cartEmailNextAllowed(beforeSend.config.cart!, (latest.profile.properties as { timezone?: string }).timezone);
          if (beforeSend.observedAt !== cartRun.observedAt || dependency || quietUntil) {
            await prisma.marketingMessage.update({ where: { id: message.id }, data: {
              status: "PENDING", dueAt: new Date(Math.max(Date.now() + 60000, +(dependency || 0), +(quietUntil || 0))),
              error: "Waiting for the abandonment delay or cart email sending hours",
            } });
            continue;
          }
          if (
            (refreshedOrder &&
              message.triggerAt &&
              refreshedOrder >= message.triggerAt) ||
            !eligible(
              latest.profile.consents.find((c) => c.channel === "EMAIL"),
            ) ||
            (latest.profile.lastOrderAt &&
              message.triggerAt &&
              latest.profile.lastOrderAt >= message.triggerAt)
          ) {
            const emailConsent = latest.profile.consents.find(c => c.channel === "EMAIL");
            const purchased = [refreshedOrder, latest.profile.lastOrderAt].some(d => d && message.triggerAt && d >= message.triggerAt);
            const terminal = purchased || emailConsent?.suppressed || emailConsent?.status === "UNSUBSCRIBED";
            await atomic(async tx => {
              if (terminal) await cancelCart(tx, cartRunKey(message.key), "Purchase or consent changed during preparation");
              await tx.marketingMessage.update({ where: { id: message.id }, data: {
                status: terminal ? "CANCELLED" : "PENDING", dueAt: new Date(Date.now() + 900000),
                error: "Purchase or consent changed during preparation",
              } });
            });
            continue;
          }
          // A lifetime zero is checked again after network preparation. It is
          // never inferred from a recent order window or a missing local record.
          if (isCartFollowup(message)) {
            cartBuyerCheck = await cartBuyerHistory(message.profileId);
            if (cartBuyerCheck.hasOrders) throw new CartDiscountStopped(CART_RETURNING_CUSTOMER);
          }
          if (
            !liveFlow?.enabled ||
            !(liveFlow.data as { reviewed?: boolean }).reviewed ||
            !liveSetup.sendingEnabled ||
            !liveSetup.ingestEnabled ||
            !liveSetup.migrationConfirmed ||
            (await shopifyHold(prisma, latest.profile))
          ) {
            await prisma.marketingMessage.update({
              where: { id: message.id },
              data: {
                status: "PENDING",
                dueAt: new Date(Date.now() + 900000),
                error: "Sending paused during preparation",
              },
            });
            continue;
          }
        } catch (error) {
          if (error instanceof CartDiscountStopped) {
            await atomic(async tx => {
              if (error.message !== CART_FINAL_OFFER_DISABLED) await cancelCart(tx, cartRunKey(message.key), error.message);
              await tx.marketingMessage.update({ where: { id: message.id }, data: { status: "CANCELLED", error: error.message } });
            });
            continue;
          }
          throw new DeliveryError(
            "Email preparation: " +
              (error instanceof Error ? error.message : "failed"),
            false,
            true,
          );
        }
      }
      const provider =
        message.channel === "EMAIL" ? resendProvider : smsProvider;
      if (message.flowKey && customerMarketingFlows.has(message.flowKey) && !(await masterAudienceAllows(prisma, shop(), message.profileId))) {
        await prisma.marketingMessage.update({ where: { id: message.id }, data: { status: cartRun ? "PENDING" : "CANCELLED", dueAt: new Date(Date.now() + 900000), error: "Not in 2025 Mailable Subscribers" } });
        continue;
      }
      if (message.channel === "EMAIL") lastEmailAttempt = Date.now();
      const providerId = await provider.send({
        id: message.id,
        to:
          message.channel === "EMAIL"
            ? message.profile.email!
            : message.profile.phone!,
        channel: message.channel,
        subject: message.subject,
        content: message.content as Content,
        profileName: message.profile.name,
        address: settings.postalAddress,
        organizationName: settings.organizationName,
        branding: settings.branding,
        sender: settings.sender,
        unsubscribe: unsubscribeUrl(message.token),
        beforeSend: async () => {
          try {
            const allowed = await authorizeDelivery({ id: message.id, attemptedAt: message.attemptedAt,
              recipient: message.channel === "EMAIL" ? message.profile.email! : message.profile.phone!, cartRun, cartBuyerCheck });
            if (!allowed) throw new DeliveryStopped("Delivery stopped before provider handoff");
          } catch (error) {
            if (error instanceof DeliveryStopped) throw error;
            // A failed authorization lookup is a known non-send, safe to retry later.
            throw new DeliveryError("Final delivery checks unavailable; waiting to retry", false, true);
          }
        },
      });
      await atomic(async (tx) => {
        await tx.marketingMessage.update({
          where: { id: message.id },
          data: { status: "SENT", sentAt: new Date(), providerId },
        });
        await advanceCart(tx, message);
        await advanceWelcome(tx, message);
        await record(tx, {
          key: "sent:" + message.id,
          type: "SENT",
          profileId: message.profileId,
          messageId: message.id,
        });
      });
      sent++;
    } catch (error) {
      if (error instanceof DeliveryStopped) continue;
      const e =
        error instanceof DeliveryError
          ? error
          : new DeliveryError(
              "Delivery outcome or persistence uncertain",
              true,
            );
      await atomic(async (tx) => {
        const updated = await tx.marketingMessage.update({
          where: { id: message.id },
          data: {
            status: e.uncertain
              ? "UNKNOWN"
              : e.addressCheck && !e.retryable
                ? "CANCELLED"
              : e.retryable && (e.addressCheck || message.attempts < 6)
                ? "PENDING"
                : "FAILED",
            error: e.message,
            dueAt: new Date(
              Date.now() +
                (e.addressCheck ? 300000 : Math.max(60000 * 2 ** message.attempts, e.retryAfterMs)),
            ),
          },
        });
        if (updated.status === "FAILED") await advanceCart(tx, updated);
      });
    }
  }
  const active = onlyMessageId
    ? []
    : await prisma.marketingCampaign.findMany({
        where: { shop: shop(), status: "SENDING", ...(campaignsOnly ? { channel: "EMAIL" } : {}) },
        select: { id: true },
      });
  for (const c of active)
    if (
      !(await prisma.marketingMessage.count({
        where: {
          campaignId: c.id,
          status: { in: ["PENDING", "SENDING", "UNKNOWN", "HELD"] },
        },
      }))
    )
      await prisma.marketingCampaign.updateMany({
        where: { id: c.id, status: "SENDING" },
        data: { status: "COMPLETED" },
      });
  // Only transient records are retained for a short time; consent/event history remains.
  if (!onlyMessageId)
    await prisma.marketingResource.deleteMany({
      where: {
        shop: shop(),
        kind: { in: ["RATE", "SIGNUP", "CONFIRMATION"] },
        updatedAt: { lt: new Date(Date.now() - 7 * DAY) },
      },
    });
  await heartbeat({ sent, inspected, abandonments });
  return { sent, inspected };
}

/** Scheduled entry point. A failure or pause for one store cannot select the other store's rows. */
export async function runAllMarketingBrands() {
  const results: { brand: MarketingBrand; result?: Awaited<ReturnType<typeof runMarketing>>; error?: string }[] = [];
  for (const brand of marketingBrands) {
    if (brand.id === "macroalgae-farms" && !runWithMarketingBrand(brand.id, () =>
      marketingEnv("SHOPIFY_SHOP_DOMAIN") && marketingEnv("SHOPIFY_CLIENT_ID") && marketingEnv("SHOPIFY_CLIENT_SECRET"))) {
      results.push({ brand: brand.id, result: { skipped: "Macroalgae Farms Shopify is not configured." } });
      continue;
    }
    try {
      const result = await runWithMarketingBrand(brand.id, async () => {
        // Process the real webhook inbox first. Only the scheduled runner
        // should scan for missing orders, never a staff-initiated send.
        const run = await runMarketing();
        if (brand.id === "macroalgae-farms") {
          try {
            const recovery = await reconcileMacroOrders();
            if ("recovered" in recovery && recovery.recovered)
              console.log("[marketing] Macroalgae order recovery:", recovery);
          } catch (error) {
            // Never log a raw database exception: it may contain order data.
            const reason = error instanceof Error && /^(Invalid Macroalgae|Unexpected Macroalgae|Macroalgae Shopify)/.test(error.message)
              ? error.message : "Could not finish the order check";
            console.error("[marketing] Macroalgae order recovery will retry:", reason);
          }
        }
        return run;
      });
      results.push({ brand: brand.id, result });
    } catch (error) {
      console.error(`Marketing worker failed for ${brand.name}:`, error);
      results.push({ brand: brand.id, error: error instanceof Error ? error.message : "Worker failed" });
    }
  }
  return results;
}
