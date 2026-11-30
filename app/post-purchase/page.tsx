import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { isDashboardRequestAuthorized } from "@/lib/dashboard-request-auth";
import { readPostPurchaseConfigs } from "@/lib/post-purchase/offers";
import { readPostPurchaseSettings, setPostPurchasePaused } from "@/lib/post-purchase/settings";
import PostPurchaseWorkspace, {
  type PostPurchaseShop,
  type UpdatePostPurchaseResult,
} from "./PostPurchaseWorkspace";

export const metadata = { title: "Post-purchase offers | Reef Ops" };

const stores = [
  {
    shop: "corals-anonymous.myshopify.com",
    name: "Corals Anonymous",
    shopifyUrl: "https://admin.shopify.com/store/corals-anonymous/settings/checkout",
  },
  {
    shop: "macroalgaefarms.myshopify.com",
    name: "Macroalgae Farms",
    shopifyUrl: "https://admin.shopify.com/store/macroalgaefarms/settings/checkout",
  },
] as const;

async function updateOffers(input: { shop: string; paused: boolean }): Promise<UpdatePostPurchaseResult> {
  "use server";
  const request = { headers: await headers() };
  if (!isDashboardRequestAuthorized(request, { allowDisabled: false })) {
    return { ok: false, error: "Sign in to Reef Ops to change offer settings." };
  }
  if (!input || typeof input.paused !== "boolean" || !stores.some(store => store.shop === input.shop) ||
      !readPostPurchaseConfigs(process.env).some(config => config.shopDomain === input.shop)) {
    return { ok: false, error: "This store’s offer controls are unavailable." };
  }
  try {
    const { paused } = await setPostPurchasePaused(input.shop, input.paused);
    revalidatePath("/post-purchase");
    return { ok: true, paused };
  } catch {
    return { ok: false, error: "Reef Ops couldn’t save this setting. Try again." };
  }
}

export default async function PostPurchasePage() {
  const configured = new Set(readPostPurchaseConfigs(process.env).map(config => config.shopDomain));
  const canManage = isDashboardRequestAuthorized({ headers: await headers() }, { allowDisabled: false });
  const shops = await Promise.all(stores.map(async (store): Promise<PostPurchaseShop> => {
    if (!configured.has(store.shop)) {
      return { ...store, status: "unavailable", statusDetail: "Reef Ops offers are unavailable for this store." };
    }
    try {
      const { paused } = await readPostPurchaseSettings(store.shop);
      return { ...store, status: paused ? "paused" : "active" };
    } catch {
      return { ...store, status: "unavailable", statusDetail: "Couldn’t read this store’s offer settings. Reload to try again." };
    }
  }));
  return <PostPurchaseWorkspace shops={shops} canManage={canManage} updateOffers={updateOffers} />;
}
