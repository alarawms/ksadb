"use client";

import { useState } from "react";

// Must match MAX_DEEP_ROWS in functions/api/_lib/db.ts: pages beyond
// page * page_size > cap are rejected with 422, so the UI clamps to
// floor(cap / pageSize) and explains the limit instead of erroring.
const MAX_ROWS = 10000;
const SIZES = [25, 50, 100, 200];

interface Props {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
  onPageSize: (pageSize: number) => void;
}

export function Pagination({ page, pageSize, total, onPage, onPageSize }: Props) {
  const [jump, setJump] = useState("");
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const maxPage = Math.max(1, Math.floor(MAX_ROWS / pageSize));
  const lastPage = Math.min(totalPages, maxPage);
  const capped = totalPages > maxPage;

  const goJump = () => {
    const n = Number(jump);
    if (!Number.isFinite(n) || n < 1) return;
    onPage(Math.min(Math.round(n), lastPage));
    setJump("");
  };

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <button className="btn" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        Previous
      </button>
      <span className="px-2 text-[var(--text-dim)]">
        Page {page} of {lastPage.toLocaleString()}{capped ? "+" : ""}
      </span>
      <button className="btn" disabled={page >= lastPage} onClick={() => onPage(page + 1)}>
        Next
      </button>
      <label className="ml-2 flex items-center gap-1 text-[var(--text-dim)]">
        per page
        <select
          className="input"
          value={pageSize}
          onChange={(e) => onPageSize(Number(e.target.value))}
        >
          {SIZES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-1 text-[var(--text-dim)]">
        jump
        <input
          className="input w-16"
          inputMode="numeric"
          value={jump}
          placeholder="#"
          aria-label="Jump to page"
          onChange={(e) => setJump(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); goJump(); }
          }}
        />
      </label>
      {capped && (
        <span
          className="text-[var(--text-dim)]"
          title="The API rejects pages beyond 10,000 rows to protect the database read quota."
        >
          — deep paging capped at {MAX_ROWS.toLocaleString()} rows; narrow your filters to see more
        </span>
      )}
    </div>
  );
}