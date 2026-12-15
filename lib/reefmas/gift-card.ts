import { getShopifyShopDomain, shopifyGraphql } from "../shopify";
import { automationEnabled, coralsShop } from "./program";

export type ReefmasAccess = {
  canIssue: boolean;
  canRead: boolean;
  shop: string;
  currency: string;
};

export type ReefmasCardRequest = {
  orderId: string;
  customerId: string;
  label: string;
  amountCents: 5000 | 10000;
  code: string;
};

export type ReefmasCardConfirmation = {
  giftCardId: string;
  customerId: string;
  currency: string;
  amountCents: number;
  lastCharacters: string;
};

const accessQuery = `query ReefmasGiftCardAccess {
  shop { myshopifyDomain currencyCode }
  currentAppInstallation { accessScopes { handle } }
}`;

type AccessResponse = {
  data?: {
    shop?: { myshopifyDomain: string; currencyCode: string };
    currentAppInstallation?: { accessScopes: { handle: string }[] };
  };
};

// Report the installed app's capabilities even in simulation. Do not cache
// scope results or rely on the permissions requested in app configuration.
export async function readReefmasAccess(): Promise<ReefmasAccess> {
  try {
    if (getShopifyShopDomain().toLowerCase() !== coralsShop)
      return { canIssue: false, canRead: false, shop: "", currency: "" };
    const { data } = await shopifyGraphql<AccessResponse>(accessQuery);
    const shop = data?.shop?.myshopifyDomain?.toLowerCase();
    const currency = data?.shop?.currencyCode;
    const granted = data?.currentAppInstallation?.accessScopes;
    if (!shop || !/^[a-z0-9-]+\.myshopify\.com$/.test(shop) ||
        !currency || !/^[A-Z]{3}$/.test(currency) || !Array.isArray(granted)) throw new Error();
    const scopes = new Set(granted.map(scope => scope.handle));
    const correctStore = shop === coralsShop && currency === "USD";
    // GiftCardCreateInput.customerId specifically requires write_customers.
    const canIssue = correctStore && scopes.has("write_gift_cards") && scopes.has("write_customers");
    const canRead = correctStore && (scopes.has("read_gift_cards") || scopes.has("write_gift_cards"));
    return { canIssue, canRead, shop, currency };
  } catch {
    throw new Error("Could not verify Shopify gift card access.");
  }
}

// Never select giftCardCode. The full redemption code is a transient input.
const createMutation = `mutation ReefmasGiftCardCreate($input: GiftCardCreateInput!) {
  giftCardCreate(input: $input) {
    giftCard {
      id
      initialValue { amount currencyCode }
      customer { id }
      enabled
      expiresOn
      note
      lastCharacters
    }
    userErrors { field }
  }
}`;

type CreateResponse = {
  data?: {
    giftCardCreate?: {
      userErrors: { field: string[] | null }[];
      giftCard: {
        id: string;
        initialValue: { amount: string; currencyCode: string };
        customer: { id: string } | null;
        enabled: boolean;
        expiresOn: string | null;
        note: string | null;
        lastCharacters: string;
      } | null;
    };
  };
};

function enabled() {
  return automationEnabled() && getShopifyShopDomain().toLowerCase() === coralsShop;
}

// Only invoke after claiming the order. Never retry an unconfirmed mutation.
// A reported failure may mean Shopify issued the card but its response was lost.
export async function createReefmasCard(request: ReefmasCardRequest): Promise<ReefmasCardConfirmation> {
  try {
    if (!enabled()) throw new Error();
    const { orderId, customerId, label, amountCents, code } = request;
    const tier = String(amountCents / 100);
    if ((amountCents !== 5000 && amountCents !== 10000) ||
        typeof orderId !== "string" || !/^gid:\/\/shopify\/Order\/[1-9]\d*$/.test(orderId) ||
        typeof customerId !== "string" || !/^gid:\/\/shopify\/Customer\/[1-9]\d*$/.test(customerId) ||
        typeof label !== "string" || /^[A-Z]{1,12}(50|100)-\d{3,4}$/.exec(label)?.[1] !== tier ||
        typeof code !== "string" || /^[A-Z]{1,5}(50|100)[A-Z0-9]{12}$/.exec(code)?.[1] !== tier)
      throw new Error();
    if (!(await readReefmasAccess()).canIssue || !enabled()) throw new Error();

    const note = `Reefmas 2026 | ${orderId} | ${label}`;
    // The owner is assigned, without recipientAttributes, notification or expiry.
    const input = { customerId, note, code, initialAmount: { amount: tier + ".00", currencyCode: "USD" } };
    const { data } = await shopifyGraphql<CreateResponse>(createMutation, { input });
    const result = data?.giftCardCreate;
    const card = result?.giftCard;
    const value = card?.initialValue;
    const lastCharacters = code.slice(-4);
    if (!Array.isArray(result?.userErrors) || result.userErrors.length || !card ||
        typeof card.id !== "string" || !/^gid:\/\/shopify\/GiftCard\/[1-9]\d*$/.test(card.id) ||
        card.customer?.id !== customerId || card.enabled !== true || card.expiresOn !== null || card.note !== note ||
        value?.currencyCode !== "USD" || typeof value.amount !== "string" ||
        /^(50|100)(?:\.0+)?$/.exec(value.amount)?.[1] !== tier ||
        card.lastCharacters?.toUpperCase() !== lastCharacters) throw new Error();
    return { giftCardId: card.id, currency: "USD", customerId, amountCents, lastCharacters };
  } catch {
    // Never propagate transport errors, GraphQL messages, rejected fields, or
    // request variables. Even a nested error cause can contain a bearer code.
    throw new Error("Reefmas gift card creation could not be confirmed.");
  }
}
