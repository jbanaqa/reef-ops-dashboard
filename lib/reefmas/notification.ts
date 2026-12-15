import { getShopifyShopDomain, shopifyGraphql } from "../shopify";
import { readReefmasAccess } from "./gift-card";
import { automationEnabled, coralsShop, rewardTemplate } from "./program";

// Shopify owns the private gift-card page and its code. This transport requests
// the store's customer gift-card notification, never a bulk marketing message.
const notifyMutation = `mutation ReefmasGiftCardNotification($id: ID!) {
  giftCardSendNotificationToCustomer(id: $id) {
    giftCard { id customer { id } }
    userErrors { field }
  }
}`;

type Response = {
  data?: { giftCardSendNotificationToCustomer?: {
    giftCard?: { id: string; customer?: { id: string } | null } | null;
    userErrors?: unknown[];
  } };
};

const removeShoppingMutation = `mutation ReefmasGiftCardRemoveShopping($id: ID!, $input: GiftCardUpdateInput!) {
  giftCardUpdate(id: $id, input: $input) {
    giftCard { id templateSuffix customer { id } }
    userErrors { field }
  }
}`;

type UpdateResponse = {
  data?: { giftCardUpdate?: {
    giftCard?: { id: string; templateSuffix: string | null; customer?: { id: string } | null } | null;
    userErrors?: unknown[];
  } };
};

type ShoppingCheck = {
  allowed: () => Promise<boolean>;
  verifyDowngrade: () => Promise<boolean>;
};

function available() {
  return automationEnabled() && getShopifyShopDomain().toLowerCase() === coralsShop;
}

export async function requestReefmasNotification(
  giftCardId: string, customerId: string, shopping: ShoppingCheck | null,
): Promise<boolean | "retry" | "review"> {
  try {
    if (!/^gid:\/\/shopify\/GiftCard\/[1-9]\d*$/.test(giftCardId) ||
        !/^gid:\/\/shopify\/Customer\/[1-9]\d*$/.test(customerId)) return "review";
    if (!available() || !(await readReefmasAccess()).canIssue) return "retry";
    if (shopping && !(await shopping.allowed())) {
      // The only edit permitted here is removal of the optional shopping CTA.
      // Do not change the customer, balance, code or other card attributes.
      if (!available()) return "retry";
      const { data } = await shopifyGraphql<UpdateResponse>(removeShoppingMutation, {
        id: giftCardId, input: { templateSuffix: rewardTemplate },
      });
      const update = data?.giftCardUpdate;
      if (!Array.isArray(update?.userErrors) || update.userErrors.length ||
          update.giftCard?.id !== giftCardId || update.giftCard.customer?.id !== customerId ||
          update.giftCard.templateSuffix !== rewardTemplate || !(await shopping.verifyDowngrade())) return "review";
    }
    if (!available()) return "retry";
  } catch {
    // No email was requested. Re-read the card and owner on the next tick.
    return "retry";
  }

  try {
    const { data } = await shopifyGraphql<Response>(notifyMutation, { id: giftCardId });
    const result = data?.giftCardSendNotificationToCustomer;
    return Array.isArray(result?.userErrors) && !result.userErrors.length &&
      result.giftCard?.id === giftCardId && result.giftCard.customer?.id === customerId;
  } catch {
    // A failed response doesn't prove the notification wasn't accepted.
    return false;
  }
}
