"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";

import { toCollectionItem } from "@/components/RunTableV2";
import {
  loadCollection, saveCollection, toggleItem, type CollectionItem,
} from "@/lib/collection";
import { useQuery } from "@/lib/useQuery";
import type { RecordOut, SearchResponse, V2SearchResponse } from "@/lib/api";
import { formatBases, formatMb } from "@/lib/format";
import { RunsTable } from "@/components/RunsTable";
import { PapersList } from "@/components/PapersList";
import type { SampleMetaRow } from "@/lib/exporters";

export default function RunPage() {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <RunInner />
    </Suspense>
  );
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex gap-2">
      <dt className="w-32 shrink-0 text-sm text-[var(--text-dim)]">{label}</dt>
      <dd className="text-sm">{value}</dd>
    </div>
  );
}

function ExternalLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a className="btn" href={href} target="_blank" rel="noreferrer">
      {children} ↗
    </a>
  );
}

function RelatedRuns({ title, query, exclude }: { title: string; query: string | null; exclude: string }) {
  const { data } = useQuery<SearchResponse>(query);
  const runs = (data?.items ?? []).filter((r) => r.run_accession !== exclude);
  if (!query || !data || runs.length === 0) return null;
  return (
    <div className="card p-0">
      <div className="flex items-baseline justify-between border-b p-3"
        style={{ borderColor: "var(--border)" }}>
        <h3 className="font-semibold">{title}</h3>
        <span className="text-xs text-[var(--text-dim)]">{data.total.toLocaleString()} runs</span>
      </div>
      <div className="overflow-x-auto">
        <RunsTable runs={runs} />
      </div>
    </div>
  );
}

/**
 * Quick-add (audit item 8): prefers the v2 record — it carries FASTQ paths
 * and study context — and falls back to the v1 record fields when the run
 * sits outside the Saudi v2 slice (FTP-less items are skipped by the
 * curl/samplesheet exports with an honest count).
 */
function QuickAdd({ record }: { record: RecordOut }) {
  const [inCol, setInCol] = useState(() =>
    typeof window !== "undefined" &&
    loadCollection().some((i) => i.accession === record.run_accession));
  const [busy, setBusy] = useState(false);

  const toggle = async () => {
    setBusy(true);
    try {
      let item: CollectionItem | null = null;
      try {
        const res = await fetch(
          `/api/v2/search?q=${encodeURIComponent(record.run_accession)}&page_size=5`);
        if (res.ok) {
          const data = (await res.json()) as V2SearchResponse;
          const hit = data.items.find((r) => r.run_accession === record.run_accession);
          if (hit) item = toCollectionItem(hit);
        }
      } catch { /* fetch failed — fall through to the v1 fallback */ }
      if (!item) {
        item = {
          accession: record.run_accession,
          type: "run",
          fastq_ftp: null,
          fastq_md5: null,
          fastq_bytes: record.file_size_mb ? Math.round(record.file_size_mb * 1e6) : 0,
          organism: record.organism,
          country: null,
          study_accession: record.bioproject_accession,
          study_title: null,
          library_strategy: record.library_strategy,
        };
      }
      const next = toggleItem(loadCollection(), item);
      saveCollection(next);
      setInCol(next.some((i) => i.accession === record.run_accession));
    } finally {
      setBusy(false);
    }
  };

  return (
    <button className="btn" onClick={toggle} disabled={busy}
      title={inCol
        ? "Remove this run from your collection"
        : "Add to collection (FASTQ paths come from the v2 record when available)"}>
      {busy ? "…" : inCol ? "✓ In collection" : "+ Add to collection"}
    </button>
  );
}

