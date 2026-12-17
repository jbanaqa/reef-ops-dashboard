"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { CircleCheck, LockKeyhole, RefreshCw, Store } from "lucide-react";

const pacificTime = new Intl.DateTimeFormat("en-US", {
  month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit",
  timeZone: "America/Los_Angeles", timeZoneName: "short",
});

type PanelProps = {
  themeId: string; mode: "draft" | "live"; credentialLabel: string;
  previous: string | null; remaining: number; issue: string;
};

export function RefreshPanel({ themeId, mode, credentialLabel, previous, remaining, issue }: PanelProps) {
  const live = mode === "live";
  const target = live ? "live storefront" : "preview";
  const confirm = `refresh-${mode}`;
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(remaining);
  const [error, setError] = useState(issue);
  const [needsReload, setNeedsReload] = useState(!!issue);
  const [sent, setSent] = useState<string | null>(null);
  const last = sent || previous;

  useEffect(() => {
    if (!wait) return;
    const tick = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(tick);
  }, [wait]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || wait || needsReload) return;
    const passphrase = new FormData(event.currentTarget).get("passphrase");
    event.currentTarget.reset();
    dialog.current?.close();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/cart-recovery", {
        method: "POST", redirect: "error", credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-Reef-Ops-Action": confirm },
        body: JSON.stringify({ confirm, passphrase, expectedThemeId: themeId }),
      });
      const result = await response.json();
      if (result.remaining) setWait(result.remaining);
      if (!response.ok || !result.sent) {
        if (response.status === 409 || response.status >= 500) setNeedsReload(true);
        setError(result.error || "Could not confirm the refresh. Reload to check the last request.");
        return;
      }
      setSent(result.value);
    } catch {
      setNeedsReload(true);
      setError("Connection interrupted. Reload to check the last request before retrying.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card recovery-panel" aria-labelledby="recovery-shop">
      <div className="card-padded">
        <div className="recovery-store">
          <span><Store size={22} aria-hidden="true" /></span>
          <div>
            <h2 id="recovery-shop" className="card-title">Corals Anonymous</h2>
            <p className="card-description">{themeId
              ? `${live ? "Detected live theme" : "Preview theme"} #${themeId}` : "Theme unavailable"}</p>
          </div>
          <strong className={live ? "badge badge-high" : "badge badge-medium"}>
            {live ? "Live storefront" : "Preview only"}
          </strong>
        </div>
        <p>Open {target} tabs with cart recovery installed will reload once they’re idle.
          An active cart, checkout or unsaved edit will delay the reload.</p>
        <dl>
          <dt>{live ? "Last live refresh across themes" : "Last preview refresh request"}</dt>
          <dd>{issue ? "Unavailable" : last ? <time dateTime={new Date(Number(last)).toISOString()}>
            {pacificTime.format(Number(last))}
          </time> : "No requests yet"}</dd>
        </dl>
        <div role="status">
          {error ? <p className="recovery-issue">{error}</p> : sent && !busy && (
            <p className="recovery-success"><CircleCheck size={18} aria-hidden="true" />Refresh requested for the {target}.</p>
          )}
        </div>
      </div>
      <footer>
        {needsReload ?
          <button type="button" className="button button-secondary" onClick={() => window.location.reload()}>Recheck theme</button> :
        <small><LockKeyhole size={15} aria-hidden="true" />
          {wait ? `Available again in ${wait}s` : `${credentialLabel} required`}</small>}
        <button type="button" className="button button-primary" aria-haspopup="dialog"
          disabled={needsReload || busy || !!wait} onClick={() => dialog.current?.showModal()}>
          <RefreshCw size={16} aria-hidden="true" />{busy ? "Requesting refresh…" : "Force Storefront Refresh"}
        </button>
      </footer>
      <dialog ref={dialog} aria-labelledby="refresh-question" aria-describedby="refresh-impact"
        onClose={event => event.currentTarget.querySelector("form")?.reset()}>
        <form method="dialog" onSubmit={submit} className="card-padded">
          <h2 id="refresh-question" className="card-title">Refresh the {target}?</h2>
          <p id="refresh-impact" className="card-description">
            {live
              ? `This asks customers’ idle tabs on the live Corals Anonymous storefront (theme #${themeId}) to reload.`
              : `This asks idle tabs on Corals Anonymous draft #${themeId} to reload. The live storefront stays unchanged.`}
            {" "}You can send one request per minute.
          </p>
          <label className="form-label">{credentialLabel}
            <input name="passphrase" className="form-input" type="password" autoComplete="off" maxLength={256} required />
          </label>
          <div className="recovery-actions">
            <button type="button" className="button button-secondary" onClick={() => dialog.current?.close()}>Cancel</button>
            <button type="submit" className="button button-primary" disabled={busy || !!wait}>
              {live ? "Confirm live refresh" : "Confirm refresh"}
            </button>
          </div>
        </form>
      </dialog>
    </section>
  );
}
