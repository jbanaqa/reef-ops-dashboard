"use client";

import { startTransition, useActionState, useId } from "react";
import styles from "./post-purchase.module.css";

export type PostPurchaseShop = {
  shop: string;
  name: string;
  status: "active" | "paused" | "unavailable";
  statusDetail?: string;
  shopifyUrl?: string;
  shopifyAppUrl?: string;
};

export type UpdatePostPurchaseResult = { ok: true; paused: boolean } | { ok: false; error: string };
export type UpdatePostPurchaseAction = (input: { shop: string; paused: boolean }) => Promise<UpdatePostPurchaseResult>;

const statusText = { active: "Offers on", paused: "Paused", unavailable: "Unavailable" };

type StoreState = { confirmedPaused?: boolean; notice?: string; error?: string };

function StoreControl({ shop, canManage, updateOffers }: {
  shop: PostPurchaseShop;
  canManage: boolean;
  updateOffers: UpdatePostPurchaseAction;
}) {
  const titleId = useId();
  const [state, changeStatus, pending] = useActionState(async (previous: StoreState, paused: boolean): Promise<StoreState> => {
    try {
      const result = await updateOffers({ shop: shop.shop, paused });
      if (result.ok) {
        return {
          confirmedPaused: result.paused,
          notice: result.paused ? `${shop.name} offers paused.` : `${shop.name} offers resumed.`,
        };
      }
      return { confirmedPaused: previous.confirmedPaused, error: result.error };
    } catch {
      return { confirmedPaused: previous.confirmedPaused, error: "Couldn’t verify the change. Reload the page to check this store’s status." };
    }
  }, {});

  const status = shop.status === "unavailable" || state.confirmedPaused === undefined
    ? shop.status
    : state.confirmedPaused ? "paused" : "active";
  const showControl = canManage && status !== "unavailable";
  const actionLabel = pending ? "Saving…" : status === "active" ? "Pause offers" : "Resume offers";

  return (
    <article className={`card ${styles.store}`} aria-labelledby={titleId}>
      <header className={styles.storeHeading}>
        <h2 id={titleId}>{shop.name}</h2>
        <span className={`badge ${styles.status}`} data-status={status}>{statusText[status]}</span>
      </header>
      {shop.statusDetail && <p className={styles.storeDetail}>{shop.statusDetail}</p>}
      {(showControl || shop.shopifyUrl || shop.shopifyAppUrl) && (
        <div className={styles.actions}>
          {showControl && (
            <button
              type="button"
              className={`button button-${status === "paused" ? "primary" : "secondary"}`}
              aria-label={`${actionLabel} for ${shop.name}`}
              disabled={pending}
              onClick={() => startTransition(() => changeStatus(status === "active"))}
            >
              {actionLabel}
            </button>
          )}
          {shop.shopifyAppUrl && (
            <a className={styles.shopifyLink} href={shop.shopifyAppUrl} target="_blank" rel="noreferrer">
              View revenue in Shopify<span className="sr-only"> for {shop.name} (opens in a new tab)</span>
            </a>
          )}
          {shop.shopifyUrl && (
            <a
              className={styles.shopifyLink}
              href={shop.shopifyUrl}
              target="_blank"
              rel="noreferrer"
              aria-label={`Shopify checkout settings for ${shop.name} (opens in a new tab)`}
            >
              Shopify checkout settings
            </a>
          )}
        </div>
      )}
      {canManage && <p role="status" className={styles.notice}>{!pending && state.notice}</p>}
      {canManage && !pending && state.error && <p role="alert" className={styles.error}>{state.error}</p>}
    </article>
  );
}

interface PostPurchaseWorkspaceProps {
  shops: readonly PostPurchaseShop[];
  canManage: boolean;
  updateOffers: UpdatePostPurchaseAction;
  signOut?: () => Promise<void>;
}

export default function PostPurchaseWorkspace({ shops, canManage, updateOffers, signOut }: PostPurchaseWorkspaceProps) {
  return (
    <div className={`page-stack ${styles.workspace}`}>
      <header className="page-header">
        <h1 className="page-title">Post-purchase offers</h1>
        <p className="page-description">
          Pause or resume Reef Ops offers by store. Pausing stops new offers. Shoppers who already see an offer can still complete it.
        </p>
        {!canManage && <a className={styles.shopifyLink} href="/post-purchase?controls=1">Manage Reef Ops offer controls</a>}
        {signOut && (
          <form action={signOut}>
            <button type="submit" className="button button-secondary">Sign out</button>
          </form>
        )}
      </header>

      <section className={styles.stores} aria-label="Store controls">
        {shops.map(shop => <StoreControl key={shop.shop} shop={shop} canManage={canManage} updateOffers={updateOffers} />)}
      </section>

      <section className={`card ${styles.rules}`} aria-labelledby="post-purchase-rules">
        <h2 id="post-purchase-rules" className="card-title">How offers work</h2>
        <dl>
          <div>
            <dt>Order history</dt>
            <dd>Reef Ops ranks products customers bought together in the last 90 days at each store.</dd>
          </div>
          <div>
            <dt>Offer selection</dt>
            <dd>Up to two in-stock products the shopper didn’t already buy. Options under US$30 come first, with higher-priced options filling any remaining spots.</dd>
          </div>
          <div>
            <dt>Payment</dt>
            <dd>Shopify calculates the total before payment and adds purchased items to the original order.</dd>
          </div>
        </dl>
      </section>
    </div>
  );
}
