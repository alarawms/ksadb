# From a KSADB collection to any HPC or cloud

A KSADB collection is a saved selection of runs. Every run carries its
ENA FTP paths, so a collection can become a pipeline input without
touching the data first.

## The handoff, in three steps

1. **Build the collection.** Add runs from Search, Samples or Pathogens —
   the nav badge counts them. Group by study to catch accidental
   replicates before export.
2. **Export the Nextflow samplesheet.** Collection → *Nextflow samplesheet
   (CSV)*. Columns: `run_accession`, `fastq_1`, `fastq_2`, `organism`,
   `study_accession`, `note`. Items without `fastq_ftp` are skipped and
   counted — never silently dropped.
3. **Run anywhere.** Nextflow's executor profiles carry the same pipeline
   to SLURM, SGE, PBS, LSF, Kubernetes, AWS Batch or Google Parallel
   Engine — with Docker, Singularity or Apptainer containers:

```bash
nextflow run nf-core/mag -profile slurm \
  --input collection-nextflow.csv --outdir results
```

## What the profiles mean

- `-profile slurm` — SLURM clusters (most university and national HPC)
- `-profile singularity` — SLURM + Singularity/Apptainer (no root needed)
- `-profile pbs` / `-profile lsf` — PBS/Torque and LSF clusters
- `-profile k8s` — Kubernetes namespaces
- `-profile awsbatch` / `-profile google` — cloud batch without managing
  nodes
- `-profile docker` / `-profile conda` — local machines and CI

Profile names follow each pipeline's own conventions — nf-core pipelines
ship most of them; check the pipeline's documentation for the exact set it
supports.

## Pipeline-agnostic by design

The samplesheet columns are the *common denominator*; each pipeline maps
them in its own params schema (nf-core pipelines document the mapping).
KSADB provides the handoff, not the pipeline code — bring your own
pipeline, or contribute one via the repo.