"use client";

import { FileDown } from "lucide-react";
import { useState } from "react";
import styles from "./wholesale.module.css";

export default function ExportResults({status, q, count}: {status: string; q: string; count: number}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function download() {
    if (busy || !count) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/wholesale/export", {
        method: "POST", cache: "no-store", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({status, q}), signal: AbortSignal.timeout(60000),
      });
      if (!response.ok || !response.headers.get("content-type")?.startsWith("text/csv")) {
        const result = await response.json().catch(() => null);
        setError(result?.error || "Couldn’t export. Refresh and try again.");
        return;
      }
      const file = URL.createObjectURL(await response.blob());
      const a = document.createElement("a");
      a.href = file;
      a.download = "wholesale-applications-" + new Date().toISOString().slice(0,10) + ".csv";
      a.click();
      setTimeout(() => URL.revokeObjectURL(file), 30000);
    } catch {
      setError("Couldn’t export. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={styles.export}>
      <button type="button" className="button button-secondary" onClick={download} disabled={busy || !count}
        title={"Download all " + count + " matching applications, without permit files"}>
        <FileDown size={16} aria-hidden />{busy ? "Exporting…" : "Export CSV"}
      </button>
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
