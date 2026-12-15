import { getShopifyShopDomain, shopifyGraphql } from "../shopify";
import { readReefmasAccess } from "./gift-card";
import { automationEnabled, coralsShop } from "./program";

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

export async function requestReefmasNotification(giftCardId: string, customerId: string) {
  try {
    if (!automationEnabled() || getShopifyShopDomain().toLowerCase() !== coralsShop ||
        !/^gid:\/\/shopify\/GiftCard\/[1-9]\d*$/.test(giftCardId) ||
        !/^gid:\/\/shopify\/Customer\/[1-9]\d*$/.test(customerId) ||
        !(await readReefmasAccess()).canIssue || !automationEnabled()) return false;
    const { data } = await shopifyGraphql<Response>(notifyMutation, { id: giftCardId });
    const result = data?.giftCardSendNotificationToCustomer;
    return Array.isArray(result?.userErrors) && !result.userErrors.length &&
      result.giftCard?.id === giftCardId && result.giftCard.customer?.id === customerId;
  } catch {
    // A failed response doesn't prove the notification wasn't accepted.
    return false;
  }
}
