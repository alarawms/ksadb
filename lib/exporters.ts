import type { CollectionItem } from "./collection";

const ftpUrl = (f: string) => (f.startsWith("ftp.") ? `https://${f}` : f);

function withFastq(items: CollectionItem[]): { items: CollectionItem[]; skipped: number } {
  const ok = items.filter((i) => i.fastq_ftp);
  return { items: ok, skipped: items.length - ok.length };
}

export function toCurlScript(items: CollectionItem[]): string {
  const { items: ok, skipped } = withFastq(items);
  const lines = ["#!/usr/bin/env bash", "set -euo pipefail", ""];
  if (skipped) lines.push(`# skipped ${skipped} item(s) without fastq_ftp`);
  const md5s: string[] = [];
  for (const i of ok) {
    const files = i.fastq_ftp!.split(";");
    const md5 = (i.fastq_md5 ?? "").split(";");
    files.forEach((f, n) => {
      lines.push(`curl -O ${ftpUrl(f)}`);
      if (md5[n]) md5s.push(`${md5[n]}  ${f.split("/").pop()}`);
    });
  }
  if (md5s.length) {
    lines.push("", "cat > checksums.md5 <<'EOF'", ...md5s, "EOF",
      "md5sum -c checksums.md5");
  }
  return lines.join("\n") + "\n";
}

export function toSraToolsScript(items: CollectionItem[]): string {
  const accs = items.map((i) => i.accession).join(" ");
  return [
    "#!/usr/bin/env bash", "set -euo pipefail", "",
    `prefetch ${accs}`, `fasterq-dump --split-files --gzip ${accs}`, "",
  ].join("\n");
}

export function toSamplesheet(items: CollectionItem[]): string {
  const { items: ok, skipped } = withFastq(items);
  const lines = ["sample,fastq_1,fastq_2"];
  if (skipped) lines.push(`# skipped ${skipped} item(s) without fastq_ftp`);
  for (const i of ok) {
    const files = i.fastq_ftp!.split(";").map(ftpUrl);
    lines.push([i.accession, files[0] ?? "", files[1] ?? ""].join(","));
  }
  return lines.join("\n") + "\n";
}

/** Nextflow handoff: pipeline-agnostic samplesheet with the collection's
 *  provenance columns. Each pipeline maps these in its own params schema;
 *  the comment header carries the run-command template. Items without
 *  fastq_ftp are skipped and counted (same rule as every other export). */
export function toNextflowSamplesheet(items: CollectionItem[], metaRows?: SampleMetaRow[]): string {
  const { items: ok, skipped } = withFastq(items);
  const byRun = new Map((metaRows ?? []).map((r) => [r.run_accession, r]));
  const withMeta = metaRows != null;
  const cell = (v: string | null | undefined) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [
    "# KSADB collection — Nextflow samplesheet",
    "# Columns are pipeline-agnostic; map them in your pipeline's params schema.",
    ...(withMeta ? ["# Sample metadata columns (country, region, host, tissue, collection_date, lat_lon, tax_id) come from the catalog."] : []),
    "# Run: nextflow run <pipeline> -profile <slurm|singularity|pbs|lsf|k8s|awsbatch|google|docker> --input collection-nextflow.csv --outdir results",
  ];
  if (skipped) lines.push(`# skipped ${skipped} item(s) without fastq_ftp`);
  const header = ["run_accession", "fastq_1", "fastq_2", "organism", "study_accession"];
  if (withMeta) header.push("country", "region", "host", "tissue", "collection_date", "lat_lon", "tax_id");
  header.push("note");
  lines.push(header.join(","));
  for (const i of ok) {
    const files = i.fastq_ftp!.split(";").map(ftpUrl);
    const m = byRun.get(i.accession);
    const row = [
      cell(i.accession),
      cell(files[0] ?? ""),
      cell(files[1] ?? ""),
      cell(i.organism),
      cell(i.study_accession),
    ];
    if (withMeta) {
      for (const c of ["country", "region", "host", "tissue", "collection_date", "lat_lon", "tax_id"] as const) {
        const v = m ? m[c] : null;
        row.push(cell(v == null ? "" : String(v)));
      }
    }
    row.push(cell(i.note));
    lines.push(row.join(","));
  }
  return lines.join("\n") + "\n";
}

