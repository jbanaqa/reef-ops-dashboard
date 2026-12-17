import type { Metadata } from "next";
import { headers } from "next/headers";
import { checkCartRecovery, recoveryConfig, RecoveryUnavailable, waitSeconds } from "@/lib/cart-recovery";
import { isDashboardRequestAuthorized } from "@/lib/dashboard-request-auth";
import { RefreshPanel } from "./RefreshPanel";
import "./recovery.css";

export const metadata: Metadata = { title: "Cart recovery | Reef Ops", robots: { index: false } };

export default async function CartRecoveryPage() {
  if (!isDashboardRequestAuthorized({ headers: await headers() }, { allowDisabled: false })) {
    return <p>Sign in to Reef Ops to continue.</p>;
  }
  let previous: string | null = null;
  let themeId = "";
  let issue = "";
  const config = recoveryConfig();
  if (config) {
    try {
      ({ previous, themeId } = await checkCartRecovery(config));
    } catch (error) {
      issue = error instanceof RecoveryUnavailable ? error.message : "Could not check Shopify. Reload this page to try again.";
    }
  }
  return (
    <div className="page-stack cart-recovery">
      <header>
        <h1 className="page-title">Cart recovery</h1>
        <p className="page-description">Use this when an open tab still shows an old cart after a storefront fix.</p>
      </header>
      {config ? (
        <RefreshPanel key={config.mode + themeId} themeId={themeId} mode={config.mode} credentialLabel={config.credentialLabel}
          previous={previous} issue={issue} remaining={waitSeconds(previous)} />
      ) : (
        <section className="card card-padded">
          <h2 className="card-title">Cart recovery is disabled</h2>
          <p className="card-description">Check the dashboard settings. Enable automatic live theme detection or select one preview theme on the server.</p>
        </section>
      )}
    </div>
  );
}
