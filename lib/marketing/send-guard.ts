import { atomic, shop, type Tx } from "./store";
import { holdForReview } from "./marketing-review";
import { canConfirmEmailResubscription, confirmationHash } from "./confirmation";
import { shopifyHold } from "./inbox-safety";
import { emailBacklogCutoff } from "./backlog-hold";
import { eligible } from "./rules";
import { scopedMarketingSettings as marketingSettings } from "./settings";
import { setup } from "./delivery";
import { customerMarketingFlows, masterAudienceAllows } from "./master-audience";
import { campaignConsentEligible, resolveCampaignAudience, resolvedAudienceMatches } from "./campaign-audience";
import { cancelCart, currentCart, cartDependency, cartRunKey, cartSequenceStop, advanceCart, type CartRun } from "./cart";
import { cartTestBlock, cartFinalOfferBlock, CART_FINAL_OFFER_DISABLED } from "./cart-config";
import { cartEmailNextAllowed } from "./cart-schedule";
import { validateFlow } from "./flow-config";
import { cartBuyerProofValid, isCartFollowup, CART_RETURNING_CUSTOMER, CART_BUYER_WAIT, type CartBuyerCheck } from "./cart-buyer";

type Handoff = {
  id: string;
  attemptedAt: Date | null;
  recipient: string;
  cartRun: CartRun | null;
  cartBuyerCheck?: CartBuyerCheck | null;
};

/** The one-time proof and the current recipient must still match on handoff.
 * Confirmation is not blanket permission to contact suppressed customers. */
export async function confirmationCanSend(tx: Tx, m: {
  key: string; profileId: string; channel: string; content: unknown; createdAt: Date;
  profile: { email: string | null };
}, consent?: NonNullable<Parameters<typeof canConfirmEmailResubscription>[0]> & { occurredAt: Date }) {
  if (m.channel !== "EMAIL" || !m.profile.email || !m.key.startsWith("confirmation:")) return false;
  const session = m.key.slice("confirmation:".length);
  let hash: string;
  try {
    const url = new URL((m.content as { url: string }).url);
    hash = confirmationHash(url.searchParams.get("token") || "");
  } catch {
    return false;
  }
  const rows = await tx.marketingResource.findMany({
    where: { shop: shop(), OR: [{ kind: "SIGNUP", key: session }, { kind: "CONFIRMATION", key: hash }] },
    select: { kind: true, data: true },
  });
  const signup = rows.find(row => row.kind === "SIGNUP")?.data as {
    version: number; confirmed: boolean; expiresAt: string; purpose?: string;
    profileId: string; email?: string; priorOptOutAt?: string;
  } | undefined;
  const proof = rows.find(row => row.kind === "CONFIRMATION")?.data as
    { session: string; expiresAt: string; email: string } | undefined;
  if (!signup || signup.version !== 2 || signup.confirmed !== false ||
      signup.profileId !== m.profileId || (signup.email !== undefined && signup.email !== m.profile.email) ||
      !proof || proof.session !== session || proof.email !== m.profile.email ||
      !(Date.parse(proof.expiresAt) > Date.now() && Date.parse(signup.expiresAt) > Date.now()))
    return false;
  if (signup.purpose === "resubscribe")
    return !!consent && canConfirmEmailResubscription(consent) &&
      (signup.priorOptOutAt === undefined
        ? consent.occurredAt <= m.createdAt
        : signup.priorOptOutAt === consent.occurredAt.toISOString());
  if (consent?.suppressed || consent?.status === "UNSUBSCRIBED") return false;
  return consent?.status !== "SUBSCRIBED" || !(await masterAudienceAllows(tx, shop(), m.profileId));
}

