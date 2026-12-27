# KSADB documentation

Tutorials, reference material, and blog for the KSA Sequencing Database.

## Tutorials

- [Amplicon runs: from search to pipeline](tutorials/amplicon-getting-started.md)
  Find published amplicon runs, collect them, and export a ready-to-run
  nf-core/ampliseq pipeline with per-sample metadata.

## About KSADB

KSADB is an open catalog of genomic sequencing metadata scoped to Saudi
Arabia. It harvests NCBI SRA and ENA on a nightly schedule and stays
read-only: it never edits the source records it indexes. The search and
browse app runs at ksadb.malarawi.sa.

This documentation site is separate from that app. It is built with MkDocs
Material and deployed on its own schedule, so fixing a typo or adding a
tutorial here never triggers a rebuild of the main site.