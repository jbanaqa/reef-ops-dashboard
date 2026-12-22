"use client";

import { useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ReefIcon } from "./ReefIcon";

// The DOA build supplies its own version of AppShell and workspaces. Keep
// those files intact and mount beside Pick list when the sidebar is ready.
function operations() {
  return document.querySelector('#workspace-navigation a[href="/pick-list"]')?.closest(".reef-nav-group") ?? null;
}
function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  // Only watch the shell being mounted or replaced, never individual rows.
  observer.observe(document.body, { childList: true });
  return () => observer.disconnect();
}
export function SchedulingLink() {
  const group = useSyncExternalStore(subscribe, operations, () => null);
  return group ? createPortal(
    <a href="/scheduling" className="reef-nav-link">
      <ReefIcon name="scheduling" size={18} />
      <span>Scheduling</span>
    </a>, group,
  ) : null;
}
