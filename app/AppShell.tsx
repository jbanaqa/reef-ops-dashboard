"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ReefIcon } from "./ReefIcon";
import { WorkspaceSearch } from "./WorkspaceSearch";
import { groups, marketing, operations, overview, pages } from "./workspaces";

function CoralMark() {
  return (
    <svg className="reef-brand-mark" viewBox="0 0 40 40" fill="none" aria-hidden="true">
      <rect width="40" height="40" rx="12" fill="#5de0c9" />
      <path d="M19 32V16m0 10C6 26 8 15 8 15m11 14c10 0 14-6 14-13M19 20c7 0 8-4 8-10M19 23c-5-3-5-9-5-12m14 15v-5" stroke="#0a3443" strokeWidth="3.5" strokeLinecap="round" />
      <circle cx="20" cy="9" r="2.3" fill="#0a3443"/>
    </svg>
  );
}

export function AppShell({ children, scheduling = false }: { children: React.ReactNode; scheduling?: boolean }) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const [wide, setWide] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const activePath = pathname === "/our-klaviyo" ? "/our-klaviyo/overview" : pathname;
  const active = pages.find(item => item.href === activePath);
  const inMarketing = activePath.startsWith("/our-klaviyo/");
  const pageTitle = active?.label ?? "Reef Ops";
  const group = groups.find(group => group.items.includes(active ?? overview));

  function closeMenu() {
    setMenuOpen(false);
    requestAnimationFrame(() => menuButton.current?.focus());
  }

  useEffect(() => {
    const current = sidebar.current?.querySelector<HTMLElement>('[aria-current="page"]');
    current?.scrollIntoView({ block: "nearest" });
  }, [activePath, menuOpen, wide]);

  useEffect(() => {
    if (!menuOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sidebar.current?.querySelector<HTMLButtonElement>("button")?.focus();

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMenu();
      if (event.key !== "Tab") return;
      const elements = Array.from(sidebar.current?.querySelectorAll<HTMLElement>("a[href],button,summary") || [])
        .filter(el => el.getClientRects().length > 0);
      const first = elements[0], last = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    const viewport = window.matchMedia("(max-width: 960px)");
    const dismiss = () => setMenuOpen(false);
    viewport.addEventListener("change", dismiss);
    window.addEventListener("popstate", dismiss);
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      viewport.removeEventListener("change", dismiss);
      window.removeEventListener("popstate", dismiss);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  if (pathname === "/wholesale/apply") return <>{children}</>;

  function pageLink(item: typeof overview) {
    return (
      <Link key={item.href} href={item.href} prefetch={["/wholesale", "/cart-recovery"].includes(item.href) ? false : null} aria-current={activePath === item.href ? "page" : undefined}
        className="reef-nav-link" onClick={() => setMenuOpen(false)}>
        <ReefIcon name={item.icon} size={18} />
        <span>{item.label}</span>
      </Link>
    );
  }

  return (
    <div className={wide ? "reef-shell reef-wide" : "reef-shell"}>
      <a href="#workspace" className="reef-skip" hidden={menuOpen}>Skip to workspace</a>
      {menuOpen && <button type="button" className="reef-backdrop" aria-label="Dismiss menu" onClick={closeMenu} tabIndex={-1} />}
      <aside ref={sidebar} id="workspace-navigation" className={menuOpen ? "reef-sidebar is-open" : "reef-sidebar"} aria-label="Workspace navigation">
        <div className="reef-brand">
          <Link href="/" aria-label="Reef Ops home" onClick={() => setMenuOpen(false)}>
            <CoralMark /> <span>Reef<span>Ops</span></span>
          </Link>
          <button type="button" className="reef-icon-btn reef-sidebar-close" onClick={closeMenu} aria-label="Close navigation">
            <ReefIcon name="close" />
          </button>
        </div>
        <nav className="reef-navigation" aria-label="Primary navigation">
          {pageLink(overview)}
          {groups.map(group => (
            <div className="reef-nav-group" key={group.label}>
              <p className="reef-nav-label">{group.label}</p>
              {group.items === marketing ? (
                <details className="reef-marketing-nav" open={inMarketing || undefined}
                  onToggle={event => {
                    const details = event.currentTarget;
                    if (details.open && details.contains(document.activeElement)) {
                      details.scrollIntoView({ block: "nearest" });
                    }
                  }}>
                  <summary className="reef-nav-link">
                    <ReefIcon name="mail" size={18} /><span>Our Klaviyo</span>
                    <ReefIcon name="down" size={16} />
                  </summary>
                  <div className="reef-subnav">{marketing.map(pageLink)}</div>
                </details>
              ) : group.items.map(pageLink)}
              {scheduling && group.items === operations && (
                <a href="/scheduling" className="reef-nav-link" onClick={() => setMenuOpen(false)}>
                  <ReefIcon name="scheduling" size={18} />
                  <span>Scheduling</span>
                </a>
              )}
            </div>
          ))}
        </nav>
        <div className="reef-sidebar-footer">
          <span className="reef-avatar" aria-hidden="true">CA</span>
          <div>Corals Anonymous<small>Operations team</small></div>
        </div>
      </aside>

      <div className="reef-main" inert={menuOpen || undefined}>
        <header className="reef-topbar">
          <div className="reef-crumbs">
            <button type="button" className="reef-icon-btn reef-menu-button" ref={menuButton}
              onClick={() => setMenuOpen(true)} aria-label="Open navigation"
              aria-expanded={menuOpen} aria-controls="workspace-navigation">
              <ReefIcon name="menu" size={22} />
            </button>
            <button type="button" className="reef-icon-btn reef-width-button" aria-controls="workspace-navigation"
              title={wide ? "Show sidebar" : "Hide sidebar"} aria-label={wide ? "Show sidebar" : "Hide sidebar"}
              aria-expanded={!wide} onClick={() => setWide(!wide)}>
              <ReefIcon name="panel" size={19} />
            </button>
            <span className="reef-crumb-group">{group?.label ?? (inMarketing ? "Marketing" : "Workspace")}<ReefIcon name="right" size={14} /></span>
            <strong className="reef-current-page">{pageTitle}</strong>
            <Link href="/" className="reef-mobile-brand" aria-label="Reef Ops home">Reef<span>Ops</span></Link>
          </div>
          <WorkspaceSearch />
        </header>
        <main id="workspace" tabIndex={-1} className="reef-content">{children}</main>
      </div>
    </div>
  );
}
