"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ReefIcon } from "./ReefIcon";
import { pages } from "./workspaces";

export function WorkspaceSearch() {
  const path = usePathname();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);

  const terms = query.toLowerCase().trim().split(/\s+/);
  const results = pages.filter(page => {
    const text = [page.label, page.description, page.href, page.href.startsWith("/our-klaviyo") ? "marketing" : ""].join(" ").toLowerCase();
    return terms.every(word => text.includes(word));
  });

  function open() {
    if (!dialog.current || dialog.current.open) return;
    setQuery("");
    setSelected(0);
    dialog.current.showModal();
    input.current?.focus();
    dialog.current.querySelector(".reef-matches")?.scrollTo(0, 0);
  }

  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k") return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest("input,textarea,select"))) return;
      if (document.querySelector('dialog[open], [aria-modal="true"], .reef-sidebar.is-open')) return;
      event.preventDefault();
      open();
    }
    document.addEventListener("keydown", keyboard);
    return () => document.removeEventListener("keydown", keyboard);
  }, []);

  useEffect(() => { dialog.current?.close(); }, [path]);

  return (
    <>
      <button type="button" className="reef-search-button" onClick={open} aria-haspopup="dialog" aria-label="Find a page">
        <ReefIcon name="search" size={17} />
        <span>Find a page</span>
        <kbd>Ctrl K</kbd>
      </button>
      <dialog className="reef-finder" ref={dialog} aria-label="Find a page"
        onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
        <div>
          <div className="reef-query">
            <ReefIcon name="search" />
            <input ref={input} aria-label="Search pages" type="search" placeholder="Search pages…" autoComplete="off"
              value={query}
              role="combobox" aria-expanded="true" aria-controls="reef-search-results" aria-autocomplete="list"
              aria-activedescendant={results.length ? "reef-result-" + selected : undefined}
              onChange={event => { setQuery(event.target.value); setSelected(0); }}
              onKeyDown={event => {
                if (!results.length || event.nativeEvent.isComposing) return;
                if (event.key === "Enter") {
                  event.preventDefault();
                  document.getElementById("reef-result-" + selected)?.click();
                }
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault();
                  const next = (selected + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length;
                  setSelected(next);
                  document.getElementById("reef-result-" + next)?.scrollIntoView({ block: "nearest" });
                }
              }} />
            <button aria-label="Close search" className="reef-icon-btn" onClick={() => dialog.current?.close()}>
              <ReefIcon name="close" />
            </button>
          </div>
          <div className="reef-matches" id="reef-search-results" role="listbox" aria-label="Matching pages">
            {results.map((page, index) => (
              <Link key={page.href} href={page.href} role="option" tabIndex={-1} aria-selected={selected === index}
                id={"reef-result-" + index} prefetch={false} onClick={() => dialog.current?.close()}>
                <ReefIcon name={page.icon} size={19} />
                <span>{page.label}<small>{page.description}</small></span>
                <ReefIcon name="right" size={16} />
              </Link>
            ))}
          </div>
          {!results.length && <p role="status">No matching pages. Try “orders” or “stock”.</p>}
        </div>
      </dialog>
    </>
  );
}
