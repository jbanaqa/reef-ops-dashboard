"use client";

import { useEffect, useState } from "react";
import { ArrowUpRight, CircleAlert, Clock3, Gift, RefreshCw, Search } from "lucide-react";
import type { ReefmasReport, ReefmasRow, ReefmasRules } from "@/lib/reefmas/types";
import "./reefmas-rewards.css";

const zone = "America/Los_Angeles";
const day = new Intl.DateTimeFormat("en-US", { timeZone: zone, dateStyle: "medium" });
const time = new Intl.DateTimeFormat("en-US", { timeZone: zone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const clock = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", timeStyle: "medium" });
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const money = (cents: number) => dollars.format(cents / 100).replace(/\.00$/, "");
const count = (n: number) => n.toLocaleString("en-US");

function windowLabel({ startsAt, endsAt }: ReefmasRules) {
  const start = new Date(startsAt), end = new Date(endsAt);
  const midnight = (d: Date) => clock.format(d) === "00:00:00" && d.getMilliseconds() === 0;
  // The API's end instant is exclusive. Midnight on Dec 26 means through Dec 25.
  const last = new Date(end.getTime() - 1);
  if (midnight(start) && midnight(end)) return day.formatRange(start, last);
  const from = midnight(start) ? day.format(start) : time.format(start);
  return from + (midnight(end) ? " through " + day.format(last) : " until " + time.format(end));
}

function Timestamp({ value }: { value: string }) {
  if (!Number.isFinite(Date.parse(value))) return <>Date unavailable</>;
  return <time dateTime={value}>{time.format(new Date(value))} PT</time>;
}

const statusName = { eligible: "Qualified", waiting: "Waiting", review: "Needs review", excluded: "Excluded" };
const issuanceName = { none: "Not issued", issuing: "Issuing", issued: "Issued", uncertain: "Unconfirmed" };
const notificationName = {
  none: "No email requested",
  shopify: "Email handled by Shopify",
  accepted: "Shopify accepted the email request",
  uncertain: "Email status unknown",
};
const qualified = (row: ReefmasRow) => row.status === "eligible";
const issued = (row: ReefmasRow) => row.issuance === "issued";
const cardEnding = (row: ReefmasRow) => issued(row) && typeof row.lastCharacters === "string" &&
  /^[A-Z0-9]{4}$/.test(row.lastCharacters) ? row.lastCharacters : null;
const changed = (row: ReefmasRow) => issued(row) && row.rewardCents !== row.issuedCents;
const review = (row: ReefmasRow) => row.status === "review" || row.issuance === "uncertain" ||
  row.notification === "uncertain" || changed(row) || (issued(row) && !qualified(row));
const filters: Record<string, (row: ReefmasRow) => boolean> = {
  "All orders": () => true, "Qualified": qualified, "Issued": issued, "Needs review": review,
  "Waiting": row => row.status === "waiting", "Excluded": row => row.status === "excluded",
  "Not issued": row => row.issuance === "none", "Issuing": row => row.issuance === "issuing",
};

function Totals({ rows }: { rows: ReefmasRow[] }) {
  // A previously issued card remains issued even if a refund changes eligibility.
  const eligible = rows.filter(qualified), cards = rows.filter(issued);
  const eligibleValue = eligible.reduce((total, row) => total + row.rewardCents, 0);
  const issuedValue = cards.reduce((total, row) => total + row.issuedCents, 0);
  const uncertain = rows.filter(row => row.issuance === "uncertain").length;
  const emails = rows.filter(row => row.notification === "uncertain").length;
  return <div className="rr-totals" role="group" aria-label="All orders in the promotion">
    <article><span>Qualified orders</span><strong>{count(eligible.length)}</strong>
      <small>{money(eligibleValue)} in rewards, including those already issued</small></article>
    <article><span>Cards issued</span><strong>{count(cards.length)}</strong>
      <small>{money(issuedValue)} issued in Shopify</small></article>
    <article><span>Needs review</span><strong>{count(rows.filter(review).length)}</strong>
      <small>{count(uncertain)} unconfirmed {uncertain === 1 ? "card" : "cards"}
        {emails > 0 && <> · {count(emails)} {emails === 1 ? "email" : "emails"} to check</>}</small></article>
  </div>;
}

function Order({ row }: { row: ReefmasRow }) {
  const ending = cardEnding(row);
  return <tr>
    <td className="rr-order">
      <a href={row.orderUrl} target="_blank" rel="noopener noreferrer" aria-label={"Shopify order " + row.orderName}>
        {row.orderName}<ArrowUpRight size={14} aria-hidden="true" />
      </a>
      <small><Timestamp value={row.createdAt} /></small>
      {row.paidAt && <small>Paid <Timestamp value={row.paidAt} /></small>}
    </td>
    <td className="rr-customer">
      <strong>{row.firstName || "Name unavailable"}</strong>
      <small>{row.email || "No email on order"}</small>
    </td>
    <td data-label="Eligible subtotal">{money(row.subtotalCents)}</td>
    <td data-label="Tier">{row.rewardCents > 0 ? money(row.rewardCents) : "—"}</td>
    <td className="rr-result">
      <span className="rr-tag" data-tone={row.status}>{statusName[row.status]}</span>
      {review(row) && row.status !== "review" && <span className="rr-tag" data-tone="review">Needs review</span>}
      {row.reason && !qualified(row) && <small>{row.reason}</small>}
      {row.readyAt && row.paidAt && row.status === "waiting" && <small>Ready <Timestamp value={row.readyAt} /></small>}
    </td>
    <td className="rr-card">
      <span className="rr-tag" data-tone={row.issuance}>{issuanceName[row.issuance]}{issued(row) && " · " + money(row.issuedCents)}</span>
      {ending && <small className="rr-mask">•••• {ending}</small>}
      {issued(row) && row.issuedAt && <small><Timestamp value={row.issuedAt} /></small>}
      {issued(row) && <small className="rr-notification" data-tone={row.notification}>
        {notificationName[row.notification]}
        {row.notification === "accepted" && row.notifiedAt && <> <Timestamp value={row.notifiedAt} /></>}
      </small>}
      {changed(row) && row.status !== "review" && <small>The current order no longer matches the issued card.</small>}
      {row.issuance === "uncertain" && <small>Check the card in Shopify.</small>}
    </td>
  </tr>;
}

function Orders({ report }: { report: ReefmasReport }) {
  const [filter, setFilter] = useState("All orders");
  const [query, setQuery] = useState("");
  const search = query.trim().toLowerCase();
  const matches = report.rows.filter(row => filters[filter](row) &&
    [row.orderName, row.firstName, row.email, cardEnding(row)].some(field => field?.toLowerCase().includes(search)))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return <section className="rr-orders" aria-label="Reefmas orders">
    <div className="rr-filters">
      <h2>Orders <span role="status">{count(matches.length)} of {count(report.rows.length)}</span></h2>
      <label className="rr-search">
        <Search size={16} aria-hidden="true" />
        <input type="search" aria-label="Search by order, name, email or last 4 gift card characters" placeholder="Order, name, email or last 4"
          value={query} onChange={event => setQuery(event.target.value)} />
      </label>
      <select value={filter} aria-label="Filter orders by status" onChange={event => setFilter(event.target.value)}>
        {Object.keys(filters).map(name => <option key={name}>{name}</option>)}
      </select>
    </div>
    {matches.length > 0 ? <>
      {matches.some(row => row.notification === "shopify" || row.notification === "accepted") &&
        <p className="rr-note">Shopify handles gift card emails. Reef Ops can’t verify inbox delivery.</p>}
      <table aria-label="Reefmas order details">
        <thead><tr>{["Order", "Customer", "Eligible subtotal", "Tier", "Qualification", "Gift card"].map(name => <th key={name} scope="col">{name}</th>)}</tr></thead>
        <tbody>{matches.map(row => <Order key={row.orderId} row={row} />)}</tbody>
      </table>
    </> : <p className="rr-empty">{report.rows.length ? "No orders match these filters."
      : report.pendingSync || !report.lastSyncAt ? "Waiting for Shopify order data." : "No relevant orders in this period."}</p>}
  </section>;
}

async function loadReport(signal: AbortSignal): Promise<ReefmasReport> {
  const response = await fetch("/api/marketing/reefmas-rewards?brand=corals-anonymous", { cache: "no-store", signal });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Couldn’t load Reefmas rewards.");
  return data;
}

export default function ReefmasRewards() {
  const [report, setReport] = useState<ReefmasReport>();
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    loadReport(signal).then(data => {
      if (!signal.aborted) setReport(data);
    }).catch((error: unknown) => {
      if (!signal.aborted) setError(error instanceof Error && !(error instanceof SyntaxError) ? error.message : "Couldn’t load Reefmas rewards. Refresh to try again.");
    }).finally(() => {
      if (!signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [refresh]);

  return <section className="rr-workspace">
    <p className="page-header-eyebrow">Corals Anonymous · Shopify gift cards</p>
    <header className="rr-header">
      <div className="rr-heading">
        <h1 className="page-title">Reefmas rewards</h1>
        {report && <span className={"rr-status " + (report.mode === "live" ? "rr-live" : "rr-simulation")}>
          {report.mode === "live" ? "Live" : "Simulation · Issuing off"}
        </span>}
      </div>
      <button type="button" className="button button-secondary" aria-label={loading ? "Loading…" : "Refresh"} disabled={loading}
        onClick={() => { setLoading(true); setError(""); setRefresh(n => n + 1); }}>
        <RefreshCw size={15} aria-hidden="true" /><span>{loading ? "Loading…" : "Refresh"}</span>
      </button>
    </header>
    {error && <div role="alert" className="rr-error">{error}{report && " Showing the last available report."}</div>}
    {report && <>
      <div className="rr-period">
        <span>{report.windowConfirmed ? "Tracking " + windowLabel(report.rules) + " · Pacific time" : "Tracking starts with the first Shopify scan"}</span>
        <span><Clock3 size={14} aria-hidden="true" />
          {report.pendingSync && "Sync pending · "}
          {report.lastSyncAt ? <>Last sync <Timestamp value={report.lastSyncAt} /></> : "No sync yet"}
        </span>
      </div>
      {report.mode === "simulation" && <p className="rr-note">Tracking new orders only. No gift cards or emails are being sent.</p>}
      {report.liveFrom && <p className="rr-note">Automatic issuance began <Timestamp value={report.liveFrom} />. Earlier orders require separate review.</p>}
      {report.warning && <p className="rr-warning" role="alert"><CircleAlert size={17} aria-hidden="true" />{report.warning}</p>}
      <div className="rr-summary">
        <Totals rows={report.rows} />
        <details className="rr-rules">
          <summary><Gift size={16} aria-hidden="true" /><span>$500+ earns $50 · $1,000+ earns $100</span><strong>How orders qualify</strong></summary>
          <p>{report.rules.cartTiersFrom ? <>
            From <Timestamp value={report.rules.cartTiersFrom} />, the final cart’s merchandise subtotal sets the reward.
            Checkout codes don’t lower it. Earlier orders use the subtotal after all discounts.
          </> : "Reef Ops uses the merchandise subtotal after all discounts."}{" "}
            Fees, shipping, tax, protection and gift card purchases don’t count.
            Orders become ready five minutes after full payment. Shopify emails the gift card to the customer when it’s issued.</p>
        </details>
      </div>
      <Orders report={report} />
    </>}
  </section>;
}
