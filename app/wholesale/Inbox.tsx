"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import { ChevronLeft, ChevronRight, Download, ExternalLink, FileCheck2, Inbox, RefreshCw, Search, X } from "lucide-react";
import type { WholesaleDetail, WholesaleStatus, WholesaleSummary } from "@/lib/wholesale/types";
import styles from "./wholesale.module.css";
import ExportResults from "./ExportResults";

const statuses: Record<WholesaleStatus, string> = {
  PENDING_APPROVAL: "Pending for approval",
  PENDING: "Pending",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  COMPLETED: "Completed",
  TRASH: "Trash",
};
const filters = { INBOX: "Needs action", SETUP: "Needs Shopify setup", ALL: "All applications", ...statuses };

type Applications = {
  items: WholesaleSummary[];
  counts: Record<string, number>;
  total: number;
  pageSize: number;
};

const submitted = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles", month: "short", day: "numeric", year: "numeric",
  hour: "numeric", minute: "2-digit", timeZoneName: "short",
});
// Formfacade exports calendar dates, not instants. Never shift one into the previous day.
const imported = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", month: "short", day: "numeric", year: "numeric",
});

function date(value: string, application: WholesaleSummary) {
  return (application.notification === "historical" ? imported : submitted).format(new Date(value));
}

function applicationUrl(id: string) {
  return "/api/wholesale/" + encodeURIComponent(id);
}

function showApplication(id?: string) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("id", id);
  else url.searchParams.delete("id");
  window.history.replaceState(null, "", url);
}

async function request<T>(url: string, options: RequestInit) {
  const response = await fetch(url, { cache: "no-store", ...options });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) {
    throw Object.assign(new Error(body?.error || "Request failed. Please try again."), { status: response.status });
  }
  return body as T;
}

// Ignore stale results when staff change the query or close a review mid-request.
function useRecord<T>(url: string, delay = 0, search = "") {
  const [revision, setRevision] = useState(0);
  const key = revision + ":" + url + ":" + search;
  const [result, setResult] = useState<{ key: string; data?: T; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const data = await request<T>(url, { signal: controller.signal, ...(search && {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({q: search}),
        }) });
        if (!controller.signal.aborted) setResult({ key, data });
      } catch (error) {
        if (!controller.signal.aborted) {
          setResult({ key, error: error instanceof Error ? error.message : "Unable to load applications." });
        }
      }
    }, delay);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [key, url, delay, search]);

  return {
    data: result?.key === key ? result.data : undefined,
    error: result?.key === key ? result.error : undefined,
    refresh: () => setRevision(value => value + 1),
    replace: (data: T) => setResult({ key, data }),
  };
}

function Status({ item }: { item: WholesaleSummary }) {
  return <span className={styles.status} data-status={item.setupPending ? "SETUP" : item.status}>
    {item.setupPending ? "Needs Shopify setup" : item.status === "APPROVED" && item.setupCompletedAt ? "Account ready" : statuses[item.status]}
  </span>;
}

function RecordFields({ item, disabled, attach }: { item: WholesaleDetail; disabled: boolean; attach: (file: File) => Promise<void> }) {
  const address = [item.address1, item.address2, [item.city, item.state].filter(Boolean).join(", ") + " " + item.zip];
  return (
    <div className={styles.profile}>
      <div className={styles.permit} data-available={item.hasPermit}>
        <strong>Reseller permit</strong>
        {item.hasPermit ? (
          <a href={applicationUrl(item.id) + "/permit"} className="button button-secondary" download>
            <Download size={16} aria-hidden /> Download permit
          </a>
        ) : <span className={styles.missing}>
          {item.notification === "historical" ? "Permit not imported." : "No file on record."}
        </span>}
        {!item.hasPermit && item.notification === "historical" && <form className={styles.attach}
          onSubmit={event => {
            event.preventDefault();
            const file = new FormData(event.currentTarget).get("permit");
            if (file instanceof File && file.size && window.confirm("Attach “" + file.name + "” to " + item.companyName + " (" + item.reference + ")? This file cannot be replaced here.")) {
              void attach(file);
            }
          }}>
          <label>Original permit for {item.reference}
            <input required type="file" name="permit" disabled={disabled} accept=".pdf,.png,.jpg,.jpeg,.webp,.heic,.rtf,.docx,.xlsx" />
          </label>
          <button type="submit" disabled={disabled} className="button button-secondary">Attach permit</button>
        </form>}
      </div>
      <dl>
        <div><dt>Contact</dt><dd>{item.contactName || "—"}</dd></div>
        <div><dt>Phone</dt><dd>{item.phone || "—"}</dd></div>
        <div className={styles.full}><dt>Email</dt><dd>{item.email || "—"}</dd></div>
        <div className={styles.full}><dt>Shipping address</dt><dd>{address.filter(Boolean).join("\n")}</dd></div>
        <div><dt>Website</dt><dd>{item.website || "—"}</dd></div>
        <div><dt>How they found us</dt><dd>{item.referral || "—"}</dd></div>
        <div className={styles.full}><dt>Current supplier challenges</dt><dd>{item.supplierChallenges || "—"}</dd></div>
        <div className={styles.full}><dt>Products requested</dt><dd>{item.productInterests || "—"}</dd></div>
      </dl>
    </div>
  );
}

