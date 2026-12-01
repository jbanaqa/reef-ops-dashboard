"use client";

import { useRef, useState } from "react";
import type { FormEvent } from "react";
import type { PickListConflict, PickListResult } from "@/lib/pick-list/model";
import { pickListCsv } from "./csv";
import { PickListSheet } from "./PickListReport";
import { pickDateLabel, pickShortDate } from "./format";
import styles from "./pick-list.module.css";

const endpoint = "/api/pick-list";
const prettyCount = new Intl.NumberFormat("en-US");

type ReviewDecision =
  | { action: "include" | "exclude" }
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

function ConflictCard({ conflict, reportDate, disabled, saving, onSave }: {
  conflict: PickListConflict;
  reportDate: string;
  disabled: boolean;
  saving?: ReviewDecision["action"];
  onSave: (conflict: PickListConflict, decision: ReviewDecision) => void;
}) {
  const dates = [...new Set(conflict.dates)].sort();
  const evidence = conflict.dateEvidence ?? [];
  const savedDates = dates.filter(date => evidence.some(item =>
    item.date === date && item.orderNumber === conflict.orderNumber && item.source === "checkout"));
  const otherDates = dates.filter(date => !savedDates.includes(date));
  const relatedOrders = [...new Set(conflict.orderNumbers)].filter(number => number !== conflict.orderNumber);
  const label = pickShortDate(reportDate, reportDate);
  const included = !conflict.excludedForDate && !conflict.reason && conflict.selectedDate === reportDate;
  const canInclude = !conflict.reason && !included && dates.includes(reportDate);
  const canExclude = !conflict.excludedForDate;

  function renderDates(values: string[]) {
    return values.map((date, index) => (
      <span key={date}>
        {index > 0 && ", "}
        <time dateTime={date}>{pickShortDate(date, reportDate)}</time>
      </span>
    ));
  }

  return (
    <article className={styles.conflict}>
      <div className={styles.conflictBody}>
        <div className={styles.conflictHeader}>
          <h3>{!conflict.reason && relatedOrders.length > 0 ? "Merged order" : "Order"} {conflict.orderNumber}</h3>
          <p>{prettyCount.format(conflict.unitCount)} {conflict.unitCount === 1 ? "item" : "items"}</p>
        </div>
        {conflict.excludedForDate && <p className={styles.confirmed}>Left off {label}.</p>}
        {included && <p className={styles.confirmed}>Included on {label}.</p>}
        {!conflict.excludedForDate && !conflict.reason && conflict.selectedDate && !included && (
          <p className={styles.confirmed}>Confirmed for {pickShortDate(conflict.selectedDate, reportDate)}, not {label}.</p>
        )}
        {conflict.reason && <p className={styles.unavailable}>{conflict.reason}</p>}
        {conflict.reason && relatedOrders.length > 0 && <p>Related orders: {relatedOrders.join(", ")}</p>}
        {dates.length > 0 && (
          <dl className={styles.dateSummary}>
            {savedDates.length > 0 && (
              <div><dt>Date{savedDates.length > 1 ? "s" : ""} saved on this order</dt><dd>{renderDates(savedDates)}</dd></div>
            )}
            {otherDates.length > 0 && (
              <div>
                <dt>{savedDates.length ? (otherDates.length === 1 ? "Other date found" : "Other dates found") : "Dates found"}</dt>
                <dd>{renderDates(otherDates)}</dd>
              </div>
            )}
          </dl>
        )}
        <DateSources evidence={evidence} />
      </div>
      {conflict.reason && (
        <MergeForm conflict={conflict} disabled={disabled} saving={saving === "merge"}
          onSubmit={decision => onSave(conflict, decision)} />
      )}
      {(canInclude || canExclude) && (
        <div className={styles.reviewActions}>
          {canInclude && <button type="button" className="button button-primary" disabled={disabled}
            onClick={() => onSave(conflict, { action: "include" })}>
            {saving === "include" ? "Saving…" : `Include on ${label}`}
          </button>}
          {canExclude && <button type="button" className="button button-secondary" disabled={disabled}
            onClick={() => onSave(conflict, { action: "exclude" })}>
            {saving === "exclude" ? "Saving…" : `Leave off ${label}`}
          </button>}
        </div>
      )}
    </article>
  );
}

