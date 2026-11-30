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
};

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

export default function OfferRevenueReport({ stores }: { stores: readonly OfferRevenueReportStore[] }) {
  return (
    <section className={`card ${styles.report}`} aria-labelledby="offer-revenue-title">
      <header className={styles.header}>
        <div>
          <h2 id="offer-revenue-title" className="card-title">Offer revenue</h2>
          <p id="offer-revenue-description">
            Shows paid orders and retained offer items. Product revenue is after discounts and line refunds, excluding shipping and tax.
          </p>
        </div>
        <span className={`badge ${styles.period}`}>Last 30 days</span>
      </header>

      <table className={styles.table} aria-labelledby="offer-revenue-title" aria-describedby="offer-revenue-description">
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
                return (
                  <tr key={surface}>
                    <th scope="row">
                      {surface === "checkout" ? store.checkoutLabel ?? surfaceLabels[surface] : surfaceLabels[surface]}
                      {surface === "checkout" && store.checkoutNote && <small className={styles.coverage}>{store.checkoutNote}</small>}
                    </th>
                    {row ? (
                      <>
                        <td>{countFormat.format(row.orders)}</td>
                        <td>{countFormat.format(row.items)}</td>
                        <td>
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
