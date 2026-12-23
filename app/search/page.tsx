"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";

import { CollectionBar } from "@/components/CollectionBar";
import { Pagination } from "@/components/Pagination";
import { RunPreviewDrawer } from "@/components/RunPreviewDrawer";
import { RunTableV2 } from "@/components/RunTableV2";
import { V2Filters } from "@/components/V2Filters";
import type { V2FacetsResponse, V2Run, V2SearchResponse } from "@/lib/api";
import {
  loadCollection, saveCollection, toggleItem, type CollectionItem,
} from "@/lib/collection";
import { useDebounced } from "@/lib/useDebounced";
import { useQuery } from "@/lib/useQuery";

// Saudi scope: country=SA by default (the stack holds the ENA Saudi slice;
// NULL-country samples appear only when the user clears the Country filter).
const DEFAULT_FILTERS: Record<string, string> = { country: "SA" };

const EMPTY_FACETS: V2FacetsResponse = {
  countries: [], platforms: [], strategies: [], submitters: [], organisms: [],
};

type Sort = "date_asc" | "date_desc";

export default function SearchPage() {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <SearchInner />
    </Suspense>
  );
}

function SearchInner() {
  const sp = useSearchParams();
  const [filters, setFilters] = useState<Record<string, string>>(() => {
    const init = { ...DEFAULT_FILTERS };
    sp.forEach((v, k) => {
      if (k !== "page" && k !== "sort" && k !== "group" && k !== "preview") {
        if (v) init[k] = v;
        else delete init[k]; // explicit empty param clears the Saudi default
      }
    });
    return init;
  });
  const [page, setPage] = useState(() => Math.max(1, Number(sp.get("page")) || 1));
  const [sort, setSort] = useState<Sort>(() =>
    sp.get("sort") === "date_asc" ? "date_asc" : "date_desc"
  );
  const [groupBy, setGroupBy] = useState(() => sp.get("group") === "study");
  const [pageSize, setPageSize] = useState(50);
  const [collection, setCollection] = useState<CollectionItem[]>(loadCollection);
  const [preview, setPreview] = useState<V2Run | null>(null);

  // One-shot ?preview=ACC deep link: open the drawer for a run once its
  // page of results has loaded (the row must be on the current page).
  const previewParam = sp.get("preview");
  const previewOpened = useRef(false);

  const facets = useQuery<V2FacetsResponse>("/v2/search/facets");

  const debounced = useDebounced(filters, 300);
  const qs = new URLSearchParams(debounced);
  qs.set("page", String(page));
  qs.set("page_size", String(pageSize));
  qs.set("sort", sort);
  const { data, error } = useQuery<V2SearchResponse>(`/v2/search?${qs.toString()}`);

  useEffect(() => {
    if (!previewParam || !data || previewOpened.current) return;
    const row = data.items.find((r) => r.run_accession === previewParam);
    if (row) {
      setPreview(row);
      previewOpened.current = true;
    }
  }, [previewParam, data]);

  const inCollection = new Set(collection.map((c) => c.accession));
  const onToggle = (item: CollectionItem) => {
    setCollection((prev) => {
      const next = toggleItem(prev, item);
      saveCollection(next);
      return next;
    });
  };
  const change = (next: Record<string, string>) => {
    setPage(1);
    setFilters(next);
  };
  const onDateSort = (dir: "asc" | "desc") => {
    setSort(dir === "asc" ? "date_asc" : "date_desc");
    setPage(1);
  };

  return (
    <div className="space-y-4 pb-14">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-bold">Search</h1>
        <a
          className="btn"
          href={`/api/export?format=csv&v2=1&${new URLSearchParams(debounced).toString()}`}
        >
          Export CSV
        </a>
      </div>

      <V2Filters
        value={filters}
        onChange={change}
        facets={facets.data ?? EMPTY_FACETS}
      />

      <p className="text-sm text-[var(--text-dim)]">
        {data ? `${data.total.toLocaleString()} runs` : "…"}
        {" · "}
        <button
          type="button"
          onClick={() => setGroupBy((g) => !g)}
          aria-pressed={groupBy}
          className={groupBy ? "link" : "hover:underline"}
          title="Collapse runs into per-study summary rows (current page)"
        >
          {groupBy ? "Ungroup by study" : "Group by study"}
        </button>
      </p>
      {error && <p className="text-danger">{error}</p>}
      <div className="card overflow-x-auto p-0">
        {data ? (
          <RunTableV2 runs={data.items} inCollection={inCollection} onToggle={onToggle}
            dateSort={sort === "date_asc" ? "asc" : "desc"} onDateSort={onDateSort}
            onPreview={setPreview} groupByStudy={groupBy} />
        ) : (
          <p className="p-4">Loading…</p>
        )}
      </div>

      <Pagination
        page={page}
        pageSize={pageSize}
        total={data?.total ?? 0}
        onPage={setPage}
        onPageSize={(s) => { setPageSize(s); setPage(1); }}
      />

      <RunPreviewDrawer
        run={preview}
        inCollection={preview ? inCollection.has(preview.run_accession) : false}
        onClose={() => setPreview(null)}
        onToggle={onToggle}
      />

      <CollectionBar items={collection} />
    </div>
  );
}