function RunInner() {
  const id = useSearchParams().get("id");
  const { data: record, error } = useQuery<RecordOut>(id ? `/records/${id}` : null);
  const [sampleMeta, setSampleMeta] = useState<SampleMetaRow | null>(null);

  // Sample-level descriptive fields (tissue, host, collection date, coords)
  // live in the samples table; fetch them for this one run via the batch
  // sample-metadata endpoint. Supplementary — degrade silently on failure.
  useEffect(() => {
    const acc = record?.run_accession;
    if (!acc) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/v2/sample-metadata", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ accessions: [acc] }),
        });
        if (!res.ok) return;
        const data = (await res.json()) as { items?: SampleMetaRow[] };
        if (!cancelled && Array.isArray(data.items) && data.items.length) {
          setSampleMeta(data.items[0]);
        }
      } catch { /* degrade: no sample card */ }
    })();
    return () => { cancelled = true; };
  }, [record?.run_accession]);

  if (!id) return <p>No run accession given.</p>;
  if (error) return <p style={{ color: "var(--danger)" }}>{error}</p>;
  if (!record) return <p>Loading…</p>;

  const bp = record.bioproject_accession;
  const bs = record.biosample_accession;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-mono text-2xl font-bold">{record.run_accession}</h1>
          <p className="text-[var(--text-dim)]">{record.organism ?? "Unknown organism"}</p>
          <div className="mt-2 inline-flex gap-1">
            {record.is_saudi_submitter && <span className="badge badge-accent">Saudi</span>}
            {record.is_pathogen && <span className="badge badge-accent">Pathogen</span>}
            {record.is_wgs && <span className="badge">WGS</span>}
            <span className="badge">{record.source}</span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <QuickAdd record={record} />
          <ExternalLink href={record.ncbi_url}>NCBI SRA</ExternalLink>
          <ExternalLink href={record.ena_url}>ENA</ExternalLink>
          {bp && <ExternalLink href={`https://www.ncbi.nlm.nih.gov/bioproject/${bp}`}>BioProject</ExternalLink>}
          {bs && <ExternalLink href={`https://www.ncbi.nlm.nih.gov/biosample/${bs}`}>BioSample</ExternalLink>}
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <dl className="card space-y-2">
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-[var(--text-dim)]">Sequencing</h3>
          <Field label="Platform" value={record.platform ?? "—"} />
          <Field label="Instrument" value={record.instrument_model ?? "—"} />
          <Field label="Strategy" value={record.library_strategy ?? "—"} />
          <Field label="Source" value={record.library_source ?? "—"} />
        </dl>
        <dl className="card space-y-2">
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-[var(--text-dim)]">Submission</h3>
          <Field label="Center" value={record.center_name ?? "—"} />
          <Field label="Institution" value={
            record.institution_name ? (
              <Link className="link"
                href={`/institution?name=${encodeURIComponent(record.institution_name)}`}>
                {record.institution_name}
              </Link>
            ) : "—"
          } />
          <Field label="Published" value={record.published_dt ?? "—"} />
          <Field label="Year" value={record.year ?? "—"} />
          <Field label="Spots" value={record.total_spots?.toLocaleString() ?? "—"} />
          <Field label="Bases" value={formatBases(record.total_bases)} />
          <Field label="File size" value={formatMb(record.file_size_mb)} />
        </dl>
        <dl className="card space-y-2">
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-[var(--text-dim)]">Identifiers</h3>
          <Field label="Run" value={<span className="font-mono">{record.run_accession}</span>} />
          <Field label="BioProject" value={bp ? (
            <Link className="link" href={`/project?id=${bp}`}>{bp}</Link>
          ) : "—"} />
          <Field label="BioSample" value={bs ? (
            <Link className="link" href={`/samples?acc=${bs}`}>{bs}</Link>
          ) : "—"} />
          <Field label="Location" value={record.geo_loc_name ?? "—"} />
          <Field label="Organization" value={record.organization_name ?? "—"} />
        </dl>
      </div>

      {sampleMeta && (sampleMeta.tissue || sampleMeta.host || sampleMeta.tax_id != null ||
        sampleMeta.country || sampleMeta.region || sampleMeta.collection_date || sampleMeta.lat_lon) && (
        <dl className="card space-y-2 p-4">
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-[var(--text-dim)]">Sample</h3>
          <div className="grid gap-2 md:grid-cols-2">
            {sampleMeta.tissue && <Field label="Tissue" value={sampleMeta.tissue} />}
            {sampleMeta.host && <Field label="Host" value={sampleMeta.host} />}
            {sampleMeta.tax_id != null && <Field label="Tax id" value={<span className="font-mono">{sampleMeta.tax_id}</span>} />}
            {sampleMeta.country && <Field label="Country" value={sampleMeta.country} />}
            {sampleMeta.region && <Field label="Region" value={sampleMeta.region} />}
            {sampleMeta.collection_date && <Field label="Collection date" value={sampleMeta.collection_date} />}
            {sampleMeta.lat_lon && <Field label="Coordinates" value={<span className="font-mono">{sampleMeta.lat_lon}</span>} />}
          </div>
        </dl>
      )}

      {(record.study_title || record.study_abstract) && (
        <div className="card space-y-2 p-4">
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--text-dim)]">Study</h3>
          {record.study_title && (
            <p className="text-sm">
              {bp ? <Link className="link" href={`/project?id=${bp}`}>{record.study_title}</Link> : record.study_title}
            </p>
          )}
          {record.study_abstract && (
            <p className="text-sm text-[var(--text-dim)]">{record.study_abstract}</p>
          )}
        </div>
      )}

      <PapersList bioproject={bp} />

      <RelatedRuns title={bp ? `Same BioProject (${bp})` : "Same BioProject"}
        query={bp ? `/search?bioproject=${bp}&page_size=10` : null} exclude={record.run_accession} />
      <RelatedRuns title={bs ? `Same BioSample (${bs})` : "Same BioSample"}
        query={bs ? `/search?biosample=${bs}&page_size=10` : null} exclude={record.run_accession} />
      <RelatedRuns title={record.institution_name ? `Same institution (${record.institution_name})` : "Same institution"}
        query={record.institution_name
          ? `/search?institution=${encodeURIComponent(record.institution_name)}&page_size=10`
          : null}
        exclude={record.run_accession} />
    </div>
  );
}
