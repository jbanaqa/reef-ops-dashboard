"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Mail, MonitorOff } from "lucide-react";
import styles from "./wholesale.module.css";

type Action = { action: "exchange"; token: string } | { action: "request"; id?: string } | { action: "forget" };

async function send(action: Action): Promise<string> {
  try {
    const response = await fetch("/api/wholesale/access", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(action), cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20000),
    });
    const result = await response.json();
    if (response.ok && result.ok) return "";
    if (typeof result.error === "string" && result.error) return result.error;
  } catch { /* Never echo a link or its token into the page. */ }
  return "Couldn’t reach Reef Ops. Check your connection and try again.";
}

export default function WholesaleAccess({ access, children }: {
  access: "session" | "basic" | null;
  children: ReactNode;
}) {
  const [state, setState] = useState<"checking" | "ready" | "sending" | "sent" | "forgetting">("checking");
  const [error, setError] = useState("");
  const tabs = useRef<BroadcastChannel | null>(null);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel("reef-wholesale");
    tabs.current = channel;
    channel.onmessage = event => {
      if (event.data === "forgotten" && access === "session") window.location.replace("/wholesale");
      if (event.data === "connected" && !access) window.location.reload();
    };
    return () => { tabs.current = null; channel.close(); };
  }, [access]);

  useEffect(() => {
    let active = true;
    // Wait for the active mount so Strict Mode doesn't redeem a single-use link twice.
    queueMicrotask(async () => {
      if (!active) return;
      const token = new URLSearchParams(window.location.hash.slice(1)).get("access");
      if (token !== null) window.history.replaceState(null, "", window.location.pathname + window.location.search);
      if (access) return;
      if (token !== null) {
        const message = await send({ action: "exchange", token });
        if (!active) return;
        if (!message) {
          tabs.current?.postMessage("connected");
          return window.location.reload();
        }
        setError(message);
      }
      setState("ready");
    });
    // Pasting a fresh link into this tab can change only the fragment.
    function onHashChange() {
      if (window.location.hash.startsWith("#access=")) window.location.reload();
    }
    window.addEventListener("hashchange", onHashChange);
    return () => {
      active = false;
      window.removeEventListener("hashchange", onHashChange);
    };
  }, [access]);

  async function requestLink() {
    setError("");
    setState("sending");
    const id = new URLSearchParams(window.location.search).get("id");
    const message = await send({ action: "request", id: id || undefined });
    setError(message);
    setState(message ? "ready" : "sent");
  }

  async function forget() {
    setError("");
    setState("forgetting");
    const message = await send({ action: "forget" });
    if (!message) {
      tabs.current?.postMessage("forgotten");
      return window.location.replace("/wholesale");
    }
    setError(message);
    setState("ready");
  }

  if (access) return <>
    {children}
    {access === "session" && <div className={styles.forget}>
      {error && <span role="alert">{error}</span>}
      <button type="button" onClick={forget} disabled={state === "forgetting"}>
        <MonitorOff size={15} aria-hidden /> Forget this browser
      </button>
    </div>}
  </>;

  return (
    <section className={"card " + styles.access}>
      <Mail aria-hidden size={26} />
      <h1>Wholesale applications</h1>
      {state === "checking" ? <p role="status">Checking access…</p> : <>
        {error && <p role="alert">{error}</p>}
        {state === "sent" ? (
          <p role="status">Check the admin inbox. The new link works once and expires in 15 minutes.</p>
        ) : (
          <p>Open a link from a wholesale notification or send a new one to the admin inbox.</p>
        )}
        <button type="button" className="button button-primary" disabled={state === "sending"} onClick={requestLink}>
          {state === "sending" ? "Sending…" : "Email a new link"}
        </button>
        <small>Opening the link gives this browser access for 30 days.</small>
      </>}
    </section>
  );
}
