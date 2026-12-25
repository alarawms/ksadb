"use client";

// Wiki — curated knowledge, content-first. Entries are Markdown in
// public/wiki/ (served as static assets, zero D1); the index comes from
// manifest.json; contributions land via pull request and CI redeploys.
import Link from "next/link";
import { useEffect, useState } from "react";

import { MarkdownView } from "@/components/MarkdownView";

type Entry = { slug: string; title: string; summary: string; updated: string };

export default function WikiPage() {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [doc, setDoc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get("e");
    let alive = true;
    void (async () => {
      try {
        const res = await fetch("/wiki/manifest.json");
        if (!res.ok) throw new Error(`manifest ${res.status}`);
        const list = (await res.json()) as Entry[];
        if (!alive) return;
        setEntries(list);
        if (wanted && list.some((x) => x.slug === wanted)) setSelected(wanted);
        else if (list.length > 0) setSelected(list[0].slug);
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!selected) return;
    let alive = true;
    void (async () => {
      try {
        const res = await fetch(`/wiki/${selected}.md`);
        if (!res.ok) throw new Error(`entry ${res.status}`);
        const text = await res.text();
        if (alive) setDoc(text);
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      alive = false;
    };
  }, [selected]);

  const select = (slug: string) => {
    setSelected(slug);
    window.history.replaceState(null, "", `/wiki?e=${slug}`);
  };

  const current = entries?.find((e) => e.slug === selected);

  return (
    <div className="space-y-4">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold">Wiki</h1>
        <p className="max-w-3xl text-sm text-[var(--text-dim)]">
          Curated knowledge about the catalog: the data model, the intake
          path, the curation rules, and how to bring a collection to compute.
          Entries are Markdown files in the repo — contributions land by pull
          request.
        </p>
      </header>

      {error && (
        <p className="text-sm" style={{ color: "var(--danger)" }} role="alert">
          {error}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
        <nav aria-label="Wiki entries" className="space-y-1">
          {!entries && (
            <p className="text-sm text-[var(--text-dim)]">Loading entries…</p>
          )}
          {entries?.map((e) => (
            <button
              key={e.slug}
              type="button"
              onClick={() => select(e.slug)}
              aria-current={selected === e.slug ? "page" : undefined}
              className="block w-full rounded px-3 py-2 text-left text-sm transition-colors"
              style={
                selected === e.slug
                  ? { background: "var(--accent-dim)", color: "var(--accent)" }
                  : undefined
              }
            >
              <span className="block font-medium">{e.title}</span>
              <span className="mt-0.5 block text-xs text-[var(--text-dim)]">
                {e.updated}
              </span>
            </button>
          ))}
          <div className="card mt-3 p-3 text-xs" style={{ borderColor: "var(--border)" }}>
            <p className="font-semibold">Add an entry</p>
            <p className="mt-1 text-[var(--text-dim)]">
              Markdown lives in <code className="font-mono">public/wiki/</code>.
              Add <code className="font-mono">&lt;slug&gt;.md</code> plus a
              manifest line, open a pull request — CI redeploys with your
              entry.
            </p>
            <a
              className="link mt-2 inline-block"
              href="https://github.com/alarawms/ksadb"
              target="_blank"
              rel="noreferrer"
            >
              Contribute on GitHub →
            </a>
          </div>
        </nav>

        <article className="card min-w-0 p-5">
          {!doc && !error && (
            <p className="text-sm text-[var(--text-dim)]">Loading…</p>
          )}
          {current && doc && (
            <>
              <header
                className="mb-4 border-b pb-3"
                style={{ borderColor: "var(--border)" }}
              >
                <h2 className="text-xl font-semibold">{current.title}</h2>
                <p className="mt-1 text-xs text-[var(--text-dim)]">
                  Updated {current.updated} · curated content, community
                  contributions welcome
                </p>
              </header>
              <MarkdownView source={doc} />
            </>
          )}
        </article>
      </div>

      <p className="text-xs text-[var(--text-dim)]">
        Something missing?{" "}
        <Link href="/your-work" className="link">
          Tell us about your work
        </Link>{" "}
        — wiki gaps are usually the gaps in someone's project.
      </p>
    </div>
  );
}