export function toManifest(items: CollectionItem[]): string {
  return JSON.stringify({ created: new Date().toISOString(), items }, null, 2);
}

/** Plain accession list — one per line (audit item 9: accessions.txt). */
export function toAccessionsTxt(items: CollectionItem[]): string {
  return items.map((i) => i.accession).join("\n") + "\n";
}

/** Flat CSV of the collection itself (not the v2 query export). */
export function toCsv(items: CollectionItem[]): string {
  const cell = (v: string | null | undefined) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = "accession,organism,country,study_accession,study_title,fastq_bytes,note";
  const lines = items.map((i) =>
    [cell(i.accession), cell(i.organism), cell(i.country), cell(i.study_accession),
     cell(i.study_title), String(i.fastq_bytes || 0), cell(i.note)].join(","));
  return [header, ...lines].join("\n") + "\n";
}


// ---- amplicon / nf-core/ampliseq export --------------------------------

/** ENA library_strategy values nf-core/ampliseq handles (the amplicon
 *  family). AMPLICON is the canonical value; 16S rRNA-seq and GBS are
 *  amplicon-family subtypes. Used only to hint and gate the export, never
 *  to mutate stored data. */
const AMPLICON_FAMILY = new Set(["AMPLICON", "16S rRNA-seq", "GBS"]);

export function ampliconStats(items: CollectionItem[]) {
  let amplicon = 0;
  let known = 0;
  for (const i of items) {
    if (!i.library_strategy) continue;
    known++;
    if (AMPLICON_FAMILY.has(i.library_strategy)) amplicon++;
  }
  return { total: items.length, known, amplicon, share: known ? amplicon / known : 0 };
}

/** nf-core/ampliseq input: sample, fastq_1, fastq_2 (fastq_2 blank for
 *  single-end). Sample IDs must start with a letter and be alnum+underscore;
 *  run accessions (SRR…) already satisfy that. FASTQ stay as ENA https URLs,
 *  matching the house style of every other export. No comment lines: the
 *  samplesheet is parsed strictly as CSV. */
export function toAmpliseqSamplesheet(items: CollectionItem[]): string {
  const { items: ok } = withFastq(items);
  // control + quant_reading are ampliseq's decontamination columns; left blank
  // because the catalog doesn't record which runs are negative controls — fill
  // them in to enable contaminant removal.
  const lines = ["sample,fastq_1,fastq_2,control,quant_reading"];
  for (const i of ok) {
    const files = i.fastq_ftp!.split(";").map(ftpUrl);
    lines.push([i.accession, files[0] ?? "", files[1] ?? "", "", ""].join(","));
  }
  return lines.join("\n") + "\n";
}

const AMPLISEQ_EXECUTORS: Record<string, { profile: string; label: string }> = {
  local: { profile: "standard", label: "this machine (local)" },
  slurm: { profile: "slurm", label: "SLURM HPC" },
  awsbatch: { profile: "awsbatch", label: "AWS Batch" },
  google: { profile: "google", label: "Google Parallel Engine" },
  k8s: { profile: "k8s", label: "Kubernetes" },
};

/** A sample's descriptive fields as returned by /api/v2/sample-metadata. */
export interface SampleMetaRow {
  run_accession: string;
  organism?: string | null;
  tax_id?: number | null;
  host?: string | null;
  tissue?: string | null;
  country?: string | null;
  region?: string | null;
  collection_date?: string | null;
  lat_lon?: string | null;
}

// QIIME2 metadata columns beyond the mandatory ID. Numeric columns (tax_id)
// are dropped by QIIME2 for grouping but kept here as descriptive context.
const META_COLUMNS = [
  "organism", "tax_id", "host", "tissue", "country", "region",
  "collection_date", "lat_lon",
] as const;

/** Build the QIIME2 metadata sheet ampliseq consumes via --metadata:
 *  tab-separated, first column ID matching the samplesheet's sample IDs
 *  (the run accessions), one row per exported run. A row is emitted for
 *  every run with a FASTQ path so the sheet and samplesheet stay in sync;
 *  fields with no data are left blank (QIIME2 treats blanks as absent). */
