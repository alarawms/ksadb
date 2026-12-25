# Curation overlays: corrections that never rewrite history

KSADB's value-added layer — harmonized institution names, habitat labels,
publication links — is built as **overlay events**, not edits.

## The rule

- Original archive values (`center_name`, `scientific_name`, free-text
  `collection_date`) stay **frozen and citable**, exactly as ENA/NCBI hold
  them.
- A curation event ("SUB12345 → King Abdulaziz City for Science and
  Technology, state=curated") is recorded *about* the original, with
  provenance: what applied it, when, and why.
- Consumers layer events at query time. The catalog never silently
  rewrites a submitter's name.

## Curation states

Every harmonized institution carries a state:

- **curated** — a human confirmed the mapping
- **predicted** — a rule or model proposed it (fast path: strong
  institution evidence + unique match)
- **unmapped** — shown raw, never guessed

## Why this matters for a national catalog

A government sequencing database must be defensible: every derived field
traces back to an immutable source. Overlays give Saudi institutions a
voice in how their data is labeled without trusting a black box — and give
the whole catalog an audit trail.