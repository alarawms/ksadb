"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

import { useCollectionCount } from "@/lib/collection";

import { FreshnessBadge } from "./FreshnessBadge";
import { ThemeToggle } from "./ThemeToggle";

const NAV = [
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
  { href: "/follow", label: "Follow" },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const collectionCount = useCollectionCount();

  const nav = (
    <nav aria-label="Main" className="flex flex-col gap-1 p-3">
      {NAV.map((item) => {
        const active = pathname.startsWith(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={() => setOpen(false)}
            aria-current={active ? "page" : undefined}
            className={`rounded px-3 py-2 text-sm transition-colors ${
              active ? "font-semibold" : "text-[var(--text-dim)] hover:text-[var(--text)]"
            }`}
            style={active ? { background: "var(--accent-dim)", color: "var(--accent)" } : undefined}
          >
            {item.label}
            {item.href === "/collection" && collectionCount > 0 && (
              <span className="badge badge-accent ml-1.5"
                title={`${collectionCount} run${collectionCount === 1 ? "" : "s"} in your collection`}>
                {collectionCount > 999 ? "999+" : collectionCount}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:px-3 focus:py-2 focus:text-sm"
        style={{ background: "var(--surface)", border: "1px solid var(--border)" }}
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-30 border-b" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
        <div className="flex items-center gap-4 px-4 py-3">
          <button
            className="btn px-2 py-1.5 md:hidden"
            aria-label="Toggle navigation"
            onClick={() => setOpen(!open)}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M2 4h12M2 8h12M2 12h12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
          <Link
            href="/dashboard"
            className="flex items-center gap-2 text-lg font-bold tracking-tight"
          >
            <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
              <path d="M2 15a8 8 0 0 1 16 0" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" />
              <path d="M6 15a4 4 0 0 1 8 0" stroke="var(--sunset)" strokeWidth="2" strokeLinecap="round" />
              <circle cx="10" cy="15" r="1.6" fill="var(--info)" />
            </svg>
            KSADB
          </Link>
          <form method="GET" action="/search" className="ml-auto w-full max-w-xs" role="search">
            <input
              name="q"
              aria-label="Search runs, organisms, centers"
              placeholder="Search runs, organisms, centers…"
              className="input w-full"
            />
          </form>
          <FreshnessBadge />
          <span className="badge badge-accent shrink-0 hidden sm:inline-block"
            title="All list views are filtered to ENA country=SA">
            Saudi scope
          </span>
          <ThemeToggle />
        </div>
      </header>

      <div className="flex">
        <aside
          className="sticky top-[53px] hidden h-[calc(100vh-53px)] w-56 shrink-0 overflow-y-auto border-r md:block"
          style={{ borderColor: "var(--border)", background: "var(--surface)" }}
        >
          {nav}
        </aside>
        {open && (
          <div className="fixed inset-0 z-40 md:hidden">
            <div className="absolute inset-0 bg-black/60" onClick={() => setOpen(false)} />
            <aside
              className="absolute inset-y-0 left-0 w-56"
              style={{ background: "var(--surface)", borderRight: "1px solid var(--border)" }}
            >
              {nav}
            </aside>
          </div>
        )}
        <main id="main" className="min-w-0 flex-1 p-4 md:p-6">{children}</main>
      </div>

      <footer className="border-t px-4 py-3 text-[11px]"
        style={{ borderColor: "var(--border)", background: "var(--surface)",
                 color: "var(--text-dim)" }}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>KSADB — KSA Sequencing Database</span>
          <span aria-hidden>·</span>
          <span>
            Source under{" "}
            <a href="https://www.gnu.org/licenses/gpl-3.0.html"
              className="link underline hover:opacity-80">
              GNU GPL-3.0-or-later
            </a>
          </span>
          <span aria-hidden>·</span>
          <a href="https://github.com/alarawms/ksadb"
            className="link underline hover:opacity-80">
            Repository
          </a>
          <span aria-hidden>·</span>
          <span>Data: ENA / NCBI SRA public archives</span>
        </div>
      </footer>
    </div>
  );
}
