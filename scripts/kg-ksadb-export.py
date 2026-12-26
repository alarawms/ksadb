#!/usr/bin/env python3
"""kg-ksadb-export.py — export the KSADB star schema (wrangler local D1 SQLite)
to Turtle for the Fuseki KG store. SA-scoped (country='SA' hard discipline,
mirrors every v2 read path).

Complements the FHRS canonical export (`fhrs-rdf`): the FHRS plane owns sample
identity, frozen ingested state, and the correction overlays. This plane adds
source data from the KSADB replica, never corrections:
  - fhrs:Run entities (ENA runs: reads/size/platform/instrument/strategy)
  - fhrs:Study entities keyed by accession (…/id/study/SRP…) — distinct URI
    space from FHRS numeric study URIs; reconciliation is a later increment
  - fhrs:BioProject entities (study-level references)
  - sample enrichment blocks on the SAME sample URIs the FHRS plane emits
    (additive, non-conflicting predicates: organism/taxId/host/tissue/region/
    latLon/countryCode) — multi-source description, not mutation
  - SKOS: institutions as concepts (slug rules mirror fhrs/rdf/vocab.py so the
    same institution lands on the same URI in both exports) + pathogen
    detection patterns as concepts
  - cross-plane link: run → fhrs:bioSample → …/id/sample/{accession} (the
    FHRS sample entity when present; a dangling ref here is a linkage-coverage
    gap, measurable, not an error)

Deterministic, dependency-free string templating; quoted typed literals only
(rdflib notation3 rejects bare numerics carrying ^^datatype suffixes).

Usage (on ms01, where the replica SQLite lives):
  python3 scripts/kg-ksadb-export.py [--db PATH] [--out DIR] [--limit-runs N]
"""
from __future__ import annotations

import argparse
import glob
import json
import shutil
import sqlite3
import sys
import urllib.parse
from pathlib import Path

FHRS_BASE = "https://fhrs.alarawms.com/id"
VOCAB = "https://fhrs.alarawms.com/vocab#"

HEADER = """\
@prefix fhrs: <https://fhrs.alarawms.com/vocab#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix skos: <http://www.w3.org/2004/02/skos/core#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .

"""

DEFAULT_DB_GLOB = (
    "/home/alarawms/docker/ksadb/repo/deploy/podman/pages-root/.wrangler/state/"
    "v3/d1/miniflare-D1DatabaseObject/*.sqlite"
)


def _q(value: str) -> str:
    return urllib.parse.quote(str(value), safe="")


def _lit(value: object) -> str | None:
    """Quoted typed literal or None (skipped). Never a bare numeric with a
    datatype suffix — notation3 rejects those."""
    if value is None:
        return None
    if isinstance(value, str) and not value.strip():
        return None  # empty string = absent data, not a value
    if isinstance(value, bool):
        return f'"{str(value).lower()}"^^xsd:boolean'
    if isinstance(value, int):
        return f'"{value}"^^xsd:integer'
    if isinstance(value, float):
        return f'"{value}"^^xsd:decimal'
    text = (
        str(value)
        .replace("\\", "\\\\")
        .replace('"', '\\"')
        .replace("\n", "\\n")
        .replace("\r", "")
    )
    return f'"{text}"'


def _block(uri: str, rdf_type: str, props: list[tuple[str, str | None]]) -> str:
    lines = [f"<{uri}>", f"    a {rdf_type} ;"]
    rendered = [(p, lit) for p, lit in props if lit is not None]
    for pred, lit in rendered:
        lines.append(f"    {pred} {lit} ;")
    if rendered:
        lines[-1] = lines[-1][:-2] + " ."
    else:
        lines[-1] = lines[-1][:-2] + " ."
    return "\n".join(lines) + "\n\n"


