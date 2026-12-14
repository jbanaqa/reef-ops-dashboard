import { getLatestBrokenLinkReport } from "@/lib/broken-links/report";
import { BROKEN_LINK_DAILY_SAMPLE, BROKEN_LINK_STORE_ORIGIN } from "@/lib/broken-links/types";
import styles from "./report.module.css";

export const dynamic = "force-dynamic";

const dateFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});
const countFormat = new Intl.NumberFormat("en-US");

function SourcePage({ value }: { value: string }) {
  let url: URL | undefined;
  try {
    const candidate = new URL(value);
    if (candidate.origin === BROKEN_LINK_STORE_ORIGIN && !candidate.username && !candidate.password && !candidate.search && !candidate.hash) {
      url = candidate;
    }
  } catch { /* Keep malformed values as plain text. */ }

  return url ? (
    <a href={url.href} target="_blank" rel="noreferrer">
      {url.pathname === "/" ? "Homepage" : url.pathname}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  ) : <span>{value}</span>;
}

function Summary({ label, count }: { label: string; count: number }) {
  return <div className={styles.metric}><dt>{label}</dt><dd>{countFormat.format(count)}</dd></div>;
}

export default async function BrokenLinksPage() {
  let report: Awaited<ReturnType<typeof getLatestBrokenLinkReport>> = null;
  let failed = false;
  try {
    report = await getLatestBrokenLinkReport();
  } catch {
    failed = true;
  }

  return (
    <div className={`page-stack ${styles.workspace}`}>
      <header className={`page-header ${styles.heading}`}>
        <div>
          <h1 className="page-title">Broken links</h1>
          <p className="page-description">Find missing destinations and the storefront pages that link to them.</p>
        </div>
        <span className={styles.readOnly}>Read-only report</span>
      </header>

      {failed ? (
        <section className={`card card-padded ${styles.panel}`} aria-labelledby="broken-links-error">
          <h2 id="broken-links-error" className="card-title">Couldn’t load the latest report</h2>
          <p className="card-description">Try reloading this page. No storefront changes were made.</p>
        </section>
      ) : !report ? (
        <section className={`card card-padded ${styles.panel}`} aria-labelledby="broken-links-no-scan">
          <h2 id="broken-links-no-scan" className="card-title">No scan has been saved yet</h2>
          <p className="card-description">Results will appear here after the first scheduled scan finishes. Opening this page does not start a scan.</p>
        </section>
      ) : (
        <>
          <section className={styles.scan} aria-labelledby="broken-links-coverage">
            <div className={styles.sectionHeading}>
              <h2 id="broken-links-coverage" className="card-title">Latest scan</h2>
              <p className={styles.scanTime}>Finished <time dateTime={report.finishedAt}>{dateFormat.format(new Date(report.finishedAt))}</time></p>
            </div>
            <dl className={styles.metrics} data-issues={report.issues.length > 0}>
              <Summary label="Broken destinations" count={report.issues.length} />
              <Summary label="Couldn’t verify" count={report.unverified} />
              <Summary label="Links verified" count={report.linksChecked} />
              <Summary label="Pages scanned" count={report.pagesScanned} />
            </dl>
            {report.incomplete && <p className={styles.notice}><strong>Partial scan.</strong> Some pages or links were outside this sample or could not be verified. Only confirmed results are shown below.</p>}
            {report.unverified > 0 && <p className={styles.detailNote}>Unverified destinations are kept separate, not counted as broken.</p>}
          </section>

          <section className={`card ${styles.panel}`} aria-labelledby="broken-links-issues">
            <div className={styles.panelHeader}>
              <h2 id="broken-links-issues" className="card-title">Missing destinations</h2>
              <p className="card-description">Open a source page to find the link. This report never changes links or redirects.</p>
            </div>
            {report.issues.length === 0 ? (
              <div className={styles.empty}>
                <strong>No broken links confirmed in this scan.</strong>
                <p>That applies to the pages and links checked, not the entire store.</p>
              </div>
            ) : (
              <ol className={styles.issueList} role="list">
                {report.issues.map((issue) => (
                  <li key={issue.url} className={styles.issue}>
                    <div className={styles.destination}>
                      <h3 className={styles.url}>{issue.url}</h3>
                      <span className={styles.status}>{issue.status === 404 ? "404 Not found" : "410 Gone"}</span>
                    </div>
                    <div className={styles.sources}>
                      <p className={styles.sourceLabel}>Found on {countFormat.format(issue.sourceCount)} {issue.sourceCount === 1 ? "page" : "pages"}</p>
                      <ul role="list">{issue.sources.slice(0, 3).map((source) => <li key={source}><SourcePage value={source} /></li>)}</ul>
                      {issue.sources.length > 3 && (
                        <details>
                          <summary>Show {countFormat.format(issue.sources.length - 3)} more {issue.sources.length === 4 ? "source page" : "source pages"}</summary>
                          <ul role="list">{issue.sources.slice(3).map((source) => <li key={source}><SourcePage value={source} /></li>)}</ul>
                        </details>
                      )}
                      {issue.sourceCount > issue.sources.length && <p className={styles.detailNote}>Showing {countFormat.format(issue.sources.length)} of {countFormat.format(issue.sourceCount)} source pages found.</p>}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </>
      )}

      <details className={styles.scope}>
        <summary>What does the scan cover?</summary>
        <p>Internal links found on a sample of public Corals Anonymous pages, up to {BROKEN_LINK_DAILY_SAMPLE.maxPages} source pages and {BROKEN_LINK_DAILY_SAMPLE.maxTargets} destinations per scan. It does not check external links, links added by scripts, or missing URLs seen only in visitor traffic.</p>
      </details>
    </div>
  );
}
