import { atomic, consent, record, shop } from "@/lib/marketing/store";
import {
  canConfirmEmailResubscription,
  confirmationHash,
} from "@/lib/marketing/confirmation";
import { enroll } from "@/lib/marketing/flows";
import { joinMasterAudience, masterAudienceAllows } from "@/lib/marketing/master-audience";
import { isMarketingEmailHeld } from "@/lib/marketing/marketing-review";
import { validateFlow } from "@/lib/marketing/flow-config";
export const dynamic = "force-dynamic";
const headers = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};

// Keep all copy static. No token, customer data, external assets or scripts
// appear on the page. An email scanner following the link cannot enroll anyone.
function page(title: string, detail: string, prompt = false, status = 200) {
  return new Response(`<!doctype html><html lang="en"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${title} | Corals Anonymous</title>
    <style>
      body{margin:0;min-height:100vh;display:grid;place-items:center;font:1rem/1.55 system-ui;color:#123e4d;background:#edf9f9}
      main{margin:1rem;padding:clamp(1.4rem,5vw,3rem);max-width:28rem;background:white;border-radius:1rem;border-top:.35rem solid #21adae;box-shadow:0 10px 34px #123e4d13}
      strong{color:#067173}h1{font-size:clamp(1.6rem,5vw,2rem);line-height:1.2;margin:1rem 0}
      button,a{display:inline-block;border:0;padding:.8rem 1.2rem;cursor:pointer;font:inherit;font-weight:700;color:white;background:#08686c;border-radius:.5rem;text-decoration:none}
    </style></head><body><main><strong>Corals Anonymous</strong>
      <h1>${title}</h1><p>${detail}</p>
      ${prompt ? '<form method="post"><button type="submit">Confirm email signup</button></form>'
        : '<a href="https://coralsanonymous.com/">Return to the store</a>'}
    </main></body></html>`, { status, headers });
}
export async function GET() {
  return page("Confirm your email signup", "Select the button to receive marketing emails from Corals Anonymous and your first-order offer if eligible. If you didn’t request this, just close the page.", true);
}
export async function POST(request: Request) {
  if (new URL(request.url).searchParams.get("brand") === "macroalgae-farms") return new Response("Macroalgae Farms signup forms are not enabled.", { status: 403, headers });
  try {
    const hash = confirmationHash(
      new URL(request.url).searchParams.get("token") || "",
    );
    await atomic(async (tx) => {
      const proof = await tx.marketingResource.findUnique({
        where: {
          shop_kind_key: { shop: shop(), kind: "CONFIRMATION", key: hash },
        },
      });
      const p = proof?.data as
        { session: string; email: string; expiresAt: string } | undefined;
      if (!p || !(Date.parse(p.expiresAt) > Date.now()))
        throw new Error(
          "Invalid or expired confirmation link. Request a new signup email.",
        );
      const session = await tx.marketingResource.findUnique({
        where: {
          shop_kind_key: { shop: shop(), kind: "SIGNUP", key: p.session },
        },
      });
      const d = session?.data as
        | {
            profileId: string;
            expiresAt: string;
            confirmed: boolean;
            anonymousId?: string;
            version?: number;
            purpose?: string;
            timezone?: string;
            email?: string;
            priorOptOutAt?: string;
            modernWelcome?: boolean;
          }
        | undefined;
      if (!d || d.version !== 2 || d.confirmed || !(Date.parse(d.expiresAt) > Date.now()))
        throw new Error("This confirmation link has expired.");
      const profile = await tx.marketingProfile.findUniqueOrThrow({
        where: { id: d.profileId },
        include: { consents: true },
      });
      const emailConsent = profile.consents.find(
        (consent) => consent.channel === "EMAIL",
      );
      const resubscribe = d.purpose === "resubscribe";
      if (
        profile.shop !== shop() || !profile.email || profile.email !== p.email ||
        (d.email && d.email !== profile.email) ||
        (await isMarketingEmailHeld(tx, d.profileId)) ||
        (resubscribe
          ? !canConfirmEmailResubscription(emailConsent) ||
            (d.priorOptOutAt
              ? d.priorOptOutAt !== emailConsent?.occurredAt.toISOString()
              : !emailConsent || emailConsent.occurredAt > proof!.updatedAt)
          : emailConsent?.suppressed || emailConsent?.status === "UNSUBSCRIBED")
      )
        throw new Error("This signup can no longer be confirmed.");
      if (d.modernWelcome) {
        const flow = await tx.marketingResource.findUnique({
          where: { shop_kind_key: { shop: shop(), kind: "FLOW", key: "welcome" } },
        });
        const config = flow?.enabled ? validateFlow("welcome", flow.data) : null;
        if (!config?.reviewed || !config.welcome ||
            (config.welcome.testEmail && config.welcome.testEmail !== profile.email))
          throw new Error("Welcome is unavailable.");
      }
      // Another verified source (such as checkout) may already have joined
      // the address. Keep its consent provenance and existing Welcome run.
      if (emailConsent?.status !== "SUBSCRIBED" || !(await masterAudienceAllows(tx, shop(), d.profileId))) {
        const confirmedAt = new Date();
        if (d.modernWelcome || resubscribe) {
          // Update timezone first so joining the audience can extend properties.
          await tx.marketingProfile.update({
            where: { id: d.profileId },
            data: {
              lists: [...new Set([...profile.lists, "Mailable Subscribers"])],
              ...(d.timezone && { properties: { ...(profile.properties as object), timezone: d.timezone } }),
            },
          });
        }
        if (resubscribe) {
          await record(tx, {
            key: `consent:${d.profileId}:EMAIL:storefront-resubscribe-confirmed-v1:${confirmedAt.toISOString()}:SUBSCRIBED`,
            type: "CONSENT",
            profileId: d.profileId,
            occurredAt: confirmedAt,
            payload: {
              channel: "EMAIL",
              status: "SUBSCRIBED",
              source: "storefront-resubscribe-confirmed-v1",
              resubscription: true,
            },
          });
          await tx.marketingConsent.update({
            where: {
              profileId_channel: {
                profileId: d.profileId,
                channel: "EMAIL",
              },
            },
            data: {
              status: "SUBSCRIBED",
              suppressed: false,
              reason: null,
              source: "storefront-resubscribe-confirmed-v1",
              occurredAt: confirmedAt,
            },
          });
        } else {
          await consent(
            tx,
            d.profileId,
            "EMAIL",
            "SUBSCRIBED",
            "storefront-confirmed-v2",
            confirmedAt,
          );
        }
        if (resubscribe)
          await joinMasterAudience(tx, shop(), d.profileId, "storefront-resubscribe-confirmed-v1", confirmedAt);
        if (d.modernWelcome && !resubscribe)
          await record(tx, {
            key: `subscribed:${p.session}`, type: "EMAIL_SUBSCRIBED", profileId: d.profileId,
            payload: { list: "Mailable Subscribers", source: "reef-ops-popup", optIn: "double" },
          });
        await tx.marketingResource.update({
          where: { id: session!.id },
          data: { data: { ...d, confirmed: true } },
        });
        await record(tx, {
          key: "confirmed:" + p.session,
          type: resubscribe
            ? "FORM_EMAIL_RESUBSCRIBED"
            : "FORM_EMAIL_CONFIRMED",
          profileId: d.profileId,
        });
        if (d.anonymousId)
          await tx.marketingEvent.updateMany({
            where: {
              shop: shop(),
              anonymousId: d.anonymousId,
              profileId: null,
            },
            data: { profileId: d.profileId },
          });
        await enroll(tx, "welcome", d.profileId, p.session, confirmedAt);
      }
      await tx.marketingResource.delete({ where: { id: proof!.id } });
    });
    return page("Email confirmed", "Thanks for joining us! If you’re eligible for the first-order offer, look for a separate email with your code.");
  } catch {
    return page("This link can’t be used", "It may have expired or already been confirmed. If you still need to sign up, request a new link from the store.", false, 400);
  }
}
