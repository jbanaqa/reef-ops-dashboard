"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import type { FormEvent } from "react";
import type { PickListConflict, PickListResult } from "@/lib/pick-list/model";
import { pickListCsv } from "./csv";
import { PickListSheet } from "./PickListReport";
import { pickDateLabel, pickShortDate } from "./format";
import styles from "./pick-list.module.css";

const endpoint = "/api/pick-list";
const prettyCount = new Intl.NumberFormat("en-US");

type ReviewDecision =
  | { action: "include"; selectedDate: string }
  | { action: "exclude" }
  | { action: "merge"; finalOrderNumber: string; sourceOrderNumbers: string[] };
type Busy = "generate" | "print" | { saving: string; action: ReviewDecision["action"] };

function isReviewed(conflict: PickListConflict) {
  return conflict.excludedForDate || Boolean(conflict.selectedDate && !conflict.reason);
}

function orderNumber(value: string) {
  const digits = value.trim().replace(/^#/, "");
  return /^\d{4,12}$/.test(digits) ? `#${digits}` : null;
}

async function readReport(response: Response, date: string): Promise<PickListResult> {
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(typeof data?.error === "string" ? data.error : "The pick list could not be loaded. Try again.");
  }
  if (data?.date !== date || !Number.isFinite(data.orderCount) || !Number.isFinite(data.unitCount) ||
    !Array.isArray(data.sections) || !Array.isArray(data.conflicts) || !Array.isArray(data.warnings)) {
    throw new Error("The pick list response was incomplete. Generate it again before printing.");
  }
  return data;
}

async function waitForPhotos(report: HTMLDivElement) {
  let timeout: number | undefined;
  try {
    const photos = Array.from(report.querySelectorAll("img"));
    const ready = Promise.allSettled(photos.map(photo => photo.decode()));
    await Promise.race([ready, new Promise<void>(resolve => {
      timeout = window.setTimeout(resolve, 4500);
    })]);
  } finally {
    if (timeout !== undefined) window.clearTimeout(timeout);
  }
}

function MergeForm({ conflict, disabled, saving, onSubmit }: {
  conflict: PickListConflict;
  disabled: boolean;
  saving: boolean;
  onSubmit: (decision: ReviewDecision) => void;
}) {
  const suggestions = conflict.mergeCandidates ?? [];
  const suggested = suggestions.length === 1 ? suggestions[0] : null;
  const [final, setFinal] = useState(suggested?.finalOrderNumber ?? "");
  const [sources, setSources] = useState(suggested?.sourceOrderNumbers.join(", ") ?? "");
  const [formError, setFormError] = useState("");

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    const finalOrderNumber = orderNumber(final);
    const sourceOrderNumbers = sources.split(",").map(orderNumber);
    if (!finalOrderNumber || sourceOrderNumbers.some(number => !number)) {
      setFormError("Enter a final order number and the known original order numbers. Separate multiple numbers with commas.");
      return;
    }
    const originals = sourceOrderNumbers.filter((number): number is string => number !== null);
    if (new Set(originals).size !== originals.length || originals.includes(finalOrderNumber)) {
      setFormError("Use each original order number once. The final order must be different.");
      return;
    }
    setFormError("");
    onSubmit({ action: "merge", finalOrderNumber, sourceOrderNumbers: originals });
  }

  return (
    <div className={styles.mergeReview}>
      {suggestions.length > 0 && (
        <div className={styles.suggestions}>
          <p><strong>Suggested {suggestions.length === 1 ? "match" : "matches"}:</strong> check these orders in Shopify before saving.</p>
          <ul>
            {suggestions.map(candidate => (
              <li key={JSON.stringify([candidate.finalOrderNumber, candidate.sourceOrderNumbers])}>
                {suggestions.length === 1
                  ? <>{candidate.finalOrderNumber} may combine {candidate.sourceOrderNumbers.join(", ")}.</>
                  : <button type="button" className="button button-secondary" disabled={disabled}
                    onClick={() => {
                      setFinal(candidate.finalOrderNumber);
                      setSources(candidate.sourceOrderNumbers.join(", "));
                      setFormError("");
                    }}>Use {candidate.finalOrderNumber} with {candidate.sourceOrderNumbers.join(", ")}</button>}
              </li>
            ))}
          </ul>
        </div>
      )}
      <form className={styles.resolveForm} onSubmit={save}>
        <label>
          Final merged order
          <input type="text" maxLength={13} disabled={disabled} required autoComplete="off"
            placeholder="#12345" value={final} onChange={event => {
              setFinal(event.currentTarget.value);
              setFormError("");
            }} />
        </label>
        <label>
          Known original order numbers
          <input type="text" maxLength={500} disabled={disabled} required autoComplete="off"
            placeholder="#12343, #12344" value={sources} onChange={event => {
              setSources(event.currentTarget.value);
              setFormError("");
            }} />
        </label>
        <button type="submit" className="button button-primary" disabled={disabled}>
          {saving ? "Checking orders…" : "Verify and link orders"}
        </button>
        {formError && <p role="alert" className={styles.fieldError}>{formError}</p>}
      </form>
    </div>
  );
}

