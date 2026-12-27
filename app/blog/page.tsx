"use client";

// The blog moved to the standalone docs site (MkDocs on docs.ksadb.malarawi.sa).
// This route forwards there. Old ?p=<slug> deep links map onto the docs path
// (the slugs match the docs filenames) so existing bookmarks keep working.
import { useEffect } from "react";

const DOCS_BLOG = "https://docs.ksadb.malarawi.sa/blog/";

export default function BlogPage() {
  useEffect(() => {
    let target = DOCS_BLOG;
    try {
      const slug = new URLSearchParams(window.location.search).get("p");
      if (slug)
        target = `https://docs.ksadb.malarawi.sa/blog/${encodeURIComponent(slug)}/`;
    } catch {
      // malformed query string; fall back to the blog root
    }
    window.location.replace(target);
  }, []);

  return (
    <div className="space-y-3">
      <h1 className="text-2xl font-bold">The blog has moved</h1>
      <p className="max-w-3xl text-sm text-[var(--text-dim)]">
        KSADB blog posts now live on the standalone docs site.
      </p>
      <p className="text-sm">
        <a href={DOCS_BLOG} className="link">
          Continue to the blog →
        </a>
      </p>
    </div>
  );
}