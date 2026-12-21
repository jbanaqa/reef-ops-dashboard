import { shop, type Tx } from "./store";

// A shop-scoped freeze includes messages discovered late by Shopify sync.
// Disabling the cutoff never releases a previously held message.
export async function emailBacklogCutoff(tx: Tx) {
  const hold = await tx.marketingResource.findUnique({
    where: { shop_kind_key: { shop: shop(), kind: "SYSTEM", key: "hold-dec17-shopify-backlog" } },
    select: { enabled: true, data: true },
  });
  if (!hold?.enabled) return null;
  const value = (hold.data as { cutoff?: unknown } | null)?.cutoff;
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value)))
    throw new Error("The email hold cutoff needs review");
  return new Date(value);
}
