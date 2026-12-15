import { getShopifyShopDomain, shopifyGraphql } from "../shopify";
import { reefmasCardNote } from "./gift-card";
import { coralsShop, rewardTemplate, shoppingTemplate, type ReefmasTemplate } from "./program";

type Reward = { orderId: string; customerId: string; amountCents: number };
type Money = { amount: string; currencyCode: string };
type Shop = { myshopifyDomain: string; currencyCode: string };
type Card = {
  id: string;
  customer: { id: string } | null;
  initialValue: Money;
  note: string | null;
  order: { id: string } | null;
};
type HistoryPage = {
  nodes: (Card & { createdAt: string })[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
};
type HistoryResult = { data?: { shop: Shop; giftCards: HistoryPage } };
type CardDetails = Card & {
  templateSuffix: string | null;
  enabled: boolean;
  expiresOn: string | null;
  lastCharacters: string;
  balance: Money;
  recipientAttributes: { __typename: string } | null;
};

const historyQuery = `query ReefmasGiftCardHistory($query: String!, $after: String) {
  shop { myshopifyDomain currencyCode }
  giftCards(first: 100, query: $query, after: $after) {
    nodes {
      id
      customer { id }
      createdAt
      initialValue { amount currencyCode }
      note
      order { id }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

const checkQuery = `query ReefmasGiftCardCheck($id: ID!) {
  shop { myshopifyDomain currencyCode }
  giftCard(id: $id) {
    id
    customer { id }
    enabled
    expiresOn
    note
    templateSuffix
    lastCharacters
    initialValue { amount currencyCode }
    balance { amount currencyCode }
    order { id }
    recipientAttributes { __typename }
  }
}`;

const orderId = /^gid:\/\/shopify\/Order\/[1-9]\d*$/;
const customerId = /^gid:\/\/shopify\/Customer\/([1-9]\d*)$/;
const cardId = /^gid:\/\/shopify\/GiftCard\/[1-9]\d*$/;

function validReward(input: Reward) {
  return (input.amountCents === 5000 || input.amountCents === 10000) &&
    typeof input.orderId === "string" && orderId.test(input.orderId) &&
    typeof input.customerId === "string" && customerId.test(input.customerId);
}

function validShop(shop?: Shop) {
  return shop?.myshopifyDomain?.toLowerCase() === coralsShop && shop.currencyCode === "USD";
}

function cents(value?: Money) {
  if (value?.currencyCode !== "USD" || typeof value.amount !== "string") return null;
  const match = /^(0|[1-9]\d*)(?:\.(\d{1,2})0*)?$/.exec(value.amount);
  if (!match) return null;
  const amount = Number(match[1] + (match[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(amount) ? amount : null;
}

function orderReference(name: string) {
  // Accept an order number with or without '#', never part of another
  // number, a Shopify GID, a price or a hyphenated code.
  const escaped = name.replace(/^#(?=\d+$)/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp("(?:^|#|[^A-Za-z0-9_$/-])" + escaped + "(?![A-Za-z0-9_-])", "i");
}

export async function inspectReefmasCards(input: Reward & {
  orderName: string; createdAt: Date; knownIds: string[];
}): Promise<"clear" | "existing" | "ambiguous"> {
  try {
    if (!validReward(input) || typeof input.orderName !== "string" || !input.orderName.trim() ||
        !(input.createdAt instanceof Date) || !Number.isFinite(input.createdAt.getTime()) ||
        !Array.isArray(input.knownIds) || !input.knownIds.every(id => typeof id === "string" && cardId.test(id)))
      return "ambiguous";

    const known = new Set(input.knownIds);
    const note = reefmasCardNote(input.orderId);
    const reference = orderReference(input.orderName.trim());
    const query = "customer_id:" + customerId.exec(input.customerId)![1];
    const cursors = new Set<string>();
    const seen = new Set<string>();
    let after: string | null = null;
    let ambiguous = false;
    // Never allow an incomplete or unbounded history scan to authorize issuance.
    while (cursors.size < 10) {
      if (getShopifyShopDomain().toLowerCase() !== coralsShop) throw new Error();
      const result: HistoryResult = await shopifyGraphql(historyQuery, { query, after });
      const page = result.data?.giftCards;
      if (!validShop(result.data?.shop) || !Array.isArray(page?.nodes) ||
          typeof page.pageInfo?.hasNextPage !== "boolean") throw new Error();
      for (const card of page.nodes) {
        const amount = cents(card.initialValue);
        const created = Date.parse(card.createdAt);
        if (typeof card.id !== "string" || !cardId.test(card.id) || seen.has(card.id) ||
            card.customer?.id !== input.customerId || amount === null ||
            (card.order !== null && (typeof card.order?.id !== "string" || !orderId.test(card.order.id))) ||
            (card.note !== null && typeof card.note !== "string") ||
            typeof card.createdAt !== "string" || !/^\d{4}-\d\d-\d\dT/.test(card.createdAt) ||
            !Number.isFinite(created)) throw new Error();
        seen.add(card.id);
        // Also block older notes with a suffix after the order ID. Require the
        // delimiter so that order 101 never matches order 1010.
        if (card.note === note || card.note?.startsWith(note + " | ") || reference.test(card.note ?? "")) {
          if (amount === input.amountCents) return "existing";
          ambiguous = true;
        }
        // An order-linked card was purchased. An untracked, manually issued
        // tier amount can be a duplicate even without a note or after a refund.
        if (!known.has(card.id) && card.order === null && created >= input.createdAt.getTime() &&
            (amount === 5000 || amount === 10000)) ambiguous = true;
      }
      if (!page.pageInfo.hasNextPage) return ambiguous ? "ambiguous" : "clear";
      const next = page.pageInfo.endCursor;
      if (!page.nodes.length || typeof next !== "string" || !next.trim() || cursors.has(next)) throw new Error();
      cursors.add(next);
      after = next;
    }
    throw new Error();
  } catch {
    throw new Error("Could not verify Shopify gift card history.");
  }
}

export async function readReefmasCard(input: Reward & {
  giftCardId: string; lastCharacters: string;
}): Promise<ReefmasTemplate | false> {
  try {
    if (!validReward(input) || typeof input.giftCardId !== "string" || !cardId.test(input.giftCardId) ||
        typeof input.lastCharacters !== "string" || !/^[A-Z0-9]{4}$/.test(input.lastCharacters)) return false;
    if (getShopifyShopDomain().toLowerCase() !== coralsShop) throw new Error();
    const result = await shopifyGraphql<{ data?: { shop: Shop; giftCard: CardDetails | null } }>(
      checkQuery, { id: input.giftCardId },
    );
    const card = result.data?.giftCard;
    if (!validShop(result.data?.shop) || card === undefined) throw new Error();
    // Native delivery must still target the intended customer alone.
    if (!card || (card.templateSuffix !== rewardTemplate && card.templateSuffix !== shoppingTemplate)) return false;
    const valid = card.id === input.giftCardId && card.customer?.id === input.customerId &&
      card.recipientAttributes === null && card.order === null && card.enabled === true && card.expiresOn === null &&
      card.note === reefmasCardNote(input.orderId) && typeof card.lastCharacters === "string" &&
      card.lastCharacters.toUpperCase() === input.lastCharacters && cents(card.initialValue) === input.amountCents &&
      cents(card.balance) === input.amountCents;
    return valid ? card.templateSuffix : false;
  } catch {
    throw new Error("Could not verify the Shopify gift card.");
  }
}