/** Final authorization uses only fresh local state. No remote preparation follows it. */
export async function authorizeDelivery(handoff: Handoff): Promise<boolean> {
  return atomic(async tx => {
    const m = await tx.marketingMessage.findFirst({
      where: { id: handoff.id, shop: shop() },
      include: { profile: { include: { consents: true } }, campaign: true },
    });
    // Another worker or an explicit cancellation owns this message now.
    if (!m || m.status !== "SENDING" || !m.attemptedAt || !handoff.attemptedAt ||
      +m.attemptedAt !== +handoff.attemptedAt) return false;
    const cutoff = m.channel === "EMAIL" && await emailBacklogCutoff(tx);
    if (cutoff && m.dueAt <= cutoff) {
      await tx.marketingMessage.update({ where: { id: m.id }, data: { status: "HELD" } });
      return false;
    }
    if (await holdForReview(tx, m)) return false;
    const cart = handoff.cartRun;
    const stop = async (reason: string, terminal = true, until = new Date(Date.now() + 900000)) => {
      if (terminal && cart && m.channel === "EMAIL" && reason !== CART_FINAL_OFFER_DISABLED) await cancelCart(tx, cartRunKey(m.key), reason);
      await tx.marketingMessage.update({ where: { id: m.id }, data: {
        status: terminal ? "CANCELLED" : "PENDING", error: reason, ...(terminal ? {} : { dueAt: until }),
      } });
      if (terminal) await advanceCart(tx, m);
      return false;
    };
    const recipient = m.channel === "EMAIL" ? m.profile.email : m.profile.phone;
    if (!recipient || recipient !== handoff.recipient) return stop("Recipient identity changed during preparation");
    const verification = m.flowKey === "email-confirmation", staff = m.flowKey === "low-stock";
    const consent = m.profile.consents.find(c => c.channel === m.channel);
    if (verification && !await confirmationCanSend(tx, m, consent))
      return stop("Confirmation expired, consumed, or suppressed");
    if (!verification && (consent?.suppressed || consent?.status === "UNSUBSCRIBED"))
      return stop("Customer opted out or is suppressed");
    const audience = m.campaign ? await resolveCampaignAudience(tx, m.campaign.audience) : null;
    if (!verification && !staff && !(audience ? campaignConsentEligible(m.profile, audience, m.channel) : eligible(consent)))
      return stop(cart ? "Waiting for marketing consent and audience eligibility" : "Not eligible for this channel", !cart);
    if (m.flowKey && customerMarketingFlows.has(m.flowKey) && !(await masterAudienceAllows(tx, shop(), m.profileId)))
      return stop("Not in 2025 Mailable Subscribers", !cart);
    const settings = await tx.marketingResource.findUnique({ where: {
      shop_kind_key: { shop: shop(), kind: "SETTINGS", key: "global" },
    } });
    const saved = marketingSettings(settings?.data), gates = setup(saved.operations, saved.postalAddress, saved.sender);
    if (!gates.sendingEnabled || !gates.migrationConfirmed || !gates.emailReady ||
      (m.channel !== "EMAIL" && !gates.smsReady) ||
      (m.flowKey && customerMarketingFlows.has(m.flowKey) && !gates.ingestEnabled))
      return stop("Sending paused during preparation", false);
    if (await shopifyHold(tx, m.profile))
      return stop("Waiting for Shopify events before sending", false);
    const flow = m.flowKey && !verification ? await tx.marketingResource.findUnique({ where: {
      shop_kind_key: { shop: shop(), kind: "FLOW", key: m.flowKey },
    } }) : null;
    if (m.flowKey && !verification && (!flow?.enabled || !(flow.data as { reviewed?: boolean }).reviewed))
      return stop("Flow paused during preparation", false);
    if (m.campaign) {
      if (!["SENDING", "SCHEDULED"].includes(m.campaign.status)) return stop("Campaign cancelled");
      if (m.campaign.recipientMode === "SEND_TIME" && !resolvedAudienceMatches(m.profile, audience!))
        return stop("No longer in the campaign audience");
    }
    if (m.flowKey === "b2b-welcome" && (!m.profile.tags.includes("b2b") ||
      ((flow?.data as { testEmail?: string })?.testEmail && (flow!.data as { testEmail: string }).testEmail !== m.profile.email)))
      return stop("B2B audience changed during preparation");
    if (cart) {
      const live = validateFlow("abandoned-cart", flow!.data);
      const inactive = cartFinalOfferBlock(live.cart, m.flowCondition);
      if (inactive) return stop(inactive);
      const latest = await currentCart(tx, m.key, { ...cart, config: { ...cart.config, cart: live.cart } });
      const reason = latest.stop || cartTestBlock(live.cart, latest, m.profile.email, m.channel) ||
        await cartSequenceStop(tx, m.key, m.flowCondition) ||
        (m.profile.lastOrderAt && m.triggerAt && m.profile.lastOrderAt >= m.triggerAt ? "Customer purchased after checkout" : null);
      if (reason) return stop(reason);
      if (isCartFollowup(m)) {
        if (m.profile.lastOrderAt || handoff.cartBuyerCheck?.hasOrders) return stop(CART_RETURNING_CUSTOMER);
        if (!cartBuyerProofValid(handoff.cartBuyerCheck, m.profile)) return stop(CART_BUYER_WAIT, false);
      }
      if (latest.observedAt !== cart.observedAt) return stop("Checkout changed during preparation", false);
      const dependency = await cartDependency(tx, m, latest);
      const quietUntil = m.channel === "EMAIL" && latest.sequenceVersion !== 2 ? cartEmailNextAllowed(live.cart!, (m.profile.properties as { timezone?: string })?.timezone) : null;
      if (dependency || quietUntil) return stop("Waiting for the abandonment delay or cart email sending hours", false,
        new Date(Math.max(+(dependency || 0), +(quietUntil || 0))));
    }
    return true;
  });
}
