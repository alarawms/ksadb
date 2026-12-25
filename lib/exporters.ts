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
export function toNextflowSamplesheet(items: CollectionItem[]): string {
  const { items: ok, skipped } = withFastq(items);
  const cell = (v: string | null | undefined) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [
    "# KSADB collection — Nextflow samplesheet",
    "# Columns are pipeline-agnostic; map them in your pipeline's params schema.",
    "# Run: nextflow run <pipeline> -profile <slurm|singularity|pbs|lsf|k8s|awsbatch|google|docker> --input collection-nextflow.csv --outdir results",
  ];
  if (skipped) lines.push(`# skipped ${skipped} item(s) without fastq_ftp`);
  lines.push("run_accession,fastq_1,fastq_2,organism,study_accession,note");
  for (const i of ok) {
    const files = i.fastq_ftp!.split(";").map(ftpUrl);
    lines.push(
      [
        cell(i.accession),
        cell(files[0] ?? ""),
        cell(files[1] ?? ""),
        cell(i.organism),
        cell(i.study_accession),
        cell(i.note),
      ].join(","),
    );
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
