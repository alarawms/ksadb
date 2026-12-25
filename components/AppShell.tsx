"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

import { useCollectionCount } from "@/lib/collection";

import { FreshnessBadge } from "./FreshnessBadge";
import { ThemeToggle } from "./ThemeToggle";

/** Primary IA modelled on the scientific catalogs KSADB sits beside — ENA,
 *  RCSB PDB, Galaxy, nf-core: Data (what exists), Pipelines (what you can do
 *  with it), Knowledge (what it means), Participate (how to join).
 *  "Your space" is a reserved slot for the future personal workspace; until
 *  identities exist it routes to Tell-us-about-your-work. */
const NAV_GROUPS = [
  {
    id: "data",
    label: "Data",
    items: [
      { href: "/dashboard", label: "Dashboard" },
      { href: "/explore", label: "Explore" },
      { href: "/insights", label: "Insights" },
      { href: "/collection", label: "Collection" },
      { href: "/search", label: "Search" },
      { href: "/samples", label: "Samples" },
      { href: "/pathogens", label: "Pathogens" },
      { href: "/genomes", label: "Genomes" },
      { href: "/human", label: "Human" },
      { href: "/compare", label: "Compare" },
      { href: "/institution", label: "Institutions" },
      { href: "/data", label: "Open data" },
    ],
  },
  {
    id: "pipelines",
    label: "Pipelines",
    items: [{ href: "/pipelines", label: "Nextflow pipelines" }],
  },
  {
    id: "knowledge",
    label: "Knowledge",
    items: [
      { href: "/wiki", label: "Wiki" },
      { href: "/blog", label: "Blog" },
      { href: "/sources", label: "Data sources" },
    ],
  },
  {
    id: "participate",
    label: "Participate",
    items: [
      { href: "/submit", label: "Data submission" },
      { href: "/your-work", label: "Tell us about your work" },
      { href: "/follow", label: "Follow" },
    ],
  },
] as const;

type NavGroup = (typeof NAV_GROUPS)[number];

