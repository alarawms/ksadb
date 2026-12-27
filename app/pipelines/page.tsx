// Nextflow pipelines — the analysis handoff. KSADB doesn't host pipeline
// code; it turns a saved collection into the samplesheet + executor
// profiles that let ANY pipeline run on ANY HPC or cloud. Static page:
// zero D1, zero server.
import Link from "next/link";

export const metadata = {
  title: "Nextflow pipelines — KSADB",
  description:
    "Bring a KSADB collection to any HPC cluster or cloud with Nextflow: samplesheet handoff, executor profiles, and a catalog of community pipelines.",
};

const PIPELINES = [
  {
    name: "nf-core/mag",
    url: "https://nf-co.re/mag",
    blurb:
      "Metagenome assembly, binning and MAG quality assessment: the natural first step for environmental collections.",
    input: "paired & unpaired FASTQ",
  },
  {
    name: "nf-core/taxprofiler",
    url: "https://nf-co.re/taxprofiler",
    blurb:
      "Taxonomic profiling with a consensus of several classifiers, robust for mixed Saudi desert and marine samples.",
    input: "paired or unpaired FASTQ",
  },
  {
    name: "nf-core/ampliseq",
    url: "https://nf-co.re/ampliseq",
    blurb:
      "Amplicon workhorse: QC, primer removal, ASV/OTU clustering and taxonomy for 16S/18S/ITS collections.",
    input: "paired-end amplicon FASTQ",
  },
  {
    name: "nf-core/rnaseq",
    url: "https://nf-co.re/rnaseq",
    blurb:
      "RNA-seq quantification and differential expression for the human transcriptome subset.",
    input: "single or paired FASTQ",
  },
];

const PROFILES: [string, string][] = [
  ["slurm", "SLURM clusters: most university and national HPC"],
  ["singularity", "SLURM + Singularity/Apptainer containers (no root)"],
  ["pbs", "PBS/Torque clusters"],
  ["lsf", "LSF clusters"],
  ["k8s", "Kubernetes namespaces"],
  ["awsbatch", "AWS Batch: cloud without managing nodes"],
  ["google", "Google Parallel Engine"],
  ["docker", "Docker: local machines and CI"],
];

export default function PipelinesPage() {
  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-bold">Nextflow pipelines</h1>
        <p className="max-w-3xl text-sm text-[var(--text-dim)]">
          A KSADB collection is a saved selection of runs with their ENA FTP
          paths. Export it as a Nextflow samplesheet and the same collection
          can feed any pipeline on any compute environment: SLURM, SGE, PBS,
          LSF, Kubernetes, AWS Batch or Google Parallel Engine, with Docker,
          Singularity or Apptainer containers. KSADB provides the handoff;
          the pipelines belong to their communities.
        </p>
      </header>

      <section className="space-y-3" aria-label="Catalog of community pipelines">
        <h2 className="text-lg font-semibold">Community pipelines that fit this catalog</h2>
        <div className="grid gap-3 md:grid-cols-2">
          {PIPELINES.map((p) => (
            <div key={p.name} className="card space-y-2 p-4">
              <div className="flex items-baseline justify-between gap-2">
                <a
                  className="link font-mono text-sm"
                  href={p.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  {p.name}
                </a>
                <span className="badge">{p.input}</span>
              </div>
              <p className="text-sm text-[var(--text-dim)]">{p.blurb}</p>
            </div>
          ))}
        </div>
        <div className="card p-4 text-sm">
          <span className="badge badge-accent">slot reserved</span>{" "}
          <span className="ml-1 font-semibold">Your pipeline here.</span>{" "}
          <span className="text-[var(--text-dim)]">
            KSADB collections are frequently AMR, coral-holobiont and date-palm
            phytobiome work. If you maintain a Nextflow pipeline for that
            domain, contribute it: open a pull request against the catalog and
            it appears here under the same samplesheet contract.{" "}
            <a
              className="link"
              href="https://github.com/alarawms/ksadb"
              target="_blank"
              rel="noreferrer"
            >
              Contribute via GitHub →
            </a>
          </span>
        </div>
      </section>

      <section className="space-y-3" aria-label="The handoff">
        <h2 className="text-lg font-semibold">The handoff, in three steps</h2>
        <ol className="list-decimal space-y-2 pl-5 text-sm">
          <li>
            <span className="font-semibold">Build the collection.</span> Add
            runs from Search, Samples or Pathogens; the nav badge counts
            them. Group by study to catch accidental replicates before
            export.
          </li>
          <li>
            <span className="font-semibold">Export the Nextflow samplesheet.</span>{" "}
            Collection → <em>Nextflow samplesheet (CSV)</em>. Columns:{" "}
            <code className="rounded border px-1 py-0.5 font-mono text-xs" style={{ background: "var(--surface-2)", borderColor: "var(--border)" }}>
              run_accession, fastq_1, fastq_2, organism, study_accession, note
            </code>
            . Items without <code className="rounded border px-1 py-0.5 font-mono text-xs" style={{ background: "var(--surface-2)", borderColor: "var(--border)" }}>fastq_ftp</code>{" "}
            are skipped and counted, never silently dropped.
          </li>
          <li>
            <span className="font-semibold">Run anywhere.</span> Nextflow
            profiles carry the same command to every executor:
            <pre
              className="mt-2 overflow-x-auto rounded border p-3 font-mono text-xs"
              style={{ background: "var(--surface-2)", borderColor: "var(--border)" }}
            >
{`nextflow run nf-core/mag -profile slurm \\
  --input collection-nextflow.csv --outdir results`}
            </pre>
          </li>
        </ol>
        <div className="card p-4">
          <h3 className="mb-2 text-sm font-semibold">Executor profiles</h3>
          <ul className="grid gap-1.5 text-sm sm:grid-cols-2">
            {PROFILES.map(([profile, desc]) => (
              <li key={profile} className="flex gap-2">
                <code
                  className="shrink-0 rounded border px-1.5 py-0.5 font-mono text-xs"
                  style={{ background: "var(--surface-2)", borderColor: "var(--border)" }}
                >
                  -profile {profile}
                </code>
                <span className="text-[var(--text-dim)]">{desc}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-[var(--text-dim)]">
            Profile names follow each pipeline's own conventions. nf-core
            pipelines ship most of them; check the pipeline's documentation
            for the exact set it supports.
          </p>
        </div>
      </section>

      <section className="card p-4 text-sm" aria-label="What KSADB does not do">
        <p className="font-semibold">The honest boundary</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-[var(--text-dim)]">
          <li>
            KSADB does not host, vet or version pipeline code. Bring your
            own, or contribute one via the repo.
          </li>
          <li>
            The samplesheet columns are a common denominator; each pipeline
            maps them in its own params schema.
          </li>
          <li>
            Reads stay in the public archives. Pipelines fetch them from ENA
            FTP by accession; nothing transits KSADB.
          </li>
        </ul>
        <p className="mt-3">
          <Link href="https://docs.ksadb.malarawi.sa/wiki/collection-to-nextflow/" className="link">
            Wiki: collection → Nextflow, in full →
          </Link>
        </p>
      </section>
    </div>
  );
}