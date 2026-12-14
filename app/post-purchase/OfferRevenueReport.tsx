"use client";

import { useState } from "react";
import type { OfferRevenueRange, OfferRevenueRangeLimits } from "@/lib/offer-revenue/ranges";
import styles from "./offer-revenue-report.module.css";

type Surface = "checkout" | "post-purchase";
type Revenue = { currency: string; amount: number };
type ReportRow = { surface: Surface; orders: number; items: number; revenue: Revenue[] };

export type OfferRevenueReportStore = {
  name: string;
  status: "ready" | "unavailable";
  updatedAt?: string;
  rows?: ReportRow[];
  checkoutLabel?: string;
  checkoutNote?: string;
  checkoutTrackingAvailable?: boolean;
  postPurchaseNote?: string;
};

const reportDateFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "short",
  day: "numeric",
  year: "numeric",
});

const surfaceLabels = {
  checkout: "Picks for Your Reef",
  "post-purchase": "Post-purchase offers",
} satisfies Record<Surface, string>;
const surfaces: Surface[] = ["checkout", "post-purchase"];
const countFormat = new Intl.NumberFormat("en-US");
const refreshFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});

function formatRevenue({ currency, amount }: Revenue) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency, currencyDisplay: "code" }).format(amount);
}

function OfferRevenueDates({ range, limits, rangeError }: {
  range: OfferRevenueRange;
  limits: OfferRevenueRangeLimits;
  rangeError?: string;
}) {
  const [selected, setSelected] = useState<string>(range.key);
  const allTime = range.key === "all";
  const [from, setFrom] = useState(allTime ? limits.earliest : range.from);
  const [through, setThrough] = useState(allTime ? limits.latest : range.through);
  const displayDates = reportDateFormat.formatRange(new Date(range.from), new Date(range.through));

  return (
    <form action="/post-purchase#offer-revenue-title" method="get" className={styles.dates} aria-label="Offer revenue dates">
      <div className={styles.dateControls}>
        <label className="form-label">
          Date range
          <select className="form-select" name="range" value={selected} onChange={event => setSelected(event.currentTarget.value)}>
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            <option value="90">Last 90 days</option>
            <option value="all">All time</option>
            <option value="custom">Custom range</option>
          </select>
        </label>
        {selected === "custom" && (
          <>
            <label className="form-label">
              From
              <input className="form-input" type="date" name="from" min={limits.earliest} max={through || limits.latest}
                value={from} onChange={event => setFrom(event.currentTarget.value)} required />
            </label>
            <label className="form-label">
              Through
              <input className="form-input" type="date" name="through" min={from || limits.earliest} max={limits.latest}
                value={through} onChange={event => setThrough(event.currentTarget.value)} required />
            </label>
          </>
        )}
        <button type="submit" className="button button-primary">Apply</button>
      </div>
      {rangeError && <p className={styles.dateError} role="alert">{rangeError}</p>}
      <p className={styles.dateSummary} id="offer-revenue-dates">{displayDates} · Pacific time</p>
    </form>
  );
}

export default function OfferRevenueReport({ stores, range, limits, rangeError }: {
  stores: readonly OfferRevenueReportStore[];
  range: OfferRevenueRange;
  limits: OfferRevenueRangeLimits;
  rangeError?: string;
}) {
  return (
    <section className={`card ${styles.report}`} aria-labelledby="offer-revenue-title">
      <header className={styles.header}>
        <h2 id="offer-revenue-title" className="card-title">Offer revenue</h2>
        <p id="offer-revenue-description">
          Shows paid orders and retained offer items. Product revenue is after discounts and line refunds, excluding shipping and tax.
        </p>
      </header>

      <OfferRevenueDates key={`${range.key}:${range.from}:${range.through}`} range={range} limits={limits} rangeError={rangeError} />

      <table className={styles.table} aria-labelledby="offer-revenue-title" aria-describedby="offer-revenue-dates offer-revenue-description">
        <thead>
          <tr>
            <th scope="col">Offer surface</th>
            <th scope="col">Orders</th>
            <th scope="col">Items</th>
            <th scope="col">Product revenue</th>
          </tr>
        </thead>
        {stores.map(store => {
          const refreshed = store.updatedAt ? new Date(store.updatedAt) : undefined;
          return (
            <tbody key={store.name}>
              <tr>
                <th scope="rowgroup" colSpan={4} className={styles.storeHeading}>
                  <div>
                    <strong>{store.name}</strong>
                    {refreshed && Number.isFinite(refreshed.getTime()) && (
                      <span className={styles.refreshed}>Refreshed <time dateTime={refreshed.toISOString()}>{refreshFormat.format(refreshed)}</time></span>
                    )}
                  </div>
                </th>
              </tr>
              {surfaces.map(surface => {
                const canReport = surface !== "checkout" || store.checkoutTrackingAvailable !== false;
                const row = canReport && store.status === "ready" && store.rows?.find(candidate => candidate.surface === surface);
                const note = surface === "checkout" ? store.checkoutNote : store.postPurchaseNote;
                return (
                  <tr key={surface}>
                    <th scope="row">
                      {surface === "checkout" ? store.checkoutLabel ?? surfaceLabels[surface] : surfaceLabels[surface]}
                      {note && <small className={styles.coverage}>{note}</small>}
                    </th>
                    {row ? (
                      <>
                        <td><span className={styles.mobileLabel} aria-hidden="true">Orders</span>{countFormat.format(row.orders)}</td>
                        <td><span className={styles.mobileLabel} aria-hidden="true">Items</span>{countFormat.format(row.items)}</td>
                        <td>
                          <span className={styles.mobileLabel} aria-hidden="true">Revenue</span>
                          {row.revenue.length ? row.revenue.map(value => (
                            <span className={styles.money} key={value.currency}>{formatRevenue(value)}</span>
                          )) : "0"}
                        </td>
                      </>
                    ) : <td colSpan={3} className={styles.unavailable}>Unavailable</td>}
                  </tr>
                );
              })}
            </tbody>
          );
        })}
      </table>
    </section>
  );
}