function Review({ id, onSave }: { id: string; onSave: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { data: item, error, refresh, replace } = useRecord<WholesaleDetail>(applicationUrl(id));
  const [status, setStatus] = useState<WholesaleStatus>();
  const [comment, setComment] = useState("");
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saved, setSaved] = useState(false);
  const [setupDone, setSetupDone] = useState(false);
  const [fileError, setFileError] = useState("");
  const dirty = Boolean(setupDone || comment.trim() || (status && status !== item?.status));

  useEffect(() => {
    const panel = dialog.current!;
    panel.showModal();
    return () => panel.close();
  }, []);

  function close() {
    if (saving || (dirty && !window.confirm("Discard your unsaved review?"))) return;
    showApplication();
  }

  async function attach(file: File) {
    if (!item || saving || conflict) return;
    setSaved(false);
    setFileError("");
    if (file.size > 10 * 1024 * 1024) return setFileError("Choose a permit up to 10 MB.");
    setSaving(true);
    try {
      const body = new FormData();
      body.set("version", String(item.version));
      body.set("permit", file);
      replace(await request<WholesaleDetail>(applicationUrl(id) + "/permit", {
        method: "POST", body, signal: AbortSignal.timeout(120000),
      }));
      onSave();
    } catch (error) {
      if (error instanceof Error && "status" in error && error.status === 409) setConflict(true);
      else setFileError(error instanceof Error ? error.message : "Check the application and try again.");
    } finally {
      setSaving(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!item || !dirty || saving || conflict) return;
    setSaving(true);
    setSaveError("");
    setSaved(false);
    try {
      const updated = await request<WholesaleDetail>(applicationUrl(id), {
        method: "POST",
        signal: AbortSignal.timeout(20000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: item.version, status: status ?? item.status, comment: comment.trim(), setupDone }),
      });
      replace(updated);
      setComment("");
      setSetupDone(false);
      setStatus(undefined);
      setSaved(true);
      onSave();
    } catch (error) {
      if (error instanceof Error && "status" in error && error.status === 409) setConflict(true);
      else if (error instanceof Error && error.name === "TimeoutError") setSaveError("Couldn’t confirm the save. Reopen the application to check its history.");
      else setSaveError(error instanceof Error ? error.message : "Unable to save the review.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog className={styles.dialog} ref={dialog} aria-label="Review application"
      onCancel={event => { event.preventDefault(); close(); }}>
      <header className={styles.dialogHeader}>
        <div>
          <h2>{item?.companyName || "Wholesale application"}</h2>
          {item && <p>{item.reference} · {date(item.submittedAt, item)}</p>}
        </div>
        {item && <Status item={item} />}
        <button className="reef-icon-btn" aria-label="Close review" disabled={saving} onClick={close}><X size={20} /></button>
      </header>
      {!item && <div className={styles.empty} role="status">
        {error ? <>{error}<button className="button button-secondary" onClick={refresh}>Try again</button></> : "Loading application…"}
      </div>}
      {item && <div className={styles.dialogBody}>
        <div>
          <RecordFields item={item} disabled={saving || conflict} attach={attach} />
          {fileError && <div className={styles.fileError} role="alert">{fileError}</div>}
        </div>
        <div className={styles.review}>
          <h3>{item.setupPending ? "Finish Shopify setup" : "Review application"}</h3>
          {item.setupPending ? <ol>
            <li>Find or create the customer in <a className={styles.shopify} href="https://admin.shopify.com/store/corals-anonymous/customers" target="_blank" rel="noreferrer">Shopify Customers <ExternalLink size={12} aria-hidden /></a>. Check their company, permissions, pricing and tax settings.</li>
            <li>Check whether they already received sign-in instructions. Share them if needed.</li>
          </ol> : item.status !== "APPROVED" && <ol>
            <li>Verify the permit and confirm the business resells coral or fish.</li>
            <li>Check that the email hasn’t been used for retail orders or newsletter signups.</li>
          </ol>}
          <form onSubmit={save} onChange={() => setSaved(false)}>
            {item.setupCompletedAt && <p>Shopify setup last confirmed {submitted.format(new Date(item.setupCompletedAt))}.</p>}
            {item.setupPending && (status ?? item.status) === "APPROVED" && (
              <label className={styles.setup}>
                <input type="checkbox" disabled={saving || conflict} checked={setupDone}
                  onChange={event => setSetupDone(event.target.checked)} />
                Account is ready and the customer knows how to sign in
              </label>
            )}
            <label>Application status
              <select className="form-select" value={status ?? item.status} disabled={saving || conflict}
                onChange={event => { setStatus(event.target.value as WholesaleStatus); setSetupDone(false); }}>
                {Object.entries(statuses).map(([value, label]) => <option key={value} value={value}
                  disabled={value === "APPROVED" && item.status !== "APPROVED" && !item.hasPermit}>{label}</option>)}
              </select>
            </label>
            {status === "APPROVED" && item.status !== "APPROVED" && <p>After approval, this stays in Needs action until you confirm Shopify setup.</p>}
            {!item.hasPermit && item.status !== "APPROVED" && <p>Attach a permit before approving.</p>}
            {(status ?? item.status) === "COMPLETED" && <p>Completed doesn’t confirm approval.</p>}
            <label>Internal note (optional)
              <textarea className="form-textarea" maxLength={2000} rows={2} value={comment} disabled={saving}
                onChange={event => setComment(event.target.value)} />
            </label>
            <p>Saving only updates Reef Ops. It won’t email the applicant or change Shopify.</p>
            {conflict ? (
              <div role="alert" className={styles.conflict}>
                A coworker updated this application. Reload to check the new status. Your note will stay here.
                <button type="button" className="button button-secondary" onClick={() => {
                  setConflict(false);
                  setSetupDone(false);
                  setFileError("");
                  setStatus(undefined);
                  refresh();
                  onSave();
                }}>Reload application</button>
              </div>
            ) : (
              <div className={styles.save}>
                <button type="submit" className="button button-primary" disabled={!dirty || saving}>
                  {saving ? "Saving…" : setupDone ? "Confirm setup" : "Save review"}
                </button>
                {saved && <span role="status">Review saved</span>}
              </div>
            )}
            {saveError && <span role="alert" className={styles.error}>{saveError}</span>}
          </form>
          <details className={styles.history}>
            <summary>Review history ({item.events.length})</summary>
            <ul>
              {item.events.map((entry, index) => (
                <li key={entry.createdAt + "-" + index}>
                  <strong>{entry.status === "SUBMITTED" ? "Submitted" : statuses[entry.status]}</strong>
                  <time dateTime={entry.createdAt}>{(entry.imported ? imported : submitted).format(new Date(entry.createdAt))}</time>
                  {entry.comment && <p>{entry.comment}</p>}
                </li>
              ))}
            </ul>
          </details>
        </div>
      </div>}
    </dialog>
  );
}

function ApplicationList() {
  const selected = useSearchParams().get("id");
  const [status, setStatus] = useState<keyof typeof filters>("INBOX");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const params = new URLSearchParams({ status, page: String(page) });
  const { data, error, refresh } = useRecord<Applications>("/api/wholesale?" + params, query ? 250 : 0, query.trim());
  const pages = data ? Math.ceil(data.total / data.pageSize) : 0;
  const search = useRef<HTMLInputElement>(null);

  function go(next: number) {
    setPage(next);
    search.current?.scrollIntoView({ block: "center" });
  }

  return (
    <>
      <section className={"card " + styles.queue} aria-label="Applications">
        <div className={styles.toolbar}>
          <label className={styles.search}>
            <Search size={18} aria-hidden />
            <input type="search" className="form-input" aria-label="Search applications" placeholder="Company, contact, email or ID"
              ref={search} autoComplete="off" maxLength={100} value={query}
              onChange={event => { setQuery(event.target.value); setPage(1); }} />
          </label>
          <select className="form-select" aria-label="Filter applications" value={status}
            onChange={event => { setStatus(event.target.value as keyof typeof filters); setPage(1); }}>
            {Object.entries(filters).map(([value, label]) => (
              <option key={value} value={value}>{label}{data?.counts[value] != null ? " (" + data.counts[value] + ")" : ""}</option>
            ))}
          </select>
          <button className="button button-secondary" onClick={refresh} aria-label="Refresh applications" title="Refresh applications">
            <RefreshCw size={16} />
          </button>
        </div>
        {!data ? (
          <div className={styles.empty} role="status">
            {error ? <>{error}<button className="button button-secondary" onClick={refresh}>Try again</button></> : "Loading applications…"}
          </div>
        ) : data.items.length === 0 ? (
          <div className={styles.empty} role="status">
            <Inbox aria-hidden />
            {page > 1 ? "No more applications on this page." : query ? "No applications match your search in this view." :
              status === "INBOX" ? "No applications need action." : "No applications in this view."}
            {page > 1 ? <button className="button button-secondary" onClick={() => go(1)}>Back to first page</button>
              : status !== "ALL" && <button className="button button-secondary" onClick={() => setStatus("ALL")}>
                {query ? "Search all applications" : "View all applications"}
              </button>}
          </div>
        ) : (
          <>
            <div className={styles.headings} aria-hidden>
              <span>Company</span><span>Contact</span><span>Submitted</span><span>Permit</span><span>Status</span>
            </div>
            <ul role="list">
              {data.items.map(row => (
                <li key={row.id}>
                  <button type="button" className={styles.row} onClick={() => showApplication(row.id)} aria-haspopup="dialog">
                    <span className={styles.company}>
                      <strong>{row.companyName || "No company listed"}</strong>
                      <small>{row.reference}</small>
                    </span>
                    <span className={styles.contact}>
                      {row.contactName}<small>{row.email}</small>
                      {row.notification === "failed" && <small className={styles.error}>Staff alert failed</small>}
                    </span>
                    <time dateTime={row.submittedAt}>{date(row.submittedAt, row)}</time>
                    {row.hasPermit ? <span className={styles.attached}><FileCheck2 size={15} aria-hidden /> On file</span>
                      : <span className={styles.missing}>{row.notification === "historical" ? "Not imported" : "No permit"}</span>}
                    <Status item={row} />
                    <ChevronRight className={styles.chevron} size={17} aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
            <footer className={styles.pagination}>
              <span role="status">{(page - 1) * data.pageSize + 1}–{(page - 1) * data.pageSize + data.items.length} of {data.total}</span>
              <ExportResults status={status} q={query.trim()} count={data.total} />
              <button className="button button-secondary" aria-label="Previous page" disabled={page === 1} onClick={() => go(page - 1)}>
                <ChevronLeft size={16} />
              </button>
              Page {page} of {pages}
              <button className="button button-secondary" aria-label="Next page" disabled={page >= pages} onClick={() => go(page + 1)}>
                <ChevronRight size={16} />
              </button>
            </footer>
          </>
        )}
      </section>
      {selected && (/^[a-zA-Z0-9_-]+$/.test(selected)
        ? <Review key={selected} id={selected} onSave={refresh} />
        : <p role="alert">Invalid application link.</p>)}
    </>
  );
}

export default function WholesaleInbox({ signupUrl }: { signupUrl: string | null }) {
  return (
    <div className={styles.page}>
      <header className={styles.heading}>
        <div>
          <h1>Wholesale applications</h1>
          <p>Review reseller permits and track wholesale account requests.</p>
        </div>
        {signupUrl ? <a className="button button-secondary" href={signupUrl} target="_blank" rel="noreferrer">
          View signup form <ExternalLink size={15} aria-hidden />
        </a> : <span className={styles.missing} role="status">New applications paused. Check signup and email settings.</span>}
      </header>
      <Suspense fallback={<p role="status">Loading applications…</p>}><ApplicationList /></Suspense>
    </div>
  );
}
