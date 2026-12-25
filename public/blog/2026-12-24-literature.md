# The catalog learns to cite itself

KSADB now links Saudi BioProjects to the publications they produced — and
to the citations those publications earned.

## The numbers (weekly refresh)

- 327 of 730 Saudi BioProjects linked to papers via OpenAlex
- 474 distinct publications
- ~20,000 citations across the linked corpus

## How it works

The weekly literature job reads the precomputed institution→BioProject
aggregate (zero database reads), matches projects to OpenAlex works by
accession, and writes `publications.json` to the aggregate bucket. The
Insights page renders it; the numbers above are the current artifact.

## Why citations matter for a national catalog

Citations are the impact lens: which Saudi-led studies the community reads,
and which institutions' data travels furthest. The same aggregate powers
the Insights statements; future impact views will build on it.