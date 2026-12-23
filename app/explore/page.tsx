"use client";

import Link from "next/link";
import { useCallback, useMemo, useState, type FormEvent } from "react";

import { CollectionBar } from "@/components/CollectionBar";
import { DensityToggle } from "@/components/DensityToggle";
import { Pagination } from "@/components/Pagination";
import { RunPreviewDrawer } from "@/components/RunPreviewDrawer";
import { RunTableV2 } from "@/components/RunTableV2";
import { V2Filters } from "@/components/V2Filters";
import type { V2FacetsResponse, V2Run, V2SearchResponse } from "@/lib/api";
import {
  loadCollection, saveCollection, toggleItem, type CollectionItem,
} from "@/lib/collection";
import { SemanticMatches } from "@/components/SemanticMatches";
import type { SemanticMatch } from "@/lib/semanticMatch";
import { useDebounced } from "@/lib/useDebounced";
import { useQuery } from "@/lib/useQuery";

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

export default function ExplorePage() {
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<Sort>("date_desc");
  const [pageSize, setPageSize] = useState(50);
  const [groupBy, setGroupBy] = useState(false);
  const [collection, setCollection] = useState<CollectionItem[]>(loadCollection);
  const [preview, setPreview] = useState<V2Run | null>(null);
  const [semantic, setSemantic] = useState("");
  const [matches, setMatches] = useState<SemanticMatch[]>([]);
  const [semanticError, setSemanticError] = useState<string | null>(null);
  const [semanticLoading, setSemanticLoading] = useState(false);

  const facets = useQuery<V2FacetsResponse>("/v2/search/facets");

  const change = (next: Record<string, string>) => {
    setFilters(next);
    setPage(1);
  };

  const debounced = useDebounced(filters, 300);
  const qs = useMemo(() => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(debounced)) if (v) p.set(k, v);
    p.set("page", String(page));
    p.set("page_size", String(pageSize));
    p.set("sort", sort);
    return p.toString();
  }, [debounced, page, pageSize, sort]);
  const { data, error } = useQuery<V2SearchResponse>(`/v2/search?${qs}`);

  const onToggle = useCallback((item: CollectionItem) => {
    setCollection((prev) => {
      const next = toggleItem(prev, item);
      saveCollection(next);
      return next;
    });
  }, []);
  const inCollection = useMemo(
    () => new Set(collection.map((c) => c.accession)),
    [collection],
  );

  const onDateSort = useCallback((dir: "asc" | "desc") => {
    setSort(dir === "asc" ? "date_asc" : "date_desc");
    setPage(1);
  }, []);

  const runSemantic = async (e: FormEvent) => {
    e.preventDefault();
    const query = semantic.trim();
    if (!query) return;
    setSemanticLoading(true);
    setSemanticError(null);
    try {
      const [parsed, similar] = await Promise.all([
        postJson("/api/v2/parse-query", { query }),
        postJson("/api/v2/semantic", { query }),
      ]);
      const parsedFilters = parsed?.filters;
      if (parsedFilters && typeof parsedFilters === "object") {
        change({ ...filters, ...(parsedFilters as Record<string, string>) });
      }
      if (similar?.error) {
        setSemanticError(
          typeof similar.message === "string" ? similar.message : "Semantic search failed",
        );
        setMatches([]);
      } else {
        setMatches((similar?.matches as SemanticMatch[] | undefined) ?? []);
      }
    } catch (err) {
      setSemanticError(String(err));
      setMatches([]);
    } finally {
      setSemanticLoading(false);
    }
  };

  return (
    <div className="space-y-4 pb-14">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-bold">Explore</h1>
        <Link className="btn" href="/collection">Export collection</Link>
      </div>

      <form className="card flex items-center gap-2 p-4" onSubmit={runSemantic}>
        <input className="input w-full" placeholder="Ask in plain language, e.g. Saudi camel WGS from 2022"
          value={semantic} onChange={(e) => setSemantic(e.target.value)} />
        <button className="btn" type="submit" disabled={semanticLoading}>
          {semanticLoading ? "Parsing…" : "Search"}
        </button>
      </form>
      {semanticError && <p style={{ color: "var(--danger)" }}>{semanticError}</p>}

      <V2Filters value={filters} onChange={change}
        facets={facets.data ?? EMPTY_FACETS} advanced />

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
      {error && <p style={{ color: "var(--danger)" }}>{error}</p>}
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

      <SemanticMatches matches={matches} />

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