function DateSources({ evidence }: { evidence: PickListConflict["dateEvidence"] }) {
  if (!evidence.length) return null;
  const dates = [...new Set(evidence.map(item => item.date))].sort();

  return (
    <details className={styles.dateSources}>
      <summary>Show date sources</summary>
      <dl>
        {dates.map(date => {
          const rows = evidence.filter(item => item.date === date);
          const recordedOn = (source: "checkout" | "tag") =>
            [...new Set(rows.filter(item => item.source === source).map(item => item.orderNumber))].join(", ");
          const fields = recordedOn("checkout");
          const tags = recordedOn("tag");
          return (
            <div key={date}>
              <dt><time dateTime={date}>{pickDateLabel(date)}</time></dt>
              {fields && <dd>Delivery/pickup field: {fields}</dd>}
              {tags && <dd>Shopify tags: {tags}</dd>}
            </div>
          );
        })}
      </dl>
    </details>
  );
}

type ReviewCardProps = {
  conflict: PickListConflict;
  reportDate: string;
  disabled: boolean;
  saving?: ReviewDecision["action"];
  onSave: (conflict: PickListConflict, decision: ReviewDecision) => void;
};

function reviewOrderLabel(conflict: PickListConflict) {
  const merged = !conflict.reason && conflict.orderNumbers.some(number => number !== conflict.orderNumber);
  return `${merged ? "Merged order" : "Order"} ${conflict.orderNumber}`;
}

function reviewOutcome(conflict: PickListConflict, reportDate: string) {
  const label = pickShortDate(reportDate, reportDate);
  if (conflict.excludedForDate) return conflict.reason ? `Left off ${label} · merge not confirmed` : `Left off ${label}`;
  if (conflict.selectedDate && !conflict.reason) {
    return conflict.selectedDate === reportDate
      ? `Included on ${label}`
      : `Confirmed for ${pickShortDate(conflict.selectedDate, reportDate)}, not ${label}`;
  }
  return "";
}

function ConflictActions({ conflict, reportDate, disabled, saving, onSave }: ReviewCardProps) {
  const [selectedDate, setSelectedDate] = useState("");
  const dates = [...new Set(conflict.dates)].sort();
  const prior = conflict.reason ? null : conflict.selectedDate;
  const canChoose = dates.includes(selectedDate) && selectedDate !== prior;
  const isMove = Boolean(prior && canChoose);
  const canExclude = !conflict.excludedForDate && (!prior || prior === reportDate);

  function saveDate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!disabled && !conflict.reason && canChoose) onSave(conflict, { action: "include", selectedDate });
  }

  return (
    <div className={styles.conflictActions}>
      {conflict.reason ? (
        <MergeForm conflict={conflict} disabled={disabled} saving={saving === "merge"}
          onSubmit={decision => onSave(conflict, decision)} />
      ) : (
        <form className={styles.dateForm} onSubmit={saveDate}>
          <fieldset className={styles.dateOptions} disabled={disabled}>
            <legend>Choose a delivery or pickup date</legend>
            {dates.map(date => (
              <label key={date} className={styles.dateOption}>
                <input type="radio" name="review-date" value={date} checked={selectedDate === date}
                  onChange={() => setSelectedDate(date)} />
                <span>
                  <time dateTime={date}>{pickShortDate(date, reportDate)}</time>
                  {date === prior || date === reportDate
                    ? <small>{date === prior ? "Confirmed date" : "Current pick list"}</small>
                    : null}
                </span>
              </label>
            ))}
          </fieldset>
          <DateSources evidence={conflict.dateEvidence ?? []} />
          {isMove && prior && (
            <p role="status" className={styles.moveWarning}>
              This moves the order from {pickShortDate(prior, reportDate)} to {pickShortDate(selectedDate, reportDate)} in Reef Ops.
            </p>
          )}
          <button type="submit" className="button button-primary" disabled={disabled || !canChoose}>
            {saving === "include" ? "Saving…" : isMove ? `Move to ${pickShortDate(selectedDate, reportDate)}` : "Confirm date"}
          </button>
        </form>
      )}
      {canExclude && (
        <div className={styles.excludeAction}>
          <button type="button" className="button button-secondary" disabled={disabled}
            onClick={() => onSave(conflict, { action: "exclude" })}>
            {saving === "exclude" ? "Saving…" : "Leave off this date"}
          </button>
          <p>Leaves it off {pickShortDate(reportDate, reportDate)} without choosing another date.</p>
        </div>
      )}
    </div>
  );
}

