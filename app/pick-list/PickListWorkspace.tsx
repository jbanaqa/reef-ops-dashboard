"use client";

import { useRef, useState } from "react";
import type { FormEvent } from "react";
import type { PickListConflict, PickListResult } from "@/lib/pick-list/model";
import { PickListSheet } from "./PickListReport";
import { pickDateLabel } from "./format";
import styles from "./pick-list.module.css";

const endpoint = "/api/pick-list";
const prettyCount = new Intl.NumberFormat("en-US");

type Busy = "generate" | "print" | { saving: string };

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

function ConflictCard({ conflict, reportDate, disabled, saving, onSave }: {
  conflict: PickListConflict;
  reportDate: string;
  disabled: boolean;
  saving: boolean;
  onSave: (conflict: PickListConflict, date: string) => void;
}) {
  const suggestions = [...new Set(conflict.dates)].sort();
  const [selection, setSelection] = useState(conflict.selectedDate ?? "");
  const canSave = suggestions.includes(selection) && selection !== conflict.selectedDate;

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (canSave && !disabled) onSave(conflict, selection);
  }

  return (
    <article className={styles.conflict}>
      <div className={styles.conflictDetails}>
        <h3>Order {conflict.orderNumber}</h3>
        <p>{prettyCount.format(conflict.unitCount)} {conflict.unitCount === 1 ? "item" : "items"} to pick
          {conflict.orderNumbers.length ? ` · Related orders: ${conflict.orderNumbers.join(", ")}` : ""}</p>
        {conflict.selectedDate && !conflict.reason && (
          <p className={styles.confirmed}>
            Confirmed for {pickDateLabel(conflict.selectedDate)}.
            {conflict.selectedDate !== reportDate && " Not included on this list."}
          </p>
        )}
        {conflict.reason && <p className={styles.unavailable}>{conflict.reason}</p>}
        {conflict.reason && suggestions.length > 0 && (
          <p>Dates found: {suggestions.map(pickDateLabel).join(" · ")}</p>
        )}
      </div>
      {!conflict.reason && (
        <form className={styles.resolveForm} onSubmit={save}>
          <label>
            Confirm date for {conflict.orderNumber}
            <select value={selection} onChange={event => setSelection(event.currentTarget.value)} disabled={disabled} required>
              <option value="">Choose a date</option>
              {suggestions.map(date => <option key={date} value={date}>{pickDateLabel(date)}</option>)}
            </select>
          </label>
          <button type="submit" className="button button-secondary" disabled={disabled || !canSave}>
            {saving ? "Saving…" : conflict.selectedDate ? "Update date" : "Confirm date"}
          </button>
        </form>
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

  // Changing the date must not leave a previously generated list eligible to print.
  const report = result?.date === date ? result : null;
  const unresolved = report?.conflicts.filter(conflict => !conflict.selectedDate || Boolean(conflict.reason)) ?? [];
  const printable = Boolean(report?.unitCount && unresolved.length === 0 && !error && (busy === null || busy === "print"));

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

  async function resolve(conflict: PickListConflict, selectedDate: string) {
    if (!report || conflict.reason || !start({ saving: conflict.orderId })) return;
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: report.date, orderId: conflict.orderId, selectedDate, fingerprint: conflict.fingerprint }),
      });
      setResult(await readReport(response, report.date));
      setNotice(`Order ${conflict.orderNumber} confirmed for ${pickDateLabel(selectedDate)}.`);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not confirm the date. Generate the latest pick list and try again.");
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
            <div className={styles.generateFields}>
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
            <div className={styles.printControls}>
              <button type="button" onClick={print} className="button button-secondary"
                disabled={!printable || busy !== null}>
                {busy === "print" ? "Preparing photos…" : "Print pick list"}
              </button>
              {unresolved.length > 0 && <p>Confirm the delivery or pickup dates below to enable printing.</p>}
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
            {report.conflicts.length > 0 && (
              <section className={styles.review} aria-labelledby="pick-list-review">
                <h2 id="pick-list-review">{unresolved.length ? "Needs review" : "Reviewed dates"}</h2>
                <p>{unresolved.length
                  ? "These orders are held out of the pick quantities until their date is confirmed. Check the linked orders in Shopify before choosing a date."
                  : "Date confirmations are saved in Reef Ops for this pick list. They do not change any Shopify orders."}</p>
                {report.conflicts.map(conflict => (
                  <ConflictCard key={JSON.stringify([conflict.orderId, conflict.fingerprint, conflict.selectedDate])}
                    conflict={conflict} reportDate={report.date} disabled={busy !== null}
                    saving={typeof busy === "object" && busy?.saving === conflict.orderId} onSave={resolve} />
                ))}
              </section>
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
