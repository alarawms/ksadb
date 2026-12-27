"use client";

// The wiki moved to the standalone docs site (MkDocs on docs.ksadb.malarawi.sa).
// This route forwards there. Old ?e=<slug> deep links map onto the docs path
// (the slugs match the docs filenames) so existing bookmarks keep working.
import { useEffect } from "react";

const DOCS_WIKI = "https://docs.ksadb.malarawi.sa/wiki/";

export default function WikiPage() {
  useEffect(() => {
    let target = DOCS_WIKI;
    try {
      const slug = new URLSearchParams(window.location.search).get("e");
      if (slug)
        target = `https://docs.ksadb.malarawi.sa/wiki/${encodeURIComponent(slug)}/`;
    } catch {
      // malformed query string; fall back to the wiki root
    }
    window.location.replace(target);
  }, []);

  return (
    <div className="space-y-3">
      <h1 className="text-2xl font-bold">The wiki has moved</h1>
      <p className="max-w-3xl text-sm text-[var(--text-dim)]">
        KSADB wiki content now lives on the standalone docs site, so it can be
        updated without rebuilding the catalog.
      </p>
      <p className="text-sm">
        <a href={DOCS_WIKI} className="link">
          Continue to the wiki →
        </a>
      </p>
    </div>
  );
}