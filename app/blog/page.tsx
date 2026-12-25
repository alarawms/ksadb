"use client";

// Blog — catalog updates and changelog, content-first. Posts are Markdown
// in public/blog/ (static assets, zero D1); newest first; ?p=slug deep
// links. Contributions via pull request, same as the wiki.
import Link from "next/link";
import { useEffect, useState } from "react";

import { MarkdownView } from "@/components/MarkdownView";

type Post = { slug: string; title: string; summary: string; updated: string };

export default function BlogPage() {
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [doc, setDoc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get("p");
    let alive = true;
    void (async () => {
      try {
        const res = await fetch("/blog/manifest.json");
        if (!res.ok) throw new Error(`manifest ${res.status}`);
        const list = (await res.json()) as Post[];
        if (!alive) return;
        setPosts(list);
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
        const res = await fetch(`/blog/${selected}.md`);
        if (!res.ok) throw new Error(`post ${res.status}`);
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
    window.history.replaceState(null, "", `/blog?p=${slug}`);
  };

  const current = posts?.find((p) => p.slug === selected);

  return (
    <div className="space-y-4">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold">Blog</h1>
        <p className="max-w-3xl text-sm text-[var(--text-dim)]">
          Catalog updates: new lenses, curation milestones, redesign notes.
          Newest first.
        </p>
      </header>

      {error && (
        <p className="text-sm" style={{ color: "var(--danger)" }} role="alert">
          {error}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
        <nav aria-label="Blog posts" className="space-y-1">
          {!posts && (
            <p className="text-sm text-[var(--text-dim)]">Loading posts…</p>
          )}
          {posts?.map((p) => (
            <button
              key={p.slug}
              type="button"
              onClick={() => select(p.slug)}
              aria-current={selected === p.slug ? "page" : undefined}
              className="block w-full rounded px-3 py-2 text-left text-sm transition-colors"
              style={
                selected === p.slug
                  ? { background: "var(--accent-dim)", color: "var(--accent)" }
                  : undefined
              }
            >
              <span className="block font-medium">{p.title}</span>
              <span className="mt-0.5 block text-xs text-[var(--text-dim)]">
                {p.updated}
              </span>
            </button>
          ))}
          <div className="card mt-3 p-3 text-xs" style={{ borderColor: "var(--border)" }}>
            <p className="font-semibold">Want a post here?</p>
            <p className="mt-1 text-[var(--text-dim)]">
              Posts are Markdown in <code className="font-mono">public/blog/</code>{" "}
              — propose one by pull request, or{" "}
              <Link href="/your-work" className="link">
                tell us about your work
              </Link>{" "}
              and we'll write it up.
            </p>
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
                  {current.updated}
                </p>
              </header>
              <MarkdownView source={doc} />
            </>
          )}
        </article>
      </div>
    </div>
  );
}