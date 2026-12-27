# What KSADB is

KSADB (KSA Sequencing Database) is the open catalog of Saudi genomic
sequencing submissions. It harvests run- and sample-level metadata from the
public ENA and NCBI SRA archives, filters hard to `country = SA`, and adds a
value-added layer: harmonized institution names, ontology-mapped organisms,
publication linkage, and sampling timelines.

## What it is not

- **Not a sequence repository.** No raw reads are stored here. KSADB exports
  accessions; the reads stay in the public archives (ENA FTP, NCBI SRA).
- **Not the source of truth.** The ENA/NCBI archives are. KSADB is a lens
  over them, a faster and cleaner way to ask "what has Saudi Arabia sequenced?"

## Scope

Every view is filtered to `country = SA`. The archive-tagged Saudi corpus
starts 2011-12-13; samples *collected* earlier exist but were published
later. Publication time is not collection time.

## License

Platform code: GNU GPL-3.0-or-later (The Wisdom Servant). Catalogued data
keeps its ENA/NCBI source terms. Every aggregate is downloadable from the
[Open data page](https://ksadb.malarawi.sa/data) with provenance and row
counts.