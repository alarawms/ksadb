"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState, type FormEvent } from "react";

import { CollectionBar } from "@/components/CollectionBar";
import { DensityToggle } from "@/components/DensityToggle";
import { Pagination } from "@/components/Pagination";
import { RunPreviewDrawer } from "@/components/RunPreviewDrawer";
import { RunTableV2 } from "@/components/RunTableV2";
import { SemanticMatches } from "@/components/SemanticMatches";
import { V2Filters } from "@/components/V2Filters";
import type { V2FacetsResponse, V2Run, V2SearchResponse } from "@/lib/api";
import {
  loadCollection, saveCollection, toggleItem, type CollectionItem,
} from "@/lib/collection";
import type { SemanticMatch } from "@/lib/semanticMatch";
import { useDebounced } from "@/lib/useDebounced";
import { useQuery } from "@/lib/useQuery";

// Saudi scope: country=SA by default (the stack holds the ENA Saudi slice;
// NULL-country samples appear only when the user clears the Country filter).
const DEFAULT_FILTERS: Record<string, string> = { country: "SA" };

const EMPTY_FACETS: V2FacetsResponse = {
  countries: [], platforms: [], strategies: [], submitters: [], organisms: [],
};

type Sort = "date_asc" | "date_desc";

async function postJson(path: string, body: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.json();
}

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

  // The single primary search path (audit ⑥): one input for accessions,
  // organism names AND plain-language questions. The top-bar search feeds
  // this page via ?q=; the structured TEXT field moved behind Advanced.
  const [primary, setPrimary] = useState(() => sp.get("q") ?? "");
  const [nlMatches, setNlMatches] = useState<SemanticMatch[] | null>(null);
  const [nlError, setNlError] = useState<string | null>(null);
  const [nlLoading, setNlLoading] = useState(false);
  const [advanced, setAdvanced] = useState(() => Boolean(sp.get("q")));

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

  const submitPrimary = async (e: FormEvent) => {
    e.preventDefault();
    const text = primary.trim();
    setPage(1);
    if (!text) {
      setFilters({ ...DEFAULT_FILTERS });
      setNlMatches(null);
      setNlError(null);
      return;
    }
    setNlLoading(true);
    setNlError(null);
    try {
      // Parse into structured filters; the extractor needs the Cloudflare AI
      // binding (production). Off-stack it answers {} and we fall back to the
      // raw-text `q` filter — phrase LIKE still matches organism names/titles.
      const parsed = await postJson("/api/v2/parse-query", { query: text });
      const extracted = (parsed?.filters as Record<string, string> | undefined) ?? {};
      const next: Record<string, string> = { ...DEFAULT_FILTERS };
      for (const [k, v] of Object.entries(filters)) {
        if (k !== "q" && v) next[k] = v; // carry structured facet selections
      }
      Object.assign(next, extracted);
      if (Object.keys(extracted).length === 0) next.q = text;
      setFilters(next);

      // 3+ words: also run the semantic pass (embeddings work off-stack).
      const looksNL = text.split(/\s+/).length >= 3;
      if (looksNL) {
        const similar = await postJson("/api/v2/semantic", { query: text });
        if (similar?.error) {
          setNlError(
            typeof similar.message === "string" ? similar.message : "Semantic search failed",
          );
          setNlMatches(null);
        } else {
          setNlMatches((similar?.matches as SemanticMatch[] | undefined) ?? []);
        }
      } else {
        setNlMatches(null);
      }
    } catch (err) {
      setNlError(String(err));
      setNlMatches(null);
    } finally {
      setNlLoading(false);
    }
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

      <form className="card flex items-center gap-2 p-4" onSubmit={submitPrimary}>
        <input
          className="input w-full"
          value={primary}
          onChange={(e) => setPrimary(e.target.value)}
          placeholder="Search accessions, organisms, submitters… or ask in plain language — e.g. Saudi camel WGS from 2022"
          aria-label="Search"
        />
        <button className="btn shrink-0" type="submit" disabled={nlLoading}>
          {nlLoading ? "Searching…" : "Search"}
        </button>
      </form>
      <p className="text-xs text-[var(--text-dim)]">
        Accessions and organism names search directly. Plain-language questions
        are parsed into filters and matched semantically.
      </p>

      <div>
        <button
          type="button"
          onClick={() => setAdvanced((a) => !a)}
          aria-expanded={advanced}
          className="text-xs text-[var(--text-dim)] hover:underline"
        >
          {advanced ? "▾ Hide advanced filters" : "▸ Advanced filters"}
        </button>
      </div>
      <V2Filters
        value={filters}
        onChange={change}
        facets={facets.data ?? EMPTY_FACETS}
        advanced={advanced}
      />

      <div className="flex items-center justify-between gap-3">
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
        <DensityToggle />
      </div>
      {error && <p className="text-danger">{error}</p>}
      {nlError && <p className="text-danger">{nlError}</p>}
      <div className="card max-h-[75vh] overflow-auto p-0">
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

      <SemanticMatches matches={nlMatches ?? []} />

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