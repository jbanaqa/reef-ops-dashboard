import { email, phone } from "./rules";
import { isMarketingEmailHeld, MARKETING_REVIEW_HOLD } from "./marketing-review";
import { shop, type Tx } from "./store";

type Recipient = {
  id?: string | null;
  email?: string | null;
  phone?: string | null;
  shopifyId?: string | null;
};
type EventIdentity = {
  topic: string;
  status: string;
  error: string | null;
  emails: unknown[];
  phones: unknown[];
  customerIds: unknown[];
  rootCustomerId: unknown;
  hydratedId: unknown;
  hydratedContact: boolean;
  hasConsent: boolean;
};

const split = "Identity conflict: email and Shopify customer belong to different profiles. No consent was transferred.";
const knownErrors = new Set([
  split,
  "Identity conflict: reconcile profiles before retrying. No consent was transferred.",
  "Identity change requires review; consent cannot move to another address.",
]);
const tags = new Set(["customer.tags_added", "customer.tags_removed", "customers/tags_added", "customers/tags_removed"]);
const consent = new Set(["customers_email_marketing_consent/update", "customers_marketing_consent/update"]);
const customers = new Set(["customers/create", "customers/update"]);
const purchases = new Set(["orders/create", "orders/updated", "checkouts/create", "checkouts/update"]);

function customerId(value: unknown) {
  if (typeof value !== "string" && !(typeof value === "number" && Number.isSafeInteger(value)))
    throw new Error("Malformed Shopify customer identifier");
  const id = String(value).trim().replace(/^gid:\/\/shopify\/Customer\//, "");
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(id)) throw new Error("Missing Shopify customer identifier");
  return id;
}
function normalized(values: unknown[], normalize: (value: unknown) => string) {
  return new Set(values.filter(v => v != null && v !== "").map(value => {
    if (typeof value !== "string" && typeof value !== "number")
      throw new Error("Malformed Shopify identity");
    return normalize(value);
  }));
}

// Only read identity fields, never transfer entire order bodies on the send path.
// Keep the status ranges indexable by (shop, status, dueAt), including unknown
// statuses, and collapse repeated notifications about the same conflict.
function unresolved(tx: Tx, owner: string) {
  return tx.$queryRaw<EventIdentity[]>`
    SELECT DISTINCT topic, status, error,
      jsonb_build_array(payload->'email', payload->'email_address', payload->'contact_email',
        payload#>'{customer,email}', payload#>'{customer,email_address}',
        payload#>'{__reefOpsIdentity,email}') AS emails,
      jsonb_build_array(payload->'phone', payload#>'{customer,phone}',
        payload#>'{__reefOpsIdentity,phone}') AS phones,
      jsonb_build_array(payload->'customerId', payload->'customer_id', payload#>'{customer,id}',
        payload#>'{customer,admin_graphql_api_id}', payload#>'{customer,customer_id}',
        payload#>'{customer,customerId}') AS "customerIds",
      CASE WHEN topic IN ('customers/create','customers/update') THEN payload->>'id'
           WHEN topic LIKE 'customer%' THEN COALESCE(payload->>'customerId', payload->>'customer_id', payload->>'id')
      END AS "rootCustomerId",
      payload#>>'{__reefOpsIdentity,shopifyId}' AS "hydratedId",
      (payload#>>'{__reefOpsIdentity,email}' IS NOT NULL OR
       payload#>>'{__reefOpsIdentity,phone}' IS NOT NULL) AS "hydratedContact",
      (payload->>'email_marketing_consent' IS NOT NULL AND
       (payload->>'email_address' IS NOT NULL OR payload->>'email' IS NOT NULL)) AS "hasConsent"
    FROM "MarketingWebhookInbox"
    WHERE shop = ${owner} AND (status < 'DONE' OR status > 'DONE')`;
}

