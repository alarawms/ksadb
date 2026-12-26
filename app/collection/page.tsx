"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import {
  collectionBytes, loadCollection, loadNamedCollections, saveCollection,
  saveNamedCollections, type CollectionItem, type NamedCollections,
} from "@/lib/collection";
import {
  ampliconStats, buildAmpliconMetadataTsv, toAccessionsTxt, toAmpliseqRunScript,
  toAmpliseqSamplesheet, toCsv, toCurlScript, toManifest, toNextflowSamplesheet,
  toSamplesheet, toSraToolsScript, type SampleMetaRow,
} from "@/lib/exporters";
import { formatGb } from "@/lib/format";

const EXPORTERS = {
  curl: { label: "curl script", file: "collection-curl.sh", render: toCurlScript },
  "sra-tools": { label: "sra-tools script", file: "collection-sra-tools.sh", render: toSraToolsScript },
  samplesheet: { label: "samplesheet (CSV)", file: "collection-samplesheet.csv", render: toSamplesheet },
  nextflow: { label: "Nextflow samplesheet (CSV)", file: "collection-nextflow.csv", render: toNextflowSamplesheet },
  accessions: { label: "accessions.txt", file: "collection-accessions.txt", render: toAccessionsTxt },
  csv: { label: "CSV (collection)", file: "collection.csv", render: toCsv },
  manifest: { label: "JSON manifest", file: "collection-manifest.json", render: toManifest },
} as const;

type ExportKind = keyof typeof EXPORTERS;
type GroupBy = "type" | "study";