def find_db(explicit: str | None) -> str:
    if explicit:
        return explicit
    candidates = [
        p
        for p in glob.glob(DEFAULT_DB_GLOB)
        if "metadata" not in p and not p.endswith(("-wal", "-shm"))
    ]
    if not candidates:
        raise SystemExit("no wrangler D1 database found — pass --db PATH")
    # deterministic pick: the largest database object is the data DB
    return max(candidates, key=lambda p: Path(p).stat().st_size)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--db", default=None, help="wrangler local D1 SQLite path")
    ap.add_argument("--out", default="data/build/rdf-ksadb", help="output directory")
    ap.add_argument("--limit-runs", type=int, default=None, help="cap runs (debug)")
    args = ap.parse_args()

    db_path = find_db(args.db)
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    # atomic staging: a crash mid-export must never poison the load directory
    stage = out_dir / ".staging"
    stage.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(f"file:{db_path}?immutable=1", uri=True)
    conn.row_factory = sqlite3.Row

    written: dict[str, int] = {}

    # ---- SA runs (+ cross-plane bioSample refs) ----------------------------
    run_sql = (
        "SELECT r.run_accession, r.study_accession, r.biosample_accession,"
        " r.bytes, r.spots, r.platform, r.instrument_model, r.library_strategy,"
        " r.library_source, r.submitted_date, r.source"
        " FROM ena_runs r JOIN samples s"
        " ON s.biosample_accession = r.biosample_accession"
        " WHERE s.country = 'SA' ORDER BY r.run_accession"
    )
    if args.limit_runs:
        run_sql += f" LIMIT {int(args.limit_runs)}"
    runs = conn.execute(run_sql).fetchall()
    with (stage / "ksadb-runs.ttl").open("w", encoding="utf-8") as fh:
        fh.write(HEADER)
        fh.write("# KSADB plane — ENA runs (SA scope); source data, never corrections\n\n")
        for r in runs:
            props = [
                ("rdfs:label", _lit(r["run_accession"])),
                ("fhrs:accession", _lit(r["run_accession"])),
                ("fhrs:study", f"<{FHRS_BASE}/study/{_q(r['study_accession'])}>"
                 if r["study_accession"] else None),
                ("fhrs:bioSample", f"<{FHRS_BASE}/sample/{_q(r['biosample_accession'])}>"
                 if r["biosample_accession"] else None),
                ("fhrs:reads", _lit(r["spots"])),
                ("fhrs:sizeBytes", _lit(r["bytes"])),
                ("fhrs:platform", _lit(r["platform"])),
                ("fhrs:instrumentModel", _lit(r["instrument_model"])),
                ("fhrs:libraryStrategy", _lit(r["library_strategy"])),
                ("fhrs:librarySource", _lit(r["library_source"])),
                ("fhrs:submittedDate", _lit(r["submitted_date"])),
                ("fhrs:source", _lit(r["source"])),
            ]
            fh.write(_block(f"{FHRS_BASE}/run/{_q(r['run_accession'])}", "fhrs:Run", props))
    written["ksadb-runs.ttl"] = len(runs)

    # ---- SA studies ---------------------------------------------------------
    studies = conn.execute(
        "SELECT DISTINCT st.accession, st.title, st.submitted_date"
        " FROM studies st JOIN ena_runs r ON r.study_accession = st.accession"
        " JOIN samples s ON s.biosample_accession = r.biosample_accession"
        " WHERE s.country = 'SA' ORDER BY st.accession"
    ).fetchall()
    with (stage / "ksadb-studies.ttl").open("w", encoding="utf-8") as fh:
        fh.write(HEADER)
        fh.write("# KSADB plane — studies (SA scope) + bioproject references\n\n")
        for st in studies:
            fh.write(
                _block(
                    f"{FHRS_BASE}/study/{_q(st['accession'])}",
                    "fhrs:Study",
                    [
                        ("rdfs:label", _lit(st["title"] or st["accession"])),
                        ("dct:identifier", _lit(st["accession"])),
                        ("fhrs:submittedDate", _lit(st["submitted_date"])),
                    ],
                )
            )
        bioprojects = conn.execute(
            "SELECT bioproject_accession, title, institution_name, runs_count,"
            " total_bases FROM bioprojects ORDER BY bioproject_accession"
        ).fetchall()
        for bp in bioprojects:
            fh.write(
                _block(
                    f"{FHRS_BASE}/bioproject/{_q(bp['bioproject_accession'])}",
                    "fhrs:BioProject",
                    [
                        ("rdfs:label", _lit(bp["title"] or bp["bioproject_accession"])),
                        ("dct:identifier", _lit(bp["bioproject_accession"])),
                        ("fhrs:centerName", _lit(bp["institution_name"])),
                        ("fhrs:runsCount", _lit(bp["runs_count"])),
                        ("fhrs:totalBases", _lit(bp["total_bases"])),
                    ],
                )
            )
    written["ksadb-studies.ttl"] = len(studies) + len(bioprojects)

    # ---- SA sample enrichment (same URIs as the FHRS plane, additive) -------
    samples = conn.execute(
        "SELECT biosample_accession, organism, tax_id, host, tissue, region,"
        " lat_lon, collection_date, country FROM samples WHERE country = 'SA'"
        " ORDER BY biosample_accession"
    ).fetchall()
    with (stage / "ksadb-samples.ttl").open("w", encoding="utf-8") as fh:
        fh.write(HEADER)
        fh.write(
            "# KSADB plane — sample attribute enrichment on the shared BioSample\n"
            "# identity space (additive predicates; FHRS plane properties untouched)\n\n"
        )
        for s in samples:
            fh.write(
                _block(
                    f"{FHRS_BASE}/sample/{_q(s['biosample_accession'])}",
                    "fhrs:Sample",
                    [
                        ("fhrs:organism", _lit(s["organism"])),
                        ("fhrs:taxId", _lit(s["tax_id"])),
                        ("fhrs:host", _lit(s["host"])),
                        ("fhrs:tissue", _lit(s["tissue"])),
                        ("fhrs:region", _lit(s["region"])),
                        ("fhrs:collectionDate", _lit(s["collection_date"])),
                        ("fhrs:latLon", _lit(s["lat_lon"])),
                        ("fhrs:countryCode", _lit(s["country"])),
                    ],
                )
            )
    written["ksadb-samples.ttl"] = len(samples)

    # ---- SKOS: institutions + pathogen patterns -----------------------------
    institutions = conn.execute(
        "SELECT name, is_saudi FROM institutions ORDER BY name"
    ).fetchall()
    patterns = conn.execute(
        "SELECT pattern, added_at FROM pathogen_taxa ORDER BY pattern"
    ).fetchall()
    with (stage / "ksadb-skos.ttl").open("w", encoding="utf-8") as fh:
        fh.write(HEADER)
        fh.write("# KSADB plane — institution + pathogen-pattern vocabulary\n\n")
        scheme = f"<{FHRS_BASE}/concept-scheme/fhrs>"
        country = f"<{FHRS_BASE}/concept/fhrs-country>"
        fh.write(
            f"<{FHRS_BASE}/concept-scheme/fhrs-ksadb> a skos:ConceptScheme ;\n"
            f"    dct:title \"KSADB KG vocabulary\" .\n\n"
        )
        for inst in institutions:
            slug = inst["name"].lower().replace(" ", "-")
            props = [
                ("skos:prefLabel", _lit(inst["name"])),
                ("skos:inScheme", scheme),
                ("skos:broader", country),
            ]
            fh.write(_block(f"{FHRS_BASE}/institution/{_q(slug)}", "skos:Concept", props))
        for pat in patterns:
            fh.write(
                _block(
                    f"{FHRS_BASE}/pathogen-pattern/{_q(pat['pattern'])}",
                    "skos:Concept",
                    [
                        ("skos:prefLabel", _lit(pat["pattern"])),
                        ("skos:inScheme", scheme),
                        ("fhrs:addedAt", _lit(pat["added_at"])),
                    ],
                )
            )
    written["ksadb-skos.ttl"] = len(institutions) + len(patterns)

    for f in sorted(stage.glob("*.ttl")):
        shutil.move(str(f), str(out_dir / f.name))
    stage.rmdir()

    print(json.dumps({"db": db_path, "out": str(out_dir), "written": written}, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())