function ConflictCard(props: ReviewCardProps) {
  const { conflict } = props;
  const relatedOrders = [...new Set(conflict.orderNumbers)].filter(number => number !== conflict.orderNumber);
  return (
    <article className={styles.conflict}>
      <div className={styles.conflictBody}>
        <div className={styles.conflictHeader}>
          <h4>{reviewOrderLabel(conflict)}</h4>
          <p>{prettyCount.format(conflict.unitCount)} {conflict.unitCount === 1 ? "item" : "items"}</p>
        </div>
        {conflict.reason && <p>{conflict.reason}</p>}
        {conflict.removedItems?.length ? <p>Confirm only if these items removed from the originals should stay off the pick list — {conflict.removedItems.join(", ")}.</p> : null}
        {conflict.reason && relatedOrders.length > 0 && <p>Related orders: {relatedOrders.join(", ")}</p>}
      </div>
      <ConflictActions {...props} />
    </article>
  );
}

function ReviewedCard(props: ReviewCardProps) {
  const { conflict, reportDate, disabled } = props;
  const [editing, setEditing] = useState(false);
  return (
    <li className={styles.reviewedCard}>
      <div className={styles.reviewedRow}>
        <div>
          <strong>{reviewOrderLabel(conflict)}</strong>
          <p>{reviewOutcome(conflict, reportDate)}</p>
          {conflict.removedItems?.length ? <p>Omitted from the pick list — {conflict.removedItems.join(", ")}.</p> : null}
        </div>
        <button type="button" className={styles.changeDecision} disabled={disabled} aria-expanded={editing} onClick={() => setEditing(!editing)}>
          {editing ? "Cancel" : "Change decision"}
        </button>
      </div>
      {editing && (
        <div className={styles.reviewedEditor}>
          {conflict.reason && <p>{conflict.reason}</p>}
          <ConflictActions {...props} />
        </div>
      )}
    </li>
  );
}

const subscribeToHydration = () => () => {};