export function buildAmpliconMetadataTsv(
  items: CollectionItem[],
  metaRows: SampleMetaRow[],
): string {
  const byRun = new Map(metaRows.map((r) => [r.run_accession, r]));
  const lines = [["ID", ...META_COLUMNS].join("\t")];
  for (const i of items) {
    if (!i.fastq_ftp) continue;
    const m = byRun.get(i.accession);
    const cells = [i.accession];
    for (const c of META_COLUMNS) {
      const v = m ? m[c] : null;
      cells.push(v == null ? "" : String(v));
    }
    lines.push(cells.join("\t"));
  }
  return lines.join("\n") + "\n";
}

/** Self-contained nf-core/ampliseq run script: fetches the FASTQ from ENA,
 *  writes an ampliseq samplesheet (and, when metadataTsv is given, a QIIME2
 *  metadata sheet wired to --metadata), then runs the pipeline on the chosen
 *  executor. Edit EXEC_PROFILE to re-target. ampliseq expects one amplicon
 *  type per sheet, and single-end runs need --single_end. */
export function toAmpliseqRunScript(
  items: CollectionItem[],
  executor: string,
  metadataTsv?: string,
): string {
  const { items: ok, skipped } = withFastq(items);
  const ex = AMPLISEQ_EXECUTORS[executor] ?? AMPLISEQ_EXECUTORS.slurm;
  const hasMeta = Boolean(metadataTsv && metadataTsv.trim());
  const lines: string[] = [
    "#!/usr/bin/env bash",
    "# nf-core/ampliseq — KSADB amplicon collection export.",
    `# ${ok.length} run(s) with FASTQ · executor: ${ex.label} (-profile ${ex.profile}).`,
    "#",
    "# Needs Nextflow >= 24.10 and a container engine (Singularity/Apptainer or Docker).",
    "# Fetches FASTQ from ENA, writes the samplesheet" + (hasMeta ? " + sample metadata" : "") + ", then runs the pipeline.",
    "# Re-target by editing EXEC_PROFILE: standard | slurm | awsbatch | google | k8s.",
    "",
    "set -euo pipefail",
    "",
    `EXEC_PROFILE=${ex.profile}`,
    "OUTDIR=results",
    "FASTQ_DIR=fastq",
    "SHEET=ampliseq-samplesheet.csv",
  ];
  if (hasMeta) lines.push("METADATA=ampliseq-metadata.tsv");
  lines.push(
    "",
    'mkdir -p "$FASTQ_DIR" "$OUTDIR"',
    "",
    "# 1) FASTQ from ENA (public, no key).",
  );
  const sheet = ["sample,fastq_1,fastq_2,control,quant_reading"];
  for (const i of ok) {
    const files = i.fastq_ftp!.split(";").map(ftpUrl);
    const names = files.map((u) => u.split("/").pop() ?? u);
    files.forEach((u, n) => lines.push(`curl -s -L -o "$FASTQ_DIR/${names[n]}" "${u}"`));
    sheet.push([i.accession, `fastq/${names[0]}`, names[1] ? `fastq/${names[1]}` : "", "", ""].join(","));
  }
  if (skipped) lines.push(`# skipped ${skipped} item(s) without fastq_ftp`);
  lines.push(
    "",
    "# 2) Samplesheet (local paths). Single-end runs: add --single_end below.",
    "cat > \"$SHEET\" <<'EOF'",
    ...sheet,
    "EOF",
  );
  if (hasMeta) {
    lines.push(
      "",
      "# 2b) Sample metadata (QIIME2 format; feeds ampliseq --metadata).",
      "cat > \"$METADATA\" <<'EOF'",
      ...(metadataTsv as string).replace(/\n+$/, "").split("\n"),
      "EOF",
    );
  }
  lines.push(
    "",
    "# 3) Run.",
    `nextflow run nf-core/ampliseq -profile "$EXEC_PROFILE" --input "$SHEET"` +
      (hasMeta ? ` --metadata "$METADATA"` : "") +
      ` --outdir "$OUTDIR"`,
    "",
  );
  return lines.join("\n") + "\n";
}