/** No profile = check global safety only. Never cache between claim and delivery. */
export async function shopifyHold(tx: Tx, profile?: Recipient): Promise<"global" | "recipient" | null> {
  try {
    const owner = shop();
    if (typeof tx.$queryRaw !== "function") {
      // A count-only client can certify an empty inbox, never a scoped exception.
      return (await tx.marketingWebhookInbox.count({ where: { shop: owner, status: { not: "DONE" } } })) === 0
        ? null : "global";
    }
    const rows = await unresolved(tx, owner);
    if (!rows.length) return null;
    const emails = new Set<string>(), phones = new Set<string>(), ids = new Set<string>();
    const legacyTags = new Set<string>(), covered = new Set<string>();
    for (const row of rows) {
      if ((row.status !== "FAILED" && row.status !== "PENDING") || !row.error || !knownErrors.has(row.error))
        return "global";
      const tag = tags.has(row.topic), consentUpdate = consent.has(row.topic);
      const customer = customers.has(row.topic);
      if (!customer && !tag && !consentUpdate && !purchases.has(row.topic)) return "global";

      const addresses = normalized(row.emails, email), numbers = normalized(row.phones, phone);
      // The root ID on an order/checkout is never the customer ID.
      const accounts = normalized([...row.customerIds, row.rootCustomerId, row.hydratedId], customerId);
      for (const v of addresses) emails.add(v);
      for (const v of numbers) phones.add(v);
      for (const v of accounts) ids.add(v);
      if (tag || consentUpdate) {
        if (!row.rootCustomerId) return "global";
        const hydrated = row.hydratedContact && row.hydratedId &&
          customerId(row.hydratedId) === customerId(row.rootCustomerId);
        if (tag && !hydrated) {
          legacyTags.add(customerId(row.rootCustomerId));
          continue;
        }
        if (consentUpdate && !hydrated && !(row.hasConsent && addresses.size)) return "global";
      }
      if ([accounts, addresses, numbers].filter(group => group.size).length < 2)
        return "global";
      if (row.error === split && (!accounts.size || !addresses.size)) return "global";
      if (customer && row.rootCustomerId && addresses.size) covered.add(customerId(row.rootCustomerId));
    }
    // A legacy tag delta alone omits the other party to a conflict.
    for (const id of legacyTags) if (!covered.has(id)) return "global";
    if (!profile) return null;
    const matches = (p: Recipient) => Boolean(
      (p.email && emails.has(email(p.email))) ||
      (p.phone && phones.has(phone(p.phone))) ||
      (p.shopifyId && ids.has(customerId(p.shopifyId))),
    );
    if (matches(profile)) return "recipient";
    // Worker and final handoff supply the fresh full profile. Resolve partial
    // callers in one indexed lookup, including the other channels of each owner.
    if (profile.id && profile.email !== undefined && profile.phone !== undefined && profile.shopifyId !== undefined)
      return null;
    const keys = [
      ...(profile.id ? [{ id: profile.id }] : []),
      ...(profile.email ? [{ email: email(profile.email) }] : []),
      ...(profile.phone ? [{ phone: phone(profile.phone) }] : []),
      ...(profile.shopifyId ? [{ shopifyId: customerId(profile.shopifyId) }] : []),
    ];
    if (!keys.length) return "recipient";
    const linked = await tx.marketingProfile.findMany({
      where: { shop: owner, OR: keys },
      select: { id: true, email: true, phone: true, shopifyId: true },
    });
    if (profile.id && !linked.some(p => p.id === profile.id)) return "recipient";
    return linked.some(matches) ? "recipient" : null;
  } catch {
    // Unknown shapes, invalid identifiers and a failed read must never release a delivery.
    return "global";
  }
}

export async function assertShopifyTestAllowed(tx: Tx, profile: Recipient) {
  const hold = await shopifyHold(tx, profile);
  if (hold === "global") throw new Error("Process outstanding Shopify events before sending this test.");
  if (hold === "recipient") throw new Error("This contact has an unresolved Shopify identity conflict. Choose a different test contact.");
  // Staff previews can take an address directly rather than a message ID.
  const id = profile.id || (profile.email && (await tx.marketingProfile.findUnique({
    where: { shop_email: { shop: shop(), email: email(profile.email) } },
    select: { id: true },
  }))?.id);
  if (id && await isMarketingEmailHeld(tx, id)) throw new Error(MARKETING_REVIEW_HOLD);
}
