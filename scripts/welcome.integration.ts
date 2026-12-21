import test from "node:test";
import assert from "node:assert/strict";
import type { PrismaClient } from "../app/generated/prisma/client";
import {
  DAY,
  defaultMarketingSettings,
  type Content,
} from "../lib/marketing/rules";
import { welcomeSteps, defaultWelcome } from "../lib/marketing/welcome-config";

export function registerWelcomeTests(
  harness: () => {
    prisma: PrismaClient;
    store: typeof import("../lib/marketing/store");
    worker: typeof import("../lib/marketing/worker");
  },
) {
  test("welcome: confirmed opt-in, durable coupon, accelerated days 0/3/10/15, eligibility and retry checks", async (t) => {
    const { prisma, store, worker } = harness();
    const { POST } = await import("../app/api/marketing/storefront/route");
    const confirmationApi = await import("../app/api/marketing/confirm/route");
    const { welcomeLocalHour, welcomeMessageKey, welcomeHasOrderedSince } =
      await import("../lib/marketing/welcome");
    const { enroll } = await import("../lib/marketing/flows");
    const { uniqueDiscount } = await import("../lib/marketing/discounts");
    const { contactDetails } = await import("../lib/marketing/audiences");
    const {
      cancelTestMessage,
      clearUnsentTestMessages,
      sendTestMessageNow,
    } = await import("../lib/marketing/message-test");
    const shop = store.shop(),
      fetchBefore = globalThis.fetch,
      couponEnv = process.env.MARKETING_WELCOME_COUPON;
    const flowWhere = { shop_kind_key: { shop, kind: "FLOW", key: "welcome" } };
    const settingsWhere = {
      shop_kind_key: { shop, kind: "SETTINGS", key: "global" },
    };
    const oldFlow = await prisma.marketingResource.findUniqueOrThrow({
      where: flowWhere,
    });
    const oldSettings = await prisma.marketingResource.findUnique({
      where: settingsWhere,
    });
    const config = {
      reviewed: true,
      welcome: { ...defaultWelcome },
      steps: welcomeSteps,
    };
    const discounts = new Map<
      string,
      { id: string; title: string; input: Record<string, unknown> }
    >();
    const deliveries: { subject: string; html: string }[] = [];
    const confirmations: { subject: string; html: string }[] = [];
    let ordered = false,
      orderDateOverride: Date | null = null,
      failOrders = false,
      loseCouponResponse = false,
      uncertainSend = false,
      createCount = 0;
    let pauseAfterCoupon = false;
    const start = Date.now();
    t.mock.timers.enable({ apis: ["Date"], now: start });
    const time = (days: number) => t.mock.timers.setTime(start + days * DAY);
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("/graphql.json")) {
        const b = JSON.parse(String(init?.body));
        if (b.query.includes("MarketingCampaignProducts"))
          return Response.json({ data: { products: {
            nodes: Array.from({ length: 6 }, (_, index) => ({
              id: `gid://shopify/Product/${index + 1}`,
              title: `Welcome coral ${index + 1}`,
              handle: `welcome-coral-${index + 1}`,
              tags: [],
              createdAt: new Date(start - index * DAY).toISOString(),
              onlineStoreUrl: `https://coralsanonymous.com/products/welcome-coral-${index + 1}`,
              featuredImage: { url: `https://example.com/coral-${index + 1}.jpg` },
              variants: { nodes: [{ id: `gid://shopify/ProductVariant/${index + 1}`, availableForSale: true, price: "19.99", compareAtPrice: "29.99", image: null }] },
            })),
            pageInfo: { hasNextPage: false, endCursor: null },
          } } });
        if (b.query.includes("WelcomePurchaseCheck")) {
          if (failOrders)
            return Response.json({
              errors: [{ message: "Temporary lookup failure" }],
            });
          const sinceText = String(b.variables.query).match(
            /created_at:>=(\S+)/,
          )?.[1];
          const since = sinceText ? new Date(sinceText) : null;
          const orderAt = ordered ? orderDateOverride || new Date() : null;
          return Response.json({
            data: {
              orders: {
                nodes:
                  orderAt && since && orderAt >= since
                    ? [{ id: "welcome-order", createdAt: orderAt.toISOString() }]
                    : [],
              },
            },
          });
        }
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
          const d = {
            id: "welcome-discount-" + ++createCount,
            title: b.variables.input.title,
            input: b.variables.input,
          };
          discounts.set(b.variables.input.code, d);
          if (pauseAfterCoupon) {
            pauseAfterCoupon = false;
            await prisma.marketingResource.update({ where: flowWhere, data: { enabled: false } });
          }
          if (loseCouponResponse) {
            loseCouponResponse = false;
            throw new Error("Lost response");
          }
          return Response.json({
            data: {
              discountCodeBasicCreate: {
                codeDiscountNode: { id: d.id },
                userErrors: [],
              },
            },
          });
        }
      }
      if (url === "https://api.resend.com/emails") {
        if (uncertainSend) throw new Error("Lost delivery response");
        const delivery = JSON.parse(String(init?.body));
        if (delivery.subject === "Confirm your Corals Anonymous email signup") {
          confirmations.push(delivery);
          return Response.json({ id: "proof-send-" + confirmations.length });
        }
        deliveries.push(delivery);
        return Response.json({ id: "welcome-send-" + deliveries.length });
      }
      return fetchBefore(input, init);
    };
    const submit = async (address: string, emailConsent = true) =>
      POST(
        new Request("https://app.example/api/marketing/storefront", {
          method: "POST",
          headers: { origin: "https://store.example" },
          body: JSON.stringify({
            action: "signup",
            email: address,
            emailConsent,
            timezone: "America/New_York",
          }),
        }),
      );
    const profile = (address: string) =>
      prisma.marketingProfile.findUniqueOrThrow({
        where: { shop_email: { shop, email: address } },
      });
    const message = (id: string, step: number) =>
      prisma.marketingMessage.findUniqueOrThrow({
        where: { key: welcomeMessageKey(id, step) },
      });
    const run = async (id: string, step: number) =>
      worker.runMarketing((await message(id, step)).id);
    const proofFor = (profileId: string) =>
      prisma.marketingMessage.findFirstOrThrow({ where: { profileId, flowKey: "email-confirmation" } });
    const confirm = (url: string) => confirmationApi.POST(new Request(url, { method: "POST" }));
    const signup = async (address: string) => {
      assert.equal((await submit(address)).status, 200);
      const proof = await proofFor((await profile(address)).id);
      await worker.runMarketing(proof.id);
      assert.equal((await proofFor(proof.profileId)).status, "SENT");
      assert.equal((await confirm((proof.content as Content).url)).status, 200);
    };
    try {
      delete process.env.MARKETING_WELCOME_COUPON;
      await prisma.marketingResource.update({
        where: flowWhere,
        data: { enabled: true, data: store.json(config) },
      });
      const settings = {
        ...defaultMarketingSettings,
        postalAddress: "123 Test Street",
        operations: {
          sendingEnabled: true,
          ingestEnabled: true,
          migrationConfirmed: true,
          formEnabled: true,
        },
      };
      await prisma.marketingResource.upsert({
        where: settingsWhere,
        create: {
          ...settingsWhere.shop_kind_key,
          name: "Test settings",
          data: store.json(settings),
        },
        update: { data: store.json(settings) },
      });
      await prisma.marketingWebhookInbox.updateMany({
        where: { shop, status: { not: "DONE" } },
        data: { status: "DONE" },
      });
      assert.equal(
        (await submit("no-consent-welcome@example.com", false)).status,
        400,
      );
      const configResponse = await POST(new Request("https://app.example/api/marketing/storefront", {
        method: "POST", headers: { origin: "https://store.example" }, body: JSON.stringify({ action: "config" }),
      }));
      const cfg = await configResponse.json();
      assert.equal(cfg.singleOptIn, false);
      assert.equal(cfg.emailConfirmationRequired, true);
      const response = await submit("welcome-lifecycle@example.com");
      assert.equal(response.status, 200);
      const publicResponse = await response.json();
      assert.equal(publicResponse.completed, true);
      assert.equal(publicResponse.session, undefined);
      const pending = await profile("welcome-lifecycle@example.com");
      assert.deepEqual(await (await submit(pending.email!)).json(), publicResponse);
      const proof = await proofFor(pending.id);
      assert.equal(await prisma.marketingMessage.count({ where: { profileId: pending.id } }), 1);
      assert.equal(pending.lists.length, 0);
      assert.equal(createCount, 0);
      await worker.runMarketing(proof.id);
      const url = (proof.content as Content).url;
      assert.equal(confirmations.length, 1);
      assert.ok(confirmations[0].html.includes(url));
      const prompt = await confirmationApi.GET();
      assert.equal(prompt.status, 200);
      assert.match(await prompt.text(), /form method="post"/);
      assert.equal(await prisma.marketingConsent.count({ where: { profileId: pending.id } }), 0);
      assert.equal(await prisma.marketingEvent.count({ where: { profileId: pending.id, type: "WELCOME_ENTERED" } }), 0);
      assert.equal((await confirm(url)).status, 200);
      assert.equal((await confirm(url)).status, 400, "confirmation is single use");
      const p = await profile("welcome-lifecycle@example.com");
      assert.ok(p.lists.includes("Mailable Subscribers"));
      assert.equal(
        (p.properties as { timezone: string }).timezone,
        "America/New_York",
      );
      assert.deepEqual(await (await submit(p.email!)).json(), publicResponse);
      await store.atomic((tx) =>
        enroll(tx, "welcome", p.id, "duplicate", new Date()),
      );
      assert.equal(
        await prisma.marketingMessage.count({
          where: { profileId: p.id, flowKey: "welcome" },
        }),
        4,
      );
      assert.equal(
        await prisma.marketingMessage.count({
          where: { profileId: p.id, flowKey: "email-confirmation" },
        }),
        1,
      );
      await run(p.id, 0);
      const first = await message(p.id, 0);
      assert.equal(first.status, "SENT");
      const code = (first.content as Content).couponCode!;
      assert.equal(createCount, 1);
      const allocation = discounts.get(code)!.input;
      assert.equal(
        Date.parse(String(allocation.endsAt)) -
          Date.parse(String(allocation.startsAt)),
        14 * DAY,
      );
      assert.equal(allocation.usageLimit, 1);
      assert.deepEqual(allocation.combinesWith, {
        orderDiscounts: false,
        productDiscounts: false,
        shippingDiscounts: false,
      });
      assert.match((first.content as Content).url, /\/discount\/WELCOME10-/);
      assert.equal(+(await message(p.id, 1)).dueAt, start + 3 * DAY);
      assert.equal(+(await message(p.id, 2)).dueAt, start + 10 * DAY);
      time(2);
      await run(p.id, 1);
      assert.equal(deliveries.length, 1);
      time(3);
      await run(p.id, 1);
      assert.equal((await message(p.id, 1)).status, "SENT");
      assert.equal(
        ((await message(p.id, 1)).content as Content).couponCode,
        code,
      );
      time(9);
      await run(p.id, 2);
      assert.equal(deliveries.length, 2);
      time(10);
      await run(p.id, 2);
      assert.equal((await message(p.id, 2)).status, "SENT");
      assert.equal(
        ((await message(p.id, 2)).content as Content).couponCode,
        code,
      );
      assert.equal(createCount, 1);
      assert.doesNotMatch(deliveries[2].html, /\{\{ coupon_expires \}\}/);
      assert.equal(
        +(await message(p.id, 3)).dueAt,
        +welcomeLocalHour(new Date(start + 15 * DAY), "America/New_York", 17),
      );
      t.mock.timers.setTime(+(await message(p.id, 3)).dueAt);
      ordered = true;
      await run(p.id, 3);
      assert.equal(
        (await message(p.id, 3)).status,
        "SENT",
        "purchasers still receive social email",
      );
      assert.equal(
        ((await message(p.id, 3)).content as Content).couponCode,
        undefined,
      );
      ordered = false;

      time(20);
      await signup("welcome-purchase@example.com");
      const buyer = await profile("welcome-purchase@example.com");
      await run(buyer.id, 0);
      time(23);
      ordered = true;
      assert.equal(
        await welcomeHasOrderedSince(
          buyer.email!,
          new Date(start + 20 * DAY),
        ),
        true,
        "an order after enrollment is detected",
      );
      await run(buyer.id, 1);
      assert.equal((await message(buyer.id, 1)).status, "CANCELLED");
      time(30);
      await run(buyer.id, 2);
      assert.equal((await message(buyer.id, 2)).status, "CANCELLED");
      ordered = false;

      time(32);
      await signup("welcome-previous-buyer@example.com");
      const previousBuyer = await profile("welcome-previous-buyer@example.com");
      await prisma.marketingProfile.update({
        where: { id: previousBuyer.id },
        data: { lastOrderAt: new Date(start + 10 * DAY) },
      });
      await run(previousBuyer.id, 0);
      ordered = true;
      orderDateOverride = new Date(start + 10 * DAY);
      time(35);
      assert.equal(
        await welcomeHasOrderedSince(
          previousBuyer.email!,
          new Date(start + 32 * DAY),
        ),
        false,
        "an order before enrollment does not block this Welcome run",
      );
      await run(previousBuyer.id, 1);
      assert.equal((await message(previousBuyer.id, 1)).status, "SENT");
      ordered = false;
      orderDateOverride = null;

      time(40);
      await signup("welcome-errors@example.com");
      const errors = await profile("welcome-errors@example.com");
      await run(errors.id, 0);
      time(43);
      failOrders = true;
      await run(errors.id, 1);
      assert.equal((await message(errors.id, 1)).status, "PENDING");
      assert.match(
        (await message(errors.id, 1)).error!,
        /Waiting for welcome checks/,
      );
      failOrders = false;
      time(55);
      await run(errors.id, 2);
      assert.equal(
        (await message(errors.id, 2)).status,
        "CANCELLED",
        "overdue reminder never advertises an expired code",
      );

      time(60);
      await signup("welcome-unknown@example.com");
      const unknown = await profile("welcome-unknown@example.com");
      uncertainSend = true;
      await run(unknown.id, 0);
      uncertainSend = false;
      assert.equal((await message(unknown.id, 0)).status, "UNKNOWN");
      time(63);
      await run(unknown.id, 1);
      assert.equal((await message(unknown.id, 1)).status, "PENDING");
      assert.match(
        (await message(unknown.id, 1)).error!,
        /Waiting for welcome email/,
      );
      const beforeRetry = createCount;
      time(64);
      await run(unknown.id, 0);
      assert.equal(createCount, beforeRetry);

      time(70);
      const options = {
        kind: "WELCOME_COUPON",
        name: "Welcome10",
        prefix: "WELCOME10-",
        days: 14,
      };
      loseCouponResponse = true;
      await assert.rejects(uniqueDiscount("welcome-lost-response", options));
      const allocated = createCount;
      time(71);
      const recovered = await uniqueDiscount("welcome-lost-response", options);
      assert.equal(createCount, allocated);
      assert.equal(
        Date.parse(recovered.endsAt),
        start + 84 * DAY,
        "lost response cannot extend the deadline",
      );

      time(75);
      const testAddress = "welcome-actions@example.com";
      await prisma.marketingResource.update({
        where: flowWhere,
        data: {
          data: store.json({
            ...config,
            welcome: {
              ...defaultWelcome,
              testEmail: testAddress,
              bypassRecentEmailSuppression: true,
            },
          }),
        },
      });
      await signup(testAddress);
      const actionProfile = await profile(testAddress);
      let actionDetails = await contactDetails(actionProfile.id);
      assert.equal(
        actionDetails!.messages.filter((item) => item.testScoped).length,
        4,
        "all Welcome emails use the shared test-message controls",
      );
      const initial = await message(actionProfile.id, 0);
      assert.equal(
        actionDetails!.messages.find((item) => item.id === initial.id)!
          .testActions?.canSendNow,
        true,
      );
      const deliveriesBeforeActions = deliveries.length;
      assert.equal(
        (await sendTestMessageNow(actionProfile.id, initial.id)).status,
        "SENT",
      );
      const firstReminder = await message(actionProfile.id, 1);
      actionDetails = await contactDetails(actionProfile.id);
      assert.equal(
        actionDetails!.messages.find((item) => item.id === firstReminder.id)!
          .testActions?.canSendNow,
        true,
      );
      assert.equal(
        (await sendTestMessageNow(actionProfile.id, firstReminder.id)).status,
        "SENT",
        "the Welcome test-account bypass permits consecutive test sends",
      );
      assert.equal(deliveries.length, deliveriesBeforeActions + 2);
      const finalReminder = await message(actionProfile.id, 2);
      await cancelTestMessage(actionProfile.id, finalReminder.id);
      assert.equal((await message(actionProfile.id, 2)).status, "CANCELLED");
      assert.equal(
        await clearUnsentTestMessages(actionProfile.id),
        2,
        "cleanup removes cancelled and pending Welcome test messages",
      );
      assert.equal(
        await prisma.marketingMessage.count({
          where: { profileId: actionProfile.id, flowKey: "welcome" },
        }),
        2,
      );
      assert.ok(
        await prisma.marketingResource.findUnique({
          where: {
            shop_kind_key: {
              shop,
              kind: "WELCOME_RUN",
              key: actionProfile.id,
            },
          },
        }),
        "cleanup preserves Welcome's one-entry record",
      );

      const { enrollExistingWelcomeTest, removeProfileFromList } =
        await import("../lib/marketing/profile-testing");
      const existingAddress = "welcome-existing@example.com";
      const existingProfile = await store.atomic(async (tx) => {
        const p = await store.identify(tx, { email: existingAddress });
        await store.consent(tx, p.id, "EMAIL", "SUBSCRIBED", "shopify", new Date());
        return tx.marketingProfile.update({
          where: { id: p.id },
          data: { lists: ["Mailable Subscribers", "Newsletter"] },
        });
      });
      await assert.rejects(
        enrollExistingWelcomeTest(existingProfile.id),
        /Set the Welcome test audience/,
      );
      await prisma.marketingResource.update({
        where: flowWhere,
        data: {
          data: store.json({
            ...config,
            welcome: { ...defaultWelcome, testEmail: existingAddress },
          }),
        },
      });
      await enrollExistingWelcomeTest(existingProfile.id);
      assert.equal(
        await prisma.marketingMessage.count({
          where: { profileId: existingProfile.id, flowKey: "welcome" },
        }),
        4,
      );
      await assert.rejects(
        enrollExistingWelcomeTest(existingProfile.id),
        /already entered Welcome/,
      );
      assert.deepEqual(
        (await removeProfileFromList(existingProfile.id, "Newsletter")).lists,
        ["Mailable Subscribers"],
      );
      assert.equal(
        (await prisma.marketingConsent.findFirstOrThrow({
          where: { profileId: existingProfile.id, channel: "EMAIL" },
        })).status,
        "SUBSCRIBED",
        "list removal does not change email consent",
      );
      await assert.rejects(
        enrollExistingWelcomeTest(existingProfile.id),
        /already entered Welcome/,
        "removing a list does not reset Welcome history",
      );

      time(80);
      await prisma.marketingResource.update({
        where: flowWhere,
        data: {
          data: store.json({
            ...config,
            welcome: {
              ...defaultWelcome,
              testEmail: "welcome-test@example.com",
            },
          }),
        },
      });
      await submit("welcome-outsider@example.com");
      const outsider = await profile("welcome-outsider@example.com");
      assert.equal(
        await prisma.marketingMessage.count({
          where: { profileId: outsider.id },
        }),
        0,
      );
      await signup("welcome-test@example.com");
      const tester = await profile("welcome-test@example.com");
      await prisma.marketingResource.update({
        where: flowWhere,
        data: { data: store.json(config) },
      });
      await run(tester.id, 0);
      assert.equal(
        (await message(tester.id, 0)).status,
        "CANCELLED",
        "a test run cannot become a production run",
      );

      const suppressed = await store.atomic(async (tx) => {
        const p = await store.identify(tx, {
          email: "welcome-suppressed@example.com",
        });
        await store.consent(
          tx,
          p.id,
          "EMAIL",
          "UNSUBSCRIBED",
          "test",
          new Date(),
        );
        return p;
      });
      const suppressedResponse = await submit(suppressed.email!);
      const suppressedBody = await suppressedResponse.json();
      assert.equal(suppressedBody.completed, true);
      assert.equal(
        await prisma.marketingMessage.count({
          where: { profileId: suppressed.id },
        }),
        0,
      );
      assert.equal(
        (
          await prisma.marketingConsent.findUniqueOrThrow({
            where: {
              profileId_channel: { profileId: suppressed.id, channel: "EMAIL" },
            },
          })
        ).suppressed,
        true,
      );

      const voluntary = await store.atomic(async (tx) => {
        const p = await store.identify(tx, {
          email: "welcome-resubscribe@example.com",
        });
        await store.consent(
          tx,
          p.id,
          "EMAIL",
          "UNSUBSCRIBED",
          "unsubscribe-link",
          new Date(),
        );
        return p;
      });
      const resubscribeResponse = await submit(voluntary.email!);
      const resubscribeBody = await resubscribeResponse.json();
      assert.equal(resubscribeBody.completed, true);
      assert.equal(resubscribeBody.resubscribe, undefined);
      assert.equal(
        resubscribeBody.message,
        suppressedBody.message,
        "the public response must not disclose prior subscription state",
      );
      const confirmationMessage =
        await prisma.marketingMessage.findFirstOrThrow({
          where: {
            profileId: voluntary.id,
            flowKey: "email-confirmation",
          },
        });
      await worker.runMarketing(confirmationMessage.id);
      assert.equal(
        (
          await prisma.marketingMessage.findUniqueOrThrow({
            where: { id: confirmationMessage.id },
          })
        ).status,
        "SENT",
        "voluntary opt-outs can receive only the ownership confirmation",
      );
      const confirmationUrl = String(
        (confirmationMessage.content as Content).url,
      );
      assert.equal(
        (
          await confirmationApi.POST(
            new Request(confirmationUrl, { method: "POST" }),
          )
        ).status,
        200,
      );
      const reactivated =
        await prisma.marketingConsent.findUniqueOrThrow({
          where: {
            profileId_channel: {
              profileId: voluntary.id,
              channel: "EMAIL",
            },
          },
        });
      assert.equal(reactivated.status, "SUBSCRIBED");
      assert.equal(reactivated.suppressed, false);
      assert.equal(
        reactivated.source,
        "storefront-resubscribe-confirmed-v1",
      );
      assert.ok(
        (await profile(voluntary.email!)).lists.includes(
          "Mailable Subscribers",
        ),
      );
      assert.equal(
        await prisma.marketingMessage.count({
          where: { profileId: voluntary.id, flowKey: "welcome" },
        }),
        4,
      );

      const complained = await store.atomic(async (tx) => {
        const p = await store.identify(tx, {
          email: "welcome-complained@example.com",
        });
        await store.consent(
          tx,
          p.id,
          "EMAIL",
          "UNSUBSCRIBED",
          "provider",
          new Date(),
          "COMPLAINED",
        );
        return p;
      });
      const complainedResponse = await submit(complained.email!);
      assert.equal((await complainedResponse.json()).completed, true);
      assert.equal(
        await prisma.marketingMessage.count({
          where: {
            profileId: complained.id,
            flowKey: "email-confirmation",
          },
        }),
        0,
        "complaints must never receive a resubscription email",
      );
      assert.equal(
        +welcomeLocalHour(
          new Date("2026-11-01T05:00:00Z"),
          "America/New_York",
          17,
        ),
        Date.parse("2026-11-01T22:00:00Z"),
        "DST fallback uses local 5 PM",
      );
      time(90);
      await signup("welcome-delayed@example.com");
      const delayed = await profile("welcome-delayed@example.com");
      time(92); await run(delayed.id, 0);
      assert.equal(+(await message(delayed.id, 1)).dueAt, start + 95 * DAY, "delayed first delivery moves the full sequence instead of making reminders immediately due");
      assert.equal(Date.parse(((await message(delayed.id, 0)).content as Content).couponExpiresAt!), start + 106 * DAY);

      time(110); await signup("welcome-recent@example.com");
      const recent = await profile("welcome-recent@example.com");
      await prisma.marketingMessage.create({ data: { shop, key: "welcome-recent-campaign", profileId: recent.id, channel: "EMAIL", subject: "Earlier campaign", content: store.json(welcomeSteps[0].content), dueAt: new Date(), sentAt: new Date(), status: "SENT" } });
      await run(recent.id, 0);
      assert.equal((await message(recent.id, 0)).status, "SENT", "signup response bypasses recent-email spacing");
      time(113);
      await store.atomic((tx) => store.record(tx, { key: "welcome-recent-before-reminder", type: "EXTERNAL_EMAIL_SENT", profileId: recent.id, occurredAt: new Date() }));
      await run(recent.id, 1);
      const postponedReminder = await message(recent.id, 1);
      assert.equal(postponedReminder.status, "PENDING");
      assert.match(postponedReminder.error!, /16-hour email spacing/);
      assert.ok(postponedReminder.dueAt > new Date());
      t.mock.timers.setTime(+postponedReminder.dueAt);
      await run(recent.id, 1);
      assert.equal((await message(recent.id, 1)).status, "SENT", "postponed reminder is reconsidered after spacing");
      assert.equal((await message(recent.id, 3)).status, "PENDING");

      time(120); await signup("welcome-paused@example.com"); const paused = await profile("welcome-paused@example.com");
      const beforePause = deliveries.length;
      pauseAfterCoupon = true; await run(paused.id, 0);
      assert.equal(deliveries.length, beforePause);
      assert.equal((await message(paused.id, 0)).status, "PENDING");
      const prepared = (await message(paused.id, 0)).content as Content;
      await prisma.marketingResource.update({ where: flowWhere, data: { enabled: true, data: store.json({ ...config, steps: config.steps.map((s, i) => i === 0 ? { ...s, subject: "Changed after preparation" } : s) }) } });
      time(121); await run(paused.id, 0);
      assert.equal((await message(paused.id, 0)).status, "SENT");
      assert.equal((await message(paused.id, 0)).subject, config.steps[0].subject, "prepared retry preserves its original subject");
      assert.equal(((await message(paused.id, 0)).content as Content).couponCode, prepared.couponCode);
      assert.equal(((await message(paused.id, 0)).content as Content).couponExpiresAt, prepared.couponExpiresAt);

      for (const [index, source] of ["local", "imported"].entries()) {
        await t.test(`Welcome catch-up respects ${source} sends and spaces overdue reminders`, async () => {
          time(130 + index * 20);
          const enrolledAt = Date.now(), spacing = 16 * 3600000;
          await signup(`welcome-catchup-${source}@example.com`);
          const catchup = await profile(`welcome-catchup-${source}@example.com`);
          const catchupWhere = { shop_kind_key: { shop, kind: "WELCOME_RUN", key: catchup.id } };
          const savedRun = await prisma.marketingResource.findUniqueOrThrow({ where: catchupWhere });
          await prisma.marketingResource.update({ where: catchupWhere, data: {
            data: store.json({ ...savedRun.data as object, respectRecentEmailSpacing: true }),
          } });
          const previousSentAt = new Date(enrolledAt - 4 * 3600000);
          if (source === "local") {
            await prisma.marketingMessage.create({ data: {
              shop, key: "welcome-catchup-earlier-campaign", profileId: catchup.id,
              channel: "EMAIL", subject: "Earlier campaign", content: store.json(welcomeSteps[0].content),
              dueAt: previousSentAt, sentAt: previousSentAt, status: "SENT",
            } });
          } else {
            await store.atomic(tx => store.record(tx, {
              key: "welcome-catchup-imported-email", type: "EXTERNAL_EMAIL_SENT",
              payload: { email: catchup.email }, occurredAt: previousSentAt,
            }));
          }
          const sendsBefore = deliveries.length, couponsBefore = createCount;
          await run(catchup.id, 0);
          let waiting = await message(catchup.id, 0);
          assert.equal(waiting.status, "PENDING");
          assert.equal(waiting.attempts, 0, "spacing deferral is not a provider attempt");
          assert.match(waiting.error!, /16-hour email spacing/);
          assert.equal(+waiting.dueAt, +previousSentAt + spacing + 1000);
          assert.equal(deliveries.length, sendsBefore);
          assert.equal(createCount, couponsBefore, "a deferred initial does not mint its coupon early");

          if (source === "imported") {
            const newerSendAt = new Date(enrolledAt + 2 * 3600000);
            t.mock.timers.setTime(+newerSendAt);
            await store.atomic(tx => store.record(tx, {
              key: "welcome-catchup-newer-receipt", type: "EXTERNAL_EMAIL_SENT",
              profileId: catchup.id, occurredAt: newerSendAt,
            }));
            t.mock.timers.setTime(+waiting.dueAt);
            await run(catchup.id, 0);
            waiting = await message(catchup.id, 0);
            assert.equal(waiting.status, "PENDING");
            assert.equal(+waiting.dueAt, +newerSendAt + spacing + 1000,
              "a newer send after the first check moves the catch-up deadline again");
            assert.equal(deliveries.length, sendsBefore);
          }
          t.mock.timers.setTime(+waiting.dueAt - 1);
          await run(catchup.id, 0);
          assert.equal((await message(catchup.id, 0)).status, "PENDING");
          assert.equal(deliveries.length, sendsBefore, "catch-up cannot send before its spacing deadline");
          t.mock.timers.setTime(+waiting.dueAt);
          await run(catchup.id, 0);
          const initialSent = await message(catchup.id, 0);
          assert.equal(initialSent.status, "SENT");
          assert.equal(deliveries.length, sendsBefore + 1);
          assert.equal(+(await message(catchup.id, 1)).dueAt, +initialSent.sentAt! + 3 * DAY,
            "sending a delayed initial preserves the full reminder schedule");

          // Both discount reminders are genuinely overdue, but only one may send now.
          t.mock.timers.setTime(+initialSent.sentAt! + 11 * DAY);
          await run(catchup.id, 1);
          const firstReminder = await message(catchup.id, 1);
          assert.equal(firstReminder.status, "SENT");
          await run(catchup.id, 2);
          const finalWaiting = await message(catchup.id, 2);
          assert.equal(finalWaiting.status, "PENDING");
          assert.equal(+finalWaiting.dueAt, +firstReminder.sentAt! + spacing + 1000);
          assert.equal(deliveries.length, sendsBefore + 2, "overdue reminders cannot send consecutively");
          t.mock.timers.setTime(+firstReminder.sentAt! + spacing - 1);
          await run(catchup.id, 2);
          assert.equal((await message(catchup.id, 2)).status, "PENDING");
          assert.equal(deliveries.length, sendsBefore + 2);
          t.mock.timers.setTime(+finalWaiting.dueAt);
          await run(catchup.id, 2);
          const finalSent = await message(catchup.id, 2);
          assert.equal(finalSent.status, "SENT");
          assert.ok(+finalSent.sentAt! - +firstReminder.sentAt! >= spacing);
          assert.equal(deliveries.length, sendsBefore + 3);
        });
      }
      await t.test("email proof respects new opt-outs, holds, expiry, ownership changes and concurrent Shopify consent", async () => {
        const requestProof = async (label: string) => {
          const address = `welcome-confirm-${label}@example.com`;
          assert.deepEqual(await (await submit(address)).json(), publicResponse);
          const p = await profile(address);
          const mail = await proofFor(p.id);
          return { p, url: (mail.content as Content).url };
        };
        time(200);
        const blocked = await requestProof("blocked");
        await store.atomic(tx => store.consent(tx, blocked.p.id, "EMAIL", "UNSUBSCRIBED", "unsubscribe-link", new Date()));
        assert.equal((await confirm(blocked.url)).status, 400);
        const stale = await requestProof("stale");
        await store.atomic(tx => store.consent(tx, stale.p.id, "EMAIL", "UNSUBSCRIBED", "unsubscribe-link", new Date()));
        await submit(stale.p.email!);
        const resub = await prisma.marketingMessage.findFirstOrThrow({
          where: { profileId: stale.p.id, flowKey: "email-confirmation", status: "PENDING" },
        });
        t.mock.timers.setTime(Date.now() + 2000);
        await store.atomic(tx => store.consent(tx, stale.p.id, "EMAIL", "UNSUBSCRIBED", "unsubscribe-link", new Date()));
        assert.equal((await confirm((resub.content as Content).url)).status, 400);
        const held = await requestProof("held");
        await prisma.marketingResource.create({ data: {
          shop, kind: "MARKETING_REVIEW", key: held.p.id, name: "Review", enabled: true, data: {},
        } });
        assert.equal((await confirm(held.url)).status, 400);
        const changed = await requestProof("changed");
        await prisma.marketingProfile.update({ where: { id: changed.p.id }, data: { email: "other-owner@example.com" } });
        assert.equal((await confirm(changed.url)).status, 400);
        const shopify = await requestProof("shopify");
        await store.atomic(tx => store.consent(tx, shopify.p.id, "EMAIL", "SUBSCRIBED", "shopify", new Date()));
        assert.equal((await confirm(shopify.url)).status, 200);
        const shopifyConsent = await prisma.marketingConsent.findUniqueOrThrow({
          where: { profileId_channel: { profileId: shopify.p.id, channel: "EMAIL" } },
        });
        assert.equal(shopifyConsent.source, "shopify");
        const staleProof = await requestProof("expired");
        time(202);
        assert.equal((await confirm(staleProof.url)).status, 400);
        for (const entry of [blocked, stale, held, changed, shopify, staleProof]) {
          assert.equal(await prisma.marketingMessage.count({
            where: { profileId: entry.p.id, flowKey: "welcome" },
          }), 0);
        }
        assert.deepEqual(await (await submit(held.p.email!)).json(), publicResponse);
        assert.equal(await prisma.marketingMessage.count({ where: { profileId: held.p.id } }), 1);
        await prisma.marketingMessage.updateMany({ where: {
          profileId: { in: [held, changed, shopify, staleProof].map(e => e.p.id) }, status: "PENDING",
        }, data: { status: "CANCELLED" } });
      });
    } finally {
      t.mock.timers.reset();
      globalThis.fetch = fetchBefore;
      if (couponEnv === undefined) delete process.env.MARKETING_WELCOME_COUPON;
      else process.env.MARKETING_WELCOME_COUPON = couponEnv;
      await prisma.marketingResource.update({
        where: flowWhere,
        data: { enabled: oldFlow.enabled, data: store.json(oldFlow.data) },
      });
      if (oldSettings)
        await prisma.marketingResource.update({
          where: settingsWhere,
          data: { data: store.json(oldSettings.data) },
        });
      else await prisma.marketingResource.delete({ where: settingsWhere });
    }
  });
}
