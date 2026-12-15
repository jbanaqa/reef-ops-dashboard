"use client";

import { useEffect, useState } from "react";
import { ArrowUpRight, CircleAlert, Clock3, Gift, RefreshCw, Search } from "lucide-react";
import type { ReefmasReport, ReefmasRow, ReefmasRules } from "@/lib/reefmas/types";
import { useMarketingBrand, useMarketingRequest } from "./MarketingBrand";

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
  pending: "Email request pending",
  sending: "Requesting email from Shopify",
  accepted: "Shopify accepted the email request",
  uncertain: "Email request unconfirmed. Check Shopify.",
};
const qualified = (row: ReefmasRow) => row.status === "eligible";
const issued = (row: ReefmasRow) => row.issuance === "issued";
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
        {emails > 0 && <> · {count(emails)} unconfirmed email {emails === 1 ? "request" : "requests"}</>}</small></article>
  </div>;
}

function Order({ row }: { row: ReefmasRow }) {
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
      {issued(row) && row.lastCharacters && /^[A-Z0-9]{4}$/.test(row.lastCharacters) &&
        <small className="rr-mask">•••• {row.lastCharacters}</small>}
      {issued(row) && row.issuedAt && <small><Timestamp value={row.issuedAt} /></small>}
      {row.label && <small>Ref <code>{row.label}</code></small>}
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
    [row.orderName, row.firstName, row.email, row.label].some(field => field?.toLowerCase().includes(search)))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return <section className="rr-orders" aria-label="Reefmas orders">
    <div className="rr-filters">
      <h2>Orders <span role="status">{count(matches.length)} of {count(report.rows.length)}</span></h2>
      <label className="rr-search">
        <Search size={16} aria-hidden="true" />
        <input type="search" aria-label="Search by order, name, email or reference" placeholder="Order, name, email or reference"
          value={query} onChange={event => setQuery(event.target.value)} />
      </label>
      <select value={filter} aria-label="Filter orders by status" onChange={event => setFilter(event.target.value)}>
        {Object.keys(filters).map(name => <option key={name}>{name}</option>)}
      </select>
    </div>
    {matches.length > 0 ? <>
      <p className="rr-note">Refs are internal. Customers redeem cards with their private Shopify code.
        {report.rows.some(row => row.notification === "accepted") && " Shopify confirms email requests. Delivery is unverified."}</p>
      <table aria-label="Reefmas order details">
        <thead><tr>{["Order", "Customer", "Eligible subtotal", "Tier", "Qualification", "Gift card"].map(name => <th key={name} scope="col">{name}</th>)}</tr></thead>
        <tbody>{matches.map(row => <Order key={row.orderId} row={row} />)}</tbody>
      </table>
    </> : <p className="rr-empty">{report.rows.length ? "No orders match these filters."
      : report.pendingSync || !report.lastSyncAt ? "Waiting for Shopify order data." : "No relevant orders in this period."}</p>}
  </section>;
}

function Report() {
  const request = useMarketingRequest();
  const [report, setReport] = useState<ReefmasReport>();
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    request<ReefmasReport>("/api/marketing/reefmas-rewards").then(data => {
      if (active) setReport(data);
    }).catch((error: unknown) => {
      if (active) setError(error instanceof Error && !(error instanceof SyntaxError) ? error.message : "Couldn’t load Reefmas rewards. Refresh to try again.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [request, refresh]);

  return <section className="marketing rr-workspace">
    <header className="mk-header">
      <div className="mk-page-heading">
        <h1>Reefmas rewards</h1>
        {report && <span className={"mk-status " + (report.mode === "live" ? "live" : "rr-simulation")}>
          {report.mode === "live" ? "Live" : "Simulation · Issuing off"}
        </span>}
      </div>
      <button type="button" aria-label={loading ? "Loading…" : "Refresh"} disabled={loading}
        onClick={() => { setLoading(true); setError(""); setRefresh(n => n + 1); }}>
        <RefreshCw size={15} aria-hidden="true" /><span>{loading ? "Loading…" : "Refresh"}</span>
      </button>
    </header>
    {error && <div role="alert" className="mk-alert">{error}{report && " Showing the last available report."}</div>}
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
          <p>Reef Ops uses the merchandise subtotal after all discounts. Fees, shipping, tax, protection and gift card purchases don’t count.
            Orders become ready five minutes after full payment. Only Shopify-confirmed cards count as issued.</p>
        </details>
      </div>
      <Orders report={report} />
    </>}
  </section>;
}

export default function ReefmasRewards() {
  const { brand } = useMarketingBrand();
  if (brand.id !== "corals-anonymous") {
    return <section className="marketing mk-panel"><h2>Corals Anonymous only</h2>
      <p>Switch to Corals Anonymous to view Reefmas rewards.</p></section>;
  }
  return <Report />;
}
