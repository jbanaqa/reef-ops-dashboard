import type { PrismaClient } from "../../app/generated/prisma/client";
import { matches, segment } from "../marketing/rules";
import { normalizeEmail } from "../marketing/email-address";
import type { ReefmasOrder } from "./orders";
import { coralsShop as shop } from "./program";

// Applies only to the optional New Arrivals link. Never enroll the buyer or
// make receipt of the gift itself depend on a marketing record.
export async function allowReefmasShopping(db: PrismaClient, order: ReefmasOrder, at: Date) {
  const address = order.customer?.defaultEmailAddress;
  const shopifyId = /^gid:\/\/shopify\/Customer\/([1-9]\d*)$/.exec(order.customer?.id ?? "")?.[1];
  if (!shopifyId || address?.marketingState !== "SUBSCRIBED") return false;

  try {
    const email = normalizeEmail(address.emailAddress);
    if (email !== normalizeEmail(order.email)) return false;
    const [profile, audience] = await db.$transaction([
      db.marketingProfile.findFirst({
        where: { shop, email, shopifyId, consents: { some: {
          channel: "EMAIL", status: "SUBSCRIBED", suppressed: false, occurredAt: { lte: at },
        } } },
        select: { tags: true, lists: true, properties: true, lastOpenedAt: true, lastOrderAt: true },
      }),
      db.marketingResource.findUnique({
        where: { shop_kind_key: { shop, kind: "SEGMENT", key: "mailable" } },
        select: { data: true },
      }),
    ], { isolationLevel: "RepeatableRead" });
    if (!profile || !audience) return false;
    const master = segment(audience.data);
    return !!master.masterMarketing && Date.parse(master.masterMarketing.startedAt) <= at.getTime() &&
      matches(profile, master, at);
  } catch {
    // Missing or unreadable proof always chooses the transactional version.
    return false;
  }
}