export function PickListWorkspace() {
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
      setNotice(decision.action === "merge"
        ? `Linked the original orders to ${decision.finalOrderNumber}. Check below for any remaining date conflicts.`
        : `Order ${conflict.orderNumber} ${decision.action === "include" ? "included on" : "left off"} ${pickShortDate(report.date, report.date)}.`);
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

  function renderReview(id: string, title: string, summary: string, conflicts: PickListConflict[]) {
    if (!report || !conflicts.length) return null;
    return (
      <section className={styles.review} aria-labelledby={id} data-review-section={id}>
        <h2 id={id}>{title}</h2>
        <p>{summary}</p>
        {conflicts.map(conflict => (
          <ConflictCard key={JSON.stringify([conflict.orderId, conflict.fingerprint, conflict.selectedDate, conflict.excludedForDate])}
            conflict={conflict} reportDate={report.date} disabled={busy !== null}
            saving={busy && typeof busy === "object" && busy.saving === conflict.orderId ? busy.action : undefined}
            onSave={resolve} />
        ))}
      </section>
    );
  }

  return (
    <div className={styles.workspace} data-print-ready={printable ? "true" : "false"}>
      <div className={styles.controls}>
        <header className={styles.heading}>
          <h1>Pick list</h1>
          <p>Choose the date orders are scheduled to arrive or be picked up.</p>
        </header>
        <div className={styles.toolbar}>
          <form onSubmit={generate}>
            <label htmlFor="pick-list-date">Delivery or pickup date</label>
            <div className={styles.toolbarButtons}>
              <input type="date" id="pick-list-date" value={date} disabled={busy !== null} required
                onChange={event => {
                  setDate(event.currentTarget.value);
                  setResult(null);
                  setError("");
                  setNotice("");
                }} />
              <button className="button button-primary" type="submit" disabled={busy !== null}>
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
              {unresolved.length > 0 && <p>Finish the merge and date checks below to print or download.</p>}
            </div>
          )}
        </div>
        {error && <p role="alert" className={styles.error}>{error}</p>}
        {notice && <p role="status" className={styles.notice}>{notice}</p>}
        {busy === "generate" && <p role="status" className={styles.notice}>Loading orders for {pickDateLabel(date)}…</p>}
        {!report && !busy && !error && <p className={styles.empty}>Generate a list to preview what your team needs to pick.</p>}
        {report && (
          <>
            <dl className={styles.counts} aria-label="Pick list totals">
              <div><dt>Orders included</dt><dd>{prettyCount.format(report.orderCount)}</dd></div>
              <div><dt>Items to pick</dt><dd>{prettyCount.format(report.unitCount)}</dd></div>
              <div><dt>Need review</dt><dd>{prettyCount.format(unresolved.length)}</dd></div>
            </dl>
            {renderReview("pick-list-merge-checks", "Merge checks",
              "Check which Shopify order contains the combined items. Link the original orders to that final order to avoid counting them twice.", merges)}
            {renderReview("pick-list-date-conflicts", "Date conflicts",
              `Shopify shows conflicting dates. Decide which orders belong on the ${pickShortDate(report.date, report.date)} pick list.`, dateConflicts)}
            {renderReview("pick-list-reviewed", "Reviewed orders",
              "Date decisions only affect the pick list. They do not change Shopify orders or move an order to another date.", reviewed)}
            {report.warnings.length > 0 && (
              <aside className={styles.warnings} aria-label="Pick list notes">
                <h2>Notes</h2>
                <ul>{report.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>
              </aside>
            )}
            {report.unitCount === 0 && <p className={styles.empty}>{unresolved.length
              ? "No items are ready to pick until the held orders are reviewed."
              : "No items to pick for this date."}</p>}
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