export default function CollectionPage() {
  const [items, setItems] = useState<CollectionItem[]>(loadCollection);
  const [exportKind, setExportKind] = useState<ExportKind>("curl");
  const [groupBy, setGroupBy] = useState<GroupBy>("type");
  const [named, setNamed] = useState<NamedCollections>(loadNamedCollections);
  const [saveName, setSaveName] = useState("");
  const [importError, setImportError] = useState<string | null>(null);
  // Nextflow handoff controls (executor profile + pipeline for the command preview)
  const [nfProfile, setNfProfile] = useState("slurm");
  const [nfPipeline, setNfPipeline] = useState("nf-core/mag");
  // Amplicon export (nf-core/ampliseq): executor baked into the run script.
  const [ampExecutor, setAmpExecutor] = useState("slurm");
  const [ampBusy, setAmpBusy] = useState(false);
  const [ampNote, setAmpNote] = useState<string | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);
  const amp = useMemo(() => ampliconStats(items), [items]);

  // Replicate heuristic (audit item 9): same study + same organism appearing
  // more than once in the collection is worth a second look before export —
  // the dashboard pass flagged duplicate study/submitter entries in the data.
  const replicateKeys = useMemo(() => {
    const counts = new Map<string, number>();
    for (const i of items) {
      if (!i.study_accession || !i.organism) continue;
      const k = `${i.study_accession}|${i.organism}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return new Set(
      [...counts.entries()].filter(([, n]) => n >= 2).map(([k]) => k),
    );
  }, [items]);

  const grouped = useMemo(() => {
    if (groupBy === "type") {
      const byType = new Map<string, CollectionItem[]>();
      for (const item of items) {
        const list = byType.get(item.type) ?? [];
        list.push(item);
        byType.set(item.type, list);
      }
      return [...byType.entries()].map(([type, list]) => ({
        key: type,
        title: `${type}s`,
        studyKey: null as string | null,
        studyTitle: null as string | null,
        list,
      }));
    }
    const byStudy = new Map<string, { title: string | null; list: CollectionItem[] }>();
    for (const item of items) {
      const k = item.study_accession ?? "";
      const entry = byStudy.get(k) ?? { title: item.study_title ?? null, list: [] as CollectionItem[] };
      entry.list.push(item);
      byStudy.set(k, entry);
    }
    return [...byStudy.entries()].map(([study, entry]) => ({
      key: study || "ungrouped",
      title: study ? study : "No study context",
      studyKey: study || null,
      studyTitle: entry.title,
      list: entry.list,
    }));
  }, [items, groupBy]);

  const summary = useMemo(() => {
    const organisms = new Set(items.map((i) => i.organism).filter(Boolean));
    const countries = new Set(items.map((i) => i.country).filter(Boolean));
    const withFtp = items.filter((i) => i.fastq_ftp).length;
    return `${items.length} ${items.length === 1 ? "item" : "items"}, ~${formatGb(collectionBytes(items))}, ${organisms.size} organisms, ${countries.size} countries, ${withFtp} with FASTQ paths`;
  }, [items]);

  // Export-readiness cue (audit item 10): a live look at what the selected
  // format will produce — first lines only, rendered client-side.
  const preview = useMemo(() => {
    try {
      return EXPORTERS[exportKind].render(items).split("\n").slice(0, 6).join("\n");
    } catch {
      return "(preview unavailable)";
    }
  }, [items, exportKind]);

  const removeItem = (accession: string) => {
    setItems((prev) => {
      const next = prev.filter((i) => i.accession !== accession);
      saveCollection(next);
      return next;
    });
  };

  const setNote = (accession: string, note: string) => {
    setItems((prev) => {
      const next = prev.map((i) =>
        i.accession === accession ? { ...i, note: note.trim() || undefined } : i);
      saveCollection(next);
      return next;
    });
  };

  const namedNames = Object.keys(named).sort();

  const saveNamed = () => {
    const name = saveName.trim();
    if (!name || items.length === 0) return;
    const next = { ...named, [name]: items };
    saveNamedCollections(next);
    setNamed(next);
    setSaveName("");
  };

  const loadNamed = (name: string) => {
    const saved = named[name];
    if (!saved) return;
    if (!window.confirm(`Replace the current collection with "${name}" (${saved.length} items)?`)) return;
    setItems(saved);
    saveCollection(saved);
  };

  const deleteNamed = (name: string) => {
    const next = { ...named };
    delete next[name];
    saveNamedCollections(next);
    setNamed(next);
  };

  // JSON import: accepts a bare array or the manifest shape ({created,
  // items}); every field is coerced, items without an accession are dropped.
  const importJson = async (file: File) => {
    setImportError(null);
    try {
      const parsed = JSON.parse(await file.text());
      const arr = Array.isArray(parsed) ? parsed : parsed?.items;
      if (!Array.isArray(arr)) {
        throw new Error("file is not a collection (expected an array or {items: […]})");
      }
      const clean: CollectionItem[] = arr
        .filter((i) => i && typeof i.accession === "string" && i.accession)
        .map((i) => ({
          accession: i.accession,
          type: "run",
          fastq_ftp: typeof i.fastq_ftp === "string" ? i.fastq_ftp : null,
          fastq_md5: typeof i.fastq_md5 === "string" ? i.fastq_md5 : null,
          fastq_bytes: Number(i.fastq_bytes) || 0,
          organism: typeof i.organism === "string" ? i.organism : null,
          country: typeof i.country === "string" ? i.country : null,
          study_accession: typeof i.study_accession === "string" ? i.study_accession : null,
          study_title: typeof i.study_title === "string" ? i.study_title : null,
          note: typeof i.note === "string" && i.note ? i.note : undefined,
          library_strategy: typeof i.library_strategy === "string" ? i.library_strategy : null,
        }));
      if (!clean.length) throw new Error("no valid items with accessions in the file");
      if (!window.confirm(`Import ${clean.length} items — this REPLACES the current collection. Continue?`)) return;
      setItems(clean);
      saveCollection(clean);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err));
    }
  };

  const clearAll = () => {
    if (!window.confirm(`Remove all ${items.length} items from the collection?`)) return;
    setItems(() => {
      saveCollection([]);
      return [];
    });
  };

  const fetchSampleMetadata = async (accessions: string[]): Promise<SampleMetaRow[] | null> => {
    try {
      const res = await fetch("/api/v2/sample-metadata", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ accessions }),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { items?: SampleMetaRow[] };
      return Array.isArray(data.items) ? data.items : null;
    } catch {
      return null;
    }
  };

  const download = async () => {
    setExportBusy(true);
    setExportNote(null);
    try {
      let text: string;
      if (exportKind === "nextflow") {
        const accessions = items.filter((i) => i.fastq_ftp).map((i) => i.accession);
        const metaRows = accessions.length ? await fetchSampleMetadata(accessions) : null;
        if (!metaRows && accessions.length) {
          setExportNote("Couldn't reach the metadata service, so the Nextflow samplesheet has no sample metadata columns filled in.");
        }
        text = toNextflowSamplesheet(items, metaRows ?? []);
      } else {
        text = EXPORTERS[exportKind].render(items);
      }
      const blob = new Blob([text], { type: "text/plain" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = EXPORTERS[exportKind].file;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setExportBusy(false);
    }
  };

  const downloadAmp = async (kind: "sheet" | "script" | "metadata") => {
    setAmpBusy(true);
    setAmpNote(null);
    try {
      const withFtp = items.filter((i) => i.fastq_ftp);
      const accessions = withFtp.map((i) => i.accession);
      let metaRows: SampleMetaRow[] | null = null;
      if (kind !== "sheet" && accessions.length) {
        metaRows = await fetchSampleMetadata(accessions);
        if (!metaRows) {
          setAmpNote("Couldn't reach the metadata service, so this export has no sample metadata. The pipeline still runs but skips metadata-driven analysis (barplots, diversity).");
        }
      }
      const metadataTsv = metaRows ? buildAmpliconMetadataTsv(items, metaRows) : "";
      let text: string;
      let file: string;
      if (kind === "sheet") {
        text = toAmpliseqSamplesheet(items);
        file = "ampliseq-samplesheet.csv";
      } else if (kind === "metadata") {
        text = metadataTsv || buildAmpliconMetadataTsv(items, []);
        file = "ampliseq-metadata.tsv";
      } else {
        text = toAmpliseqRunScript(items, ampExecutor, metadataTsv || undefined);
        file = "run-ampliseq.sh";
      }
      const blob = new Blob([text], { type: "text/plain" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = file;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setAmpBusy(false);
    }
  };

  const namedCard = (
    <div className="card space-y-3 p-4">
      <h2 className="font-semibold">Named collections</h2>
      <div className="flex flex-wrap items-center gap-2">
        <input className="input w-64" placeholder="Name this collection…" value={saveName}
          aria-label="Name for the current collection"
          onChange={(e) => setSaveName(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") saveNamed(); }} />
        <button className="btn" onClick={saveNamed}
          disabled={!saveName.trim() || items.length === 0}>
          Save current
        </button>
        <label className="btn cursor-pointer">
          Import JSON
          <input type="file" accept=".json,application/json" className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void importJson(f);
              e.target.value = "";
            }} />
        </label>
      </div>
      {importError && (
        <p className="text-xs" style={{ color: "var(--danger)" }}>{importError}</p>
      )}
      {namedNames.length === 0 ? (
        <p className="text-xs text-[var(--text-dim)]">
          No saved collections yet — save the current selection to reuse or share it later.
        </p>
      ) : (
        <ul className="space-y-1">
          {namedNames.map((name) => (
            <li key={name} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">{name}</span>
              <span className="text-[var(--text-dim)]">{named[name].length} items</span>
              <button className="btn ml-auto px-2 py-1" onClick={() => loadNamed(name)}>Load</button>
              <button className="btn px-2 py-1" onClick={() => deleteNamed(name)}
                aria-label={`Delete saved collection ${name}`}>Delete</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  if (items.length === 0) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold">Collection</h1>
        <div className="card space-y-3 p-6">
          <p className="font-semibold">Your collection is empty.</p>
          <p className="text-sm text-[var(--text-dim)]">
            Add runs from the search results (tick a row, or use the + button),
            from a run's preview drawer, or from any run detail page. Then
            manage them here — notes, grouping, replicate checks — and export
            as a curl script, sra-tools script, samplesheet, accessions list,
            CSV or JSON manifest.
          </p>
          <div className="flex gap-2">
            <Link className="btn" href="/search">Browse runs to add</Link>
            <Link className="btn" href="/explore">Ask in plain language</Link>
          </div>
        </div>
        {namedCard}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-bold">Collection</h1>
        <button className="btn" onClick={clearAll}>Clear all</button>
      </div>
      <p className="text-sm text-[var(--text-dim)]">{summary}</p>
      {items.some((i) => !i.fastq_ftp) && (
        <p className="text-xs text-[var(--text-dim)]">
          Items without FASTQ paths are skipped by the curl and samplesheet exports.
        </p>
      )}

      <div className="card space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-sm" htmlFor="export-as">Export as</label>
          <select id="export-as" className="input" value={exportKind}
            onChange={(e) => setExportKind(e.target.value as ExportKind)}>
            {Object.entries(EXPORTERS).map(([kind, e]) => (
              <option key={kind} value={kind}>{e.label}</option>
            ))}
          </select>
          <button className="btn" onClick={download} disabled={exportBusy}>
            {exportBusy ? "Preparing…" : "Download"}
          </button>
          <span className="ml-auto text-xs text-[var(--text-dim)]">
            {items.length} items · ~{formatGb(collectionBytes(items))}
          </span>
        </div>
        {exportNote && (
          <p className="text-xs" style={{ color: "var(--danger)" }}>{exportNote}</p>
        )}
        <details>
          <summary className="cursor-pointer text-xs text-[var(--text-dim)]">
            Format preview (first lines)
          </summary>
          <pre className="mt-2 max-h-40 overflow-auto rounded p-3 text-xs"
            style={{ background: "var(--surface-2)" }}>{preview || "(empty)"}</pre>
        </details>
        {exportKind === "nextflow" && (
          <div
            className="space-y-2 border-t pt-3"
            style={{ borderColor: "var(--border)" }}
          >
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs text-[var(--text-dim)]" htmlFor="nf-profile">
                Run with
              </label>
              <select
                id="nf-profile"
                className="input"
                value={nfProfile}
                onChange={(e) => setNfProfile(e.target.value)}
              >
                <option value="slurm">SLURM (HPC)</option>
                <option value="singularity">Singularity/Apptainer</option>
                <option value="pbs">PBS</option>
                <option value="lsf">LSF</option>
                <option value="k8s">Kubernetes</option>
                <option value="awsbatch">AWS Batch</option>
                <option value="google">Google Parallel Engine</option>
                <option value="docker">Docker (local)</option>
              </select>
              <select
                className="input"
                aria-label="Pipeline"
                value={nfPipeline}
                onChange={(e) => setNfPipeline(e.target.value)}
              >
                <option value="nf-core/mag">nf-core/mag</option>
                <option value="nf-core/taxprofiler">nf-core/taxprofiler</option>
                <option value="nf-core/ampliseq">nf-core/ampliseq</option>
                <option value="nf-core/rnaseq">nf-core/rnaseq</option>
              </select>
            </div>
            <pre
              className="overflow-x-auto rounded border p-2 font-mono text-xs"
              style={{ background: "var(--surface-2)", borderColor: "var(--border)" }}
            >
{`nextflow run ${nfPipeline} -profile ${nfProfile} \\
  --input collection-nextflow.csv --outdir results`}
            </pre>
            <p className="text-xs text-[var(--text-dim)]">
              The downloaded samplesheet adds sample metadata columns (country, region,
              host, tissue, collection date, coordinates, tax id) fetched from the
              catalog — map them in your pipeline's params schema.
            </p>
            <Link href="/pipelines" className="link text-xs">
              Pipeline catalog & profile notes →
            </Link>
          </div>
        )}
      </div>

      {amp.amplicon > 0 && (
        <div className="card space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-semibold">nf-core/ampliseq workflow</h2>
            <span className="badge badge-accent">
              {amp.amplicon} amplicon run{amp.amplicon === 1 ? "" : "s"}
            </span>
          </div>
          <p className="text-sm text-[var(--text-dim)]">
            A ready-to-run handoff for this collection. The run script fetches the
            FASTQ from ENA, writes an ampliseq samplesheet, pulls each sample's
            metadata (organism, tissue, host, location, collection date) from the
            catalog, and runs nf-core/ampliseq on the executor you pick with that
            metadata passed via <code className="font-mono">--metadata</code> for
            downstream diversity analysis. ampliseq expects one amplicon type per
            sheet; add <code className="font-mono">--single_end</code> for single-end reads.
          </p>
          <p className="text-xs text-[var(--text-dim)]">
            The samplesheet includes blank <code className="font-mono">control</code> and{" "}
            <code className="font-mono">quant_reading</code> columns for decontamination —
            mark negative controls there to enable contaminant removal.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-xs text-[var(--text-dim)]" htmlFor="amp-exec">Run on</label>
            <select id="amp-exec" className="input" value={ampExecutor}
              onChange={(e) => setAmpExecutor(e.target.value)}>
              <option value="local">Local (this machine)</option>
              <option value="slurm">SLURM (HPC)</option>
              <option value="awsbatch">AWS Batch (cloud)</option>
              <option value="google">Google Parallel Engine (cloud)</option>
              <option value="k8s">Kubernetes (cloud)</option>
            </select>
            <button className="btn btn-accent" onClick={() => downloadAmp("script")} disabled={ampBusy}>
              {ampBusy ? "Preparing…" : "Download run script"}
            </button>
            <button className="btn" onClick={() => downloadAmp("sheet")} disabled={ampBusy}>
              Samplesheet (CSV)
            </button>
            <button className="btn" onClick={() => downloadAmp("metadata")} disabled={ampBusy}>
              Metadata (TSV)
            </button>
          </div>
          {amp.known - amp.amplicon > 0 && (
            <p className="text-xs text-[var(--text-dim)]">
              Note: {amp.known - amp.amplicon} of {amp.known} runs with a known strategy
              are not amplicon. The export includes every run with a FASTQ path; keep the
              samplesheet to one amplicon type for a valid ampliseq run.
            </p>
          )}
          {ampNote && (
            <p className="text-xs" style={{ color: "var(--danger)" }}>{ampNote}</p>
          )}
        </div>
      )}

      {namedCard}

      <div className="flex items-center gap-2 text-sm">
        <span className="text-[var(--text-dim)]">Group by:</span>
        {(["type", "study"] as const).map((g) => (
          <button key={g} type="button" onClick={() => setGroupBy(g)}
            aria-pressed={groupBy === g}
            className={groupBy === g ? "link" : "hover:underline"}>
            {g}
          </button>
        ))}
      </div>

      {grouped.map((g) => (
        <div key={g.key} className="card overflow-x-auto p-0">
          <h2 className="flex items-baseline gap-2 p-3 font-semibold">
            {g.studyKey ? (
              <>
                <Link className="link font-mono" href={`/study?id=${g.studyKey}`}>{g.title}</Link>
                {g.studyTitle && (
                  <span className="truncate text-sm font-normal text-[var(--text-dim)]">
                    {g.studyTitle}
                  </span>
                )}
              </>
            ) : (
              <span className="capitalize">{g.title}</span>
            )}
            <span className="ml-auto text-sm font-normal text-[var(--text-dim)]">
              {g.list.length}
            </span>
          </h2>
          <table className="w-full text-left text-sm">
            <thead style={{ background: "var(--surface-2)", borderColor: "var(--border)" }} className="border-b">
              <tr>
                <th className="th">Accession</th>
                <th className="th">Organism</th>
                <th className="th">Country</th>
                <th className="th text-right">Size</th>
                <th className="th">Note</th>
                <th className="th" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {g.list.map((item) => {
                const replicate = Boolean(
                  item.study_accession && item.organism &&
                  replicateKeys.has(`${item.study_accession}|${item.organism}`),
                );
                return (
                  <tr key={item.accession} className="border-b hover:bg-[var(--surface-2)]"
                    style={{ borderColor: "var(--border)" }}>
                    <td className="p-2 font-mono">
                      <Link className="link" href={`/run?id=${item.accession}`}>{item.accession}</Link>
                      {replicate && (
                        <span className="badge ml-2"
                          title="Same study + organism appears more than once in your collection — check for replicate runs before exporting.">
                          ≈ replicates
                        </span>
                      )}
                    </td>
                    <td className="p-2">{item.organism ?? "—"}</td>
                    <td className="p-2">{item.country ?? "—"}</td>
                    <td className="p-2 text-right tabular-nums whitespace-nowrap">{formatGb(item.fastq_bytes)}</td>
                    <td className="p-2">
                      <input
                        className="input w-full min-w-[10rem]"
                        defaultValue={item.note ?? ""}
                        placeholder="Add a note…"
                        aria-label={`Note for ${item.accession}`}
                        onBlur={(e) => {
                          const v = e.target.value.trim();
                          if (v !== (item.note ?? "")) setNote(item.accession, v);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                        }}
                      />
                    </td>
                    <td className="p-2 text-right">
                      <button className="btn px-2 py-1" aria-label={`Remove ${item.accession}`}
                        onClick={() => removeItem(item.accession)}>
                        Remove
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}