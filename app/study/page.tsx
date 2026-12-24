"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useMemo, useState } from "react";

import { RunTableV2, toCollectionItem } from "@/components/RunTableV2";
import type { PublicationsAgg, V2StudyDetail } from "@/lib/api";
import {
  addItems, loadCollection, saveCollection, toggleItem, type CollectionItem,
} from "@/lib/collection";
import { useQuery } from "@/lib/useQuery";

export default function StudyPage() {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <StudyInner />
    </Suspense>
  );
}

function StudyInner() {
  const id = useSearchParams().get("id");
  const { data: study, error } = useQuery<V2StudyDetail>(
    id ? `/v2/studies/${id}` : null,
  );
  // O9 — publications linked to this study (R2 aggregate, zero D1 reads).
  const publications = useQuery<PublicationsAgg>("/v2/stats/publications");
  const pubProject = publications.data?.projects?.[id ?? ""];
  const [collection, setCollection] = useState<CollectionItem[]>(loadCollection);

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

  if (!id) return <p>No study accession given.</p>;
  if (error) return <p className="text-danger">{error}</p>;
  if (!study) return <p>Loading…</p>;

  const sampleCount = new Set(
    study.runs.map((r) => r.biosample_accession).filter(Boolean),
  ).size;

  const addAll = () => {
    setCollection((prev) => {
      const next = addItems(prev, study.runs.map(toCollectionItem));
      saveCollection(next);
      return next;
    });
  };

  return (
    <div className="space-y-4">
      <Link className="text-sm text-[var(--text-dim)] hover:text-[var(--accent)]" href="/search">
        ← Back to search
      </Link>
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">{study.accession}</h1>
          {study.title && <p className="text-dim">{study.title}</p>}
          <p className="text-sm text-dim">
            {sampleCount.toLocaleString()} samples · {study.runs.length.toLocaleString()} runs
            {study.submitted_date ? ` · submitted ${study.submitted_date.slice(0, 10)}` : ""}
            {study.submitter ? " · " : ""}
            {study.submitter && (
              <Link className="link" href={`/institution?name=${encodeURIComponent(study.submitter)}`}>
                {study.submitter}
              </Link>
            )}
          </p>
        </div>
        <button className="btn shrink-0" onClick={addAll} disabled={study.runs.length === 0}>
          Add all runs to collection
        </button>
      </div>
      {study.abstract && (
        <div className="card p-4">
          <h2 className="mb-1 font-semibold">Abstract</h2>
          <p className="text-sm whitespace-pre-wrap text-[var(--text-dim)]">{study.abstract}</p>
        </div>
      )}
      <div className="card p-4">
        <h2 className="mb-2 font-semibold">Publications &amp; impact</h2>
        {publications.error ? (
          <p className="text-sm text-[var(--text-dim)]">
            Publication data not built yet — the weekly literature job
            (Europe PMC + NCBI + OpenAlex) has not run for this dataset.
          </p>
        ) : !publications.data ? (
          <p className="text-sm text-[var(--text-dim)]">Loading…</p>
        ) : pubProject?.papers?.length ? (
          <>
            <p className="mb-3 text-sm text-[var(--text-dim)]">
              {pubProject.papers.length} linked paper
              {pubProject.papers.length > 1 ? "s" : ""}
              {publications.data.generated_at
                ? ` · updated ${publications.data.generated_at.slice(0, 10)}`
                : ""}
            </p>
            <ul className="space-y-3">
              {pubProject.papers.map((p, i) => {
                const cites = p.citations ?? 0;
                return (
                  <li key={p.pmid ?? p.doi ?? i} className="text-sm">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {p.title ? (
                        <a
                          className="link font-medium"
                          href={p.doi
                            ? `https://doi.org/${p.doi}`
                            : `https://pubmed.ncbi.nlm.nih.gov/${p.pmid ?? ""}/`}
                        >
                          {p.title}
                        </a>
                      ) : (
                        <span className="font-medium">PubMed {p.pmid}</span>
                      )}
                      {p.sources.includes("formal") && (
                        <span className="badge badge-accent"
                          title="Formally linked via NCBI BioProject→PubMed">
                          formal
                        </span>
                      )}
                      {p.sources.includes("mention") && (
                        <span className="badge"
                          title="Found in Europe PMC text mentions (data-availability statements)">
                          mention
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[var(--text-dim)]">
                      {[p.journal, p.year || null,
                        p.citations != null
                          ? `${cites} citation${cites === 1 ? "" : "s"}`
                          : null]
                        .filter(Boolean).join(" · ")}
                    </p>
                    <p className="mt-0.5 flex gap-3 text-xs">
                      {p.pmid && (
                        <a className="link" href={`https://pubmed.ncbi.nlm.nih.gov/${p.pmid}/`}>
                          PubMed
                        </a>
                      )}
                      {p.pmcid && (
                        <a className="link"
                          href={`https://www.ncbi.nlm.nih.gov/pmc/articles/${p.pmcid}/`}>
                          PMC
                        </a>
                      )}
                      {p.doi && (
                        <a className="link" href={`https://doi.org/${p.doi}`}>DOI</a>
                      )}
                    </p>
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <p className="text-sm text-[var(--text-dim)]">
            {pubProject?.error
              ? "Publication lookup failed for this project — it will retry on the next weekly run."
              : "No linked publications found yet — this data may still be in analysis. Sources: Europe PMC text mentions + NCBI formal links; absence of links is not absence of impact."}
          </p>
        )}
      </div>
      <div className="card overflow-x-auto p-0">
        <RunTableV2 runs={study.runs} inCollection={inCollection} onToggle={onToggle} />
      </div>
    </div>
  );
}
