# How data reaches KSADB

KSADB never accepts raw uploads — it is a *lens over public archives*. If
your data is deposited in ENA or NCBI SRA with the right tags, the nightly
sync harvests it automatically.

## The intake path

1. **Submit to a public archive.** ENA (via your national center or
   directly) or NCBI SRA (via BioProject/SRA submission tools).
2. **Tag the country.** `country = SA` on the sample is what KSADB filters
   on. Untagged Saudi runs are invisible to every KSADB view.
3. **Name your institution.** The `center_name` / SUB field feeds
   institution harmonization. Consistent spellings produce a clean entry on
   the Institutions page; one-off variants show as *unmapped* until
   curated.
4. **Wait for the nightly.** Incremental harvest runs 03:23 UTC; the full
   re-pull runs Sundays. New runs appear in Search within a day.

## Tags that make curation easier

- Scientific organism name on every sample (`scientific_name`)
- `collection_date` in a parseable form (ISO 8601 preferred; free text is
  normalized best-effort and counted as unparsable otherwise)
- A BioProject that groups related runs — KSADB links studies to
  publications weekly (OpenAlex)

## Corrections

Corrections to KSADB's *value-added* layer (institution names, habitat
labels) are overlay events on the FHRS curation backbone — the original
archive values are never mutated. See the wiki entry on curation overlays.