const groupFor = (pathname: string): NavGroup | undefined =>
  NAV_GROUPS.find((g) => g.items.some((i) => pathname.startsWith(i.href)));

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const collectionCount = useCollectionCount();
  const activeGroup = groupFor(pathname);

  const navItem = (item: { href: string; label: string }, close = false) => {
    const active = pathname.startsWith(item.href);
    return (
      <Link
        key={item.href}
        href={item.href}
        onClick={close ? () => setOpen(false) : undefined}
        aria-current={active ? "page" : undefined}
        className={`whitespace-nowrap rounded px-3 py-2 text-sm transition-colors ${
          active ? "font-semibold" : "text-[var(--text-dim)] hover:text-[var(--text)]"
        }`}
        style={active ? { background: "var(--accent-dim)", color: "var(--accent)" } : undefined}
      >
        {item.label}
        {item.href === "/collection" && collectionCount > 0 && (
          <span
            className="badge badge-accent ml-1.5"
            title={
              collectionCount === 1
                ? "1 run in your collection"
                : `${collectionCount} runs in your collection`
            }
          >
            {collectionCount > 999 ? "999+" : collectionCount}
          </span>
        )}
      </Link>
    );
  };

  return (
    <div className="min-h-screen">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:border focus:px-3 focus:py-2"
        style={{ background: "var(--surface)", borderColor: "var(--border)" }}
      >
        Skip to content
      </a>
      <header
        className="sticky top-0 z-30 border-b"
        style={{ background: "var(--bg)", borderColor: "var(--border)" }}
      >
        {/* Row 1: wordmark + primary tabs + utility cluster */}
        <div className="flex items-center gap-3 px-4 py-2.5">
          <button
            type="button"
            aria-label="Open navigation"
            aria-expanded={open}
            onClick={() => setOpen(true)}
            className="rounded p-1.5 md:hidden"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <path d="M2 4h12M2 8h12M2 12h12" />
            </svg>
          </button>
          {/* Wordmark: three arcs — green (data), sunset (energy), blue dot
              (the restrained KAUST-band nod). The mark is the brand. */}
          <Link href="/dashboard" className="flex shrink-0 items-center gap-2 text-lg font-semibold">
            <svg width="18" height="18" viewBox="0 0 20 18" fill="none" aria-hidden="true">
              <path d="M2 15a8 8 0 0 1 16 0" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" />
              <path d="M6 15a4 4 0 0 1 8 0" stroke="var(--sunset)" strokeWidth="2" strokeLinecap="round" />
              <circle cx="10" cy="15" r="1.6" fill="var(--info)" />
            </svg>
            KSADB
          </Link>
          {/* Primary tabs */}
          <nav aria-label="Primary" className="hidden items-center gap-0.5 md:flex">
            {NAV_GROUPS.map((g) => {
              const active = activeGroup?.id === g.id;
              return (
                <Link
                  key={g.id}
                  href={g.items[0].href}
                  aria-current={active ? "page" : undefined}
                  className={`whitespace-nowrap rounded px-3 py-1.5 text-sm transition-colors ${
                    active ? "font-semibold" : "text-[var(--text-dim)] hover:text-[var(--text)]"
                  }`}
                  style={active ? { background: "var(--accent-dim)", color: "var(--accent)" } : undefined}
                >
                  {g.label}
                </Link>
              );
            })}
          </nav>
          <form action="/search" className="ml-auto hidden md:block">
            <input
              name="q"
              aria-label="Search runs"
              placeholder="Search runs…"
              className="input w-48 lg:w-64"
              data-1p-ignore
            />
          </form>
          <div className="ml-auto flex items-center gap-3 md:ml-3">
            <FreshnessBadge />
            <span
              className="hidden text-xs text-[var(--text-dim)] sm:block"
              title="Saudi scope: every view is filtered to country = SA"
            >
              Saudi scope · SA
            </span>
            <ThemeToggle />
            {/* Your space — reserved slot for the future personal workspace */}
            <Link
              href="/your-work"
              className="hidden items-center gap-1.5 rounded border px-2.5 py-1.5 text-xs transition-colors hover:text-[var(--text)] lg:flex"
              style={{ borderColor: "var(--border)", color: "var(--text-dim)" }}
              title="Personal workspaces are coming — tell us about your work in the meantime"
            >
              Your space
              <span className="badge badge-warn">soon</span>
            </Link>
          </div>
        </div>
        {/* Row 2: secondary chips for the active group (single-item groups skip the row) */}
        {activeGroup && activeGroup.items.length > 1 && (
          <div
            className="flex gap-0.5 overflow-x-auto border-t px-2 py-1"
            style={{ borderColor: "var(--border)", background: "var(--surface)" }}
          >
            {activeGroup.items.map((item) => navItem(item))}
          </div>
        )}
      </header>

      {/* Mobile nav: grouped sections */}
      {open && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div className="absolute inset-0 bg-black/60" onClick={() => setOpen(false)} />
          <aside
            className="absolute inset-y-0 left-0 w-64 overflow-y-auto p-3"
            style={{ background: "var(--surface)", borderRight: "1px solid var(--border)" }}
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-semibold">Navigate</span>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close navigation" className="rounded p-1.5">
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                  <path d="M2 2l8 8M10 2l-8 8" />
                </svg>
              </button>
            </div>
            <nav aria-label="Main" className="flex flex-col gap-3">
              {NAV_GROUPS.map((g) => (
                <div key={g.id}>
                  <div
                    className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider"
                    style={{ color: "var(--text-faint)", letterSpacing: "0.08em" }}
                  >
                    {g.label}
                  </div>
                  <div className="flex flex-col gap-0.5">
                    {g.items.map((item) => navItem(item, true))}
                  </div>
                </div>
              ))}
              <Link
                href="/your-work"
                onClick={() => setOpen(false)}
                className="flex items-center gap-1.5 rounded border px-3 py-2 text-sm"
                style={{ borderColor: "var(--border)", color: "var(--text-dim)" }}
              >
                Your space
                <span className="badge badge-warn">soon</span>
              </Link>
            </nav>
          </aside>
        </div>
      )}

      <main id="main" className="min-w-0 p-4 md:p-6">
        {children}
      </main>
      <footer
        className="border-t p-6 text-center text-sm text-[var(--text-dim)]"
        style={{ borderColor: "var(--border)" }}
      >
        KSADB — open catalog of Saudi genomic sequencing · ENA/NCBI-sourced
        metadata ·{" "}
        <a
          href="https://github.com/alarawms/ksadb"
          className="link"
          target="_blank"
          rel="noreferrer"
        >
          source on GitHub
        </a>{" "}
        ·{" "}
        <Link href="/data" className="link">
          open data
        </Link>
      </footer>
    </div>
  );
}