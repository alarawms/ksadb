# Runs, samples, studies

ENA organizes sequencing metadata in nested objects. KSADB mirrors them.

## Study

A study (accession like `PRJNA…` or `PRJEB…`, the ENA's view of a
BioProject) is one funded investigation: "Marine metagenomics of the Red
Sea, 2019–2021". A study groups many samples.

## Sample

A sample (SAMEA…) is one physical specimen or environment draw: one coral
fragment, one soil core, one patient swab. Samples carry the *collection
metadata* — collection date, latitude/longitude, habitat, host.

## Run

A run (SRR…/ERR…) is one sequencing instrument's output for one sample (or
a pool): "30M reads on Illumina NovaSeq, paired-end". A sample can have
many runs — different libraries, depths, instruments.

## Where each lands in KSADB

- **Studies** → the `studies` table; study pages and the Insights narrative.
- **Samples** → the collection lens and the sampling timeline (O10):
  `samples.collection_date` is dirty free text (~55% of rows: empty,
  "restricted access", future-year typos). KSADB normalizes it
  deterministically and *counts* unparsable values rather than dropping
  them silently.
- **Runs** → the `ena_runs` / `runs` tables behind Search, Samples and
  Genomes; every run carries its ENA FTP paths for export.

## Why the nesting matters for export

A collection is a selection of *runs*, but curation metadata (habitat,
collection date, institution) often lives at the *sample* or *study* level.
The Nextflow samplesheet therefore carries run accessions plus the study
accession, so a pipeline can pull study-level parameters when it needs
them.