export function PickListWorkspace() {
  // The form only generates a report on the client. Don't accept input until its handlers are ready.
  const hydrated = useSyncExternalStore(subscribeToHydration, () => true, () => false);
  const [date, setDate] = useState("");
  const [result, setResult] = useState<PickListResult | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<Busy | null>(null);
  const activeTask = useRef(false);
  const reportElement = useRef<HTMLDivElement>(null);

  // Changing the date must not leave a previous list eligible to print or download.
  const report = result?.date === date ? result : null;
  const unresolved = report?.conflicts.filter(conflict => !isReviewed(conflict)) ?? [];
  const merges = unresolved.filter(conflict => Boolean(conflict.reason));
  const dateConflicts = unresolved.filter(conflict => !conflict.reason);
  const reviewed = report?.conflicts.filter(isReviewed) ?? [];
  const reviewedReport = Boolean(report?.unitCount && unresolved.length === 0 && !error);
  const exportReady = reviewedReport && busy === null;
  const printable = reviewedReport && (busy === null || busy === "print");

  function start(task: Busy) {
    if (activeTask.current) return false;
    activeTask.current = true;
    setBusy(task);
    setError("");
    setNotice("");
    return true;
  }

  function finish() {
    activeTask.current = false;
    setBusy(null);
  }

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!date || !start("generate")) return;
    try {
      const response = await fetch(`${endpoint}?date=${encodeURIComponent(date)}`, { cache: "no-store" });
      setResult(await readReport(response, date));
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not generate the pick list.");
    } finally {
      finish();
    }
  }

  async function resolve(conflict: PickListConflict, decision: ReviewDecision) {
    if (!report || !start({ saving: conflict.orderId, action: decision.action })) return;
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: report.date, orderId: conflict.orderId, fingerprint: conflict.fingerprint, ...decision }),
      });
      setResult(await readReport(response, report.date));
      if (decision.action === "merge") {
        setNotice(`Linked the original orders to ${decision.finalOrderNumber}. Check below for any remaining date conflicts.`);
      } else if (decision.action === "include") {
        const chosen = pickShortDate(decision.selectedDate, report.date);
        setNotice(conflict.selectedDate && conflict.selectedDate !== decision.selectedDate
          ? `Order ${conflict.orderNumber} moved from ${pickShortDate(conflict.selectedDate, report.date)} to ${chosen} in Reef Ops.`
          : `Order ${conflict.orderNumber} confirmed for ${chosen}.`);
      } else {
        setNotice(`Order ${conflict.orderNumber} left off ${pickShortDate(report.date, report.date)}.`);
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not save the review. Generate the latest pick list and try again.");
    } finally {
      finish();
    }
  }

  async function print() {
    if (!printable || !reportElement.current || !start("print")) return;
    try {
      await waitForPhotos(reportElement.current);
      window.print();
    } catch {
      setError("The print dialog could not open. Try generating the list again before printing.");
    } finally {
      finish();
    }
  }

  function downloadCsv() {
    if (!report || !exportReady || activeTask.current) return;
    const link = document.createElement("a");
    let url: string | undefined;
    try {
      url = URL.createObjectURL(new Blob([pickListCsv(report.sections)], { type: "text/csv;charset=utf-8" }));
      link.href = url;
      link.download = `pick-list-${report.date}.csv`;
      link.hidden = true;
      document.body.append(link);
      link.click();
      setNotice("");
    } catch {
      setNotice("The CSV could not be downloaded. Try again.");
    } finally {
      link.remove();
      if (url) {
        const downloadUrl = url;
        window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 30_000);
      }
    }
  }

  function reviewProps(conflict: PickListConflict): ReviewCardProps {
    return {
      conflict, reportDate: date, disabled: busy !== null,
      saving: busy && typeof busy === "object" && busy.saving === conflict.orderId ? busy.action : undefined,
      onSave: resolve,
    };
  }

  function reviewKey(conflict: PickListConflict) {
    return JSON.stringify([conflict.orderId, conflict.fingerprint, conflict.selectedDate, conflict.excludedForDate]);
  }

  return (
    <div className={styles.workspace} data-print-ready={printable ? "true" : "false"}>
      <div className={styles.controls}>
        <header className={styles.heading}>
          <h1>Pick list</h1>
          <p>Group orders by product for the day they arrive or are picked up.</p>
        </header>
        <div className={styles.toolbar}>
          <form onSubmit={generate}>
            <label htmlFor="pick-list-date">Delivery or pickup date</label>
            <div className={styles.toolbarButtons}>
              <input type="date" id="pick-list-date" value={date} disabled={!hydrated || busy !== null} required
                onChange={event => {
                  setDate(event.currentTarget.value);
                  setResult(null);
                  setError("");
                  setNotice("");
                }} />
              <button className="button button-primary" type="submit" disabled={!hydrated || busy !== null}>
                {busy === "generate" ? "Generating…" : "Generate pick list"}
              </button>
            </div>
          </form>
          {report && (
            <div className={styles.exportControls}>
              <div className={styles.toolbarButtons}>
                <button type="button" onClick={print} className="button button-secondary" disabled={!exportReady}>
                  {busy === "print" ? "Preparing photos…" : "Print pick list"}
                </button>
                <button type="button" onClick={downloadCsv} className="button button-secondary" disabled={!exportReady}>
                  Download CSV
                </button>
              </div>
              {unresolved.length > 0 && <p>Finish the reviews below to print or download.</p>}
            </div>
          )}
        </div>
        {error && <p role="alert" className={styles.error}>{error}</p>}
        {notice && <p role="status" className={styles.notice}>{notice}</p>}
        {busy === "generate" && <p role="status" className={styles.notice}>Loading orders for {pickDateLabel(date)}…</p>}
        {!report && !busy && !error && (
          <div className={styles.start}>
            <svg width="78" height="76" viewBox="0 0 78 76" fill="none" aria-hidden="true">
              <rect x="23" y="10" width="42" height="55" rx="7" transform="rotate(11 44 38)" fill="var(--brand-soft)" />
              <g stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="13" y="9" width="43" height="55" rx="6" fill="var(--surface)" />
                <rect x="25" y="5" width="19" height="9" rx="4" fill="var(--brand-soft)" />
                <path d="m21 26 2 2 5-6m-7 15 2 2 5-6m-7 15 2 2 5-6M34 25h13m-13 11h13m-13 11h8" />
              </g>
            </svg>
            <h2>Pick list preview</h2>
            <p>Generate a list to review orders, then print by category or download a CSV.</p>
          </div>
        )}
        {report && (
          <>
            <dl className={styles.counts} aria-label="Pick list totals">
              <div><dt>Orders included</dt><dd>{prettyCount.format(report.orderCount)}</dd></div>
              <div><dt>Items to pick</dt><dd>{prettyCount.format(report.unitCount)}</dd></div>
              <div className={unresolved.length ? styles.pending : undefined}><dt>Need review</dt><dd>{prettyCount.format(unresolved.length)}</dd></div>
            </dl>
            {unresolved.length > 0 && (
              <section className={styles.review} aria-labelledby="pick-list-review">
                <h2 id="pick-list-review">Needs your review</h2>
                <p>These orders aren’t counted yet. Your choices affect this list, not Shopify.</p>
                {dateConflicts.length > 0 && (
                  <div className={styles.reviewGroup} data-review-group="dates">
                    <h3>Date conflicts</h3>
                    {dateConflicts.map(conflict => <ConflictCard key={reviewKey(conflict)} {...reviewProps(conflict)} />)}
                  </div>
                )}
                {merges.length > 0 && (
                  <div className={styles.reviewGroup} data-review-group="merges">
                    <h3>Unverified merges</h3>
                    <p>Check the final order in Shopify to avoid counting the same items twice.</p>
                    {merges.map(conflict => <ConflictCard key={reviewKey(conflict)} {...reviewProps(conflict)} />)}
                  </div>
                )}
              </section>
            )}
            {reviewed.length > 0 && (
              <details className={`${styles.review} ${styles.reviewed}`} aria-label="Already reviewed">
                <summary>Already reviewed ({prettyCount.format(reviewed.length)})</summary>
                <ul>
                  {reviewed.map(conflict => <ReviewedCard key={reviewKey(conflict)} {...reviewProps(conflict)} />)}
                </ul>
              </details>
            )}
            {report.warnings.length > 0 && (
              <aside className={styles.warnings} aria-label="Pick list notes">
                <h2>Notes</h2>
                <ul>{report.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>
              </aside>
            )}
            {report.unitCount === 0 && <p className={styles.empty}>{unresolved.length
              ? "No items are ready to pick until the held orders are reviewed."
              : "No items to pick for this date."}</p>}
            {report.sections.length > 1 && (
              <nav className={styles.jump} aria-label="Jump to a category">
                <span>Jump to</span>
                {report.sections.filter(section => section.products.length).map(section =>
                  <a key={section.id} href={`#pick-sheet-${section.id}`}>{section.label}</a>
                )}
              </nav>
            )}
          </>
        )}
      </div>
      {report && (
        <div ref={reportElement} className={styles.report} aria-label="Pick list preview">
          {report.sections.map(section => <PickListSheet key={section.id} section={section} date={report.date} />)}
        </div>
      )}
    </div>
  );
}
