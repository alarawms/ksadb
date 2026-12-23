#!/usr/bin/env python3
"""kg-gaps.py — run the RDF-LINKED-DATA-PLAN §3 gap reports against the live
Fuseki KG store (ms01, tailnet-only). Stdlib only, no dependencies.

Usage:
    python3 scripts/kg-gaps.py [--endpoint URL] [--out gaps-summary.json]

Each gap = {id, name, status, interpretation, action, data}. Statuses:
  ok            — query ran, no gap found
  gap          — query ran, actionable gap found (data carries the work queue)
  pending      — needs a data plane not yet loaded (KSADB runs/studies)

Nightly cron candidate (GB10): run against the store, publish the summary.
"""
from __future__ import annotations

import argparse
import json
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timezone

DEFAULT_ENDPOINT = "http://100.123.139.125:3033/ksadb/sparql"

PREFIXES = """\
PREFIX fhrs: <https://fhrs.alarawms.com/vocab#>
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
PREFIX prov: <http://www.w3.org/ns/prov#>
"""


def sparql(endpoint: str, query: str) -> list[dict]:
    url = endpoint + "?" + urllib.parse.urlencode(
        {"query": PREFIXES + query, "format": "json"}
    )
    req = urllib.request.Request(url, headers={"Accept": "application/sparql-results+json"})
    with urllib.request.urlopen(req, timeout=180) as resp:
        data = json.load(resp)
    return data["results"]["bindings"]


def rows(bindings: list[dict]) -> list[dict]:
    return [{k: v.get("value") for k, v in b.items()} for b in bindings]


def scalar(bindings: list[dict], key: str, default: str = "0") -> str:
    if bindings and key in bindings[0]:
        return bindings[0][key]["value"]
    return default


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--endpoint", default=DEFAULT_ENDPOINT)
    ap.add_argument("--out", default="gaps-summary.json")
    args = ap.parse_args()

    gaps: list[dict] = []

    def add(gid: str, name: str, interpretation: str, action: str,
            status: str = "ok", data=None):
        gaps.append({"id": gid, "name": name, "status": status,
                     "interpretation": interpretation, "action": action,
                     "data": data if data is not None else {}})

    # G1 — tier coverage (data-state summary; the goal's "summarize state")
    try:
        r = rows(sparql(args.endpoint,
            "SELECT ?tier (COUNT(?s) AS ?n) WHERE { ?s a fhrs:Sample ; "
            "fhrs:inclusionTier ?tier } GROUP BY ?tier ORDER BY ?tier"))
        tiers = {row["tier"]: int(row["n"]) for row in r}
        total = sum(tiers.values())
        c_count = tiers.get("C", 0)
        add("g1_tier_coverage", "Tier coverage",
            f"{total} samples: A={tiers.get('A', 0)} B={tiers.get('B', 0)} "
            f"C={c_count} ({100 * c_count / max(total, 1):.1f}% pending curation)",
            "Tier C volume drives the nightly fhrs-curate batches.",
            "gap" if c_count else "ok", tiers)
    except Exception as exc:  # noqa: BLE001
        add("g1_tier_coverage", "Tier coverage", str(exc), "—", "error")

    # G2 — effective curation queue + applied overlay actions
    try:
        queue = int(scalar(sparql(args.endpoint,
            'SELECT (COUNT(?s) AS ?q) WHERE { ?s a fhrs:Sample ; '
            'fhrs:originalVisibility "curation" . FILTER NOT EXISTS { '
            '?e a fhrs:CurationEvent ; fhrs:wasOverlayOf ?s ; '
            'fhrs:curationStatus "applied" } }'), "q"))
        applied = rows(sparql(args.endpoint,
            "SELECT ?action (COUNT(?e) AS ?n) WHERE { ?e a fhrs:CurationEvent ; "
            'fhrs:curationStatus "applied" ; fhrs:curationAction ?action } '
            "GROUP BY ?action ORDER BY DESC(?n)"))
        add("g2_curation_queue", "Effective curation queue (overlay-aware)",
            f"{queue} samples still pending; applied overlays: "
            + ", ".join(f"{r['action']}={r['n']}" for r in applied),
            "Nightly fhrs-curate --limit 500 works the queue down; "
            "flag_for_review events need human resolution via the API.",
            "gap" if queue else "ok",
            {"queue": queue, "applied_actions": applied})
    except Exception as exc:  # noqa: BLE001
        add("g2_curation_queue", "Effective curation queue", str(exc), "—", "error")

    # G3 — institution mapping coverage (plan §3.2)
    try:
        # case-insensitive label matching — mirrors the ingest matcher's
        # semantics; strict label matching over-flagged case variants
        unmapped = int(scalar(sparql(args.endpoint,
            "SELECT (COUNT(?s) AS ?n) WHERE { ?s a fhrs:Sample ; "
            "fhrs:centerName ?c BIND(LCASE(STR(?c)) AS ?cl) "
            "FILTER NOT EXISTS { ?l skos:prefLabel ?ll FILTER(LCASE(STR(?ll)) = ?cl) } "
            "FILTER NOT EXISTS { ?l2 skos:altLabel ?ll2 FILTER(LCASE(STR(?ll2)) = ?cl) } }"), "n"))
        top = rows(sparql(args.endpoint,
            "SELECT ?center (COUNT(?s) AS ?n) WHERE { ?s a fhrs:Sample ; "
            "fhrs:centerName ?center BIND(LCASE(STR(?center)) AS ?cl) "
            "FILTER NOT EXISTS { ?l skos:prefLabel ?ll FILTER(LCASE(STR(?ll)) = ?cl) } "
            "FILTER NOT EXISTS { ?l2 skos:altLabel ?ll2 FILTER(LCASE(STR(?ll2)) = ?cl) } } "
            "GROUP BY ?center ORDER BY DESC(?n) LIMIT 20"))
        add("g3_institution_mapping", "Institution mapping coverage",
            f"{unmapped} samples have a centerName not in the SKOS vocabulary"
            + (f"; top: {', '.join(r['center'] for r in top[:5])}" if top else ""),
            "Extend the country-profile institution list with the top unmapped "
            "centers, then re-export the SKOS plane.",
            "gap" if unmapped else "ok", {"unmapped": unmapped, "top_unmapped": top})
    except Exception as exc:  # noqa: BLE001
        add("g3_institution_mapping", "Institution mapping coverage", str(exc), "—", "error")

    # G4 — temporal coverage (plan §3.4)
    try:
        r = scalar(sparql(args.endpoint,
            "SELECT (COUNT(?s) AS ?total) (COUNT(?d) AS ?dated) WHERE { "
            "?s a fhrs:Sample OPTIONAL { ?s fhrs:collectionDate ?d } }"), "total")
        dated = scalar(sparql(args.endpoint,
            "SELECT (COUNT(?s) AS ?total) (COUNT(?d) AS ?dated) WHERE { "
            "?s a fhrs:Sample OPTIONAL { ?s fhrs:collectionDate ?d } }"), "dated")
        years = rows(sparql(args.endpoint,
            "SELECT ?year (COUNT(?s) AS ?n) WHERE { { SELECT ?s "
            "(SUBSTR(STR(?d), 1, 4) AS ?year) WHERE { ?s a fhrs:Sample ; "
            "fhrs:collectionDate ?d } } } GROUP BY ?year ORDER BY ?year"))
        missing = int(r) - int(dated)
        add("g4_temporal_coverage", "Temporal coverage",
            f"{missing}/{r} samples have no collection date; year range "
            + (f"{years[0]['year']}–{years[-1]['year']}" if years else "n/a"),
            "Missing dates block temporal facets in the UI and temporal gap "
            "analysis; chase via submitter metadata where possible.",
            "gap" if missing else "ok",
            {"missing_date": missing, "by_year": years})
    except Exception as exc:  # noqa: BLE001
        add("g4_temporal_coverage", "Temporal coverage", str(exc), "—", "error")

    # G5 — taxonomy linkage (plan §3.1, sample-plane version)
    try:
        total = scalar(sparql(args.endpoint,
            "SELECT (COUNT(?s) AS ?n) WHERE { ?s a fhrs:Sample }"), "n")
        with_taxon = scalar(sparql(args.endpoint,
            "SELECT (COUNT(?s) AS ?n) WHERE { ?s a fhrs:Sample ; fhrs:taxon ?t }"), "n")
        untaxed = rows(sparql(args.endpoint,
            "SELECT ?name (COUNT(?s) AS ?n) WHERE { ?s a fhrs:Sample ; "
            'fhrs:scientificName ?name FILTER NOT EXISTS { ?s fhrs:taxon ?t } } '
            "GROUP BY ?name ORDER BY DESC(?n) LIMIT 10"))
        pct = 100 * int(with_taxon) / max(int(total), 1)
        add("g5_taxonomy_linkage", "Taxonomy resolution rate (samples)",
            f"{pct:.1f}% of samples carry a taxon link",
            "Unlinked scientificName strings are the alias-curation work queue "
            "for the NCBI taxon plane.",
            "gap" if int(with_taxon) < int(total) else "ok",
            {"total": total, "linked": with_taxon, "top_untaxed": untaxed})
    except Exception as exc:  # noqa: BLE001
        add("g5_taxonomy_linkage", "Taxonomy linkage", str(exc), "—", "error")

    # G6 — SKOS health (plan §3.6)
    try:
        no_alt = int(scalar(sparql(args.endpoint,
            "SELECT (COUNT(?c) AS ?n) WHERE { ?c a skos:Concept "
            "FILTER NOT EXISTS { ?c skos:altLabel ?a } }"), "n"))
        concepts = int(scalar(sparql(args.endpoint,
            "SELECT (COUNT(?c) AS ?n) WHERE { ?c a skos:Concept }"), "n"))
        colliding = rows(sparql(args.endpoint,
            "SELECT ?label (COUNT(?c) AS ?n) WHERE { ?c a skos:Concept ; "
            "skos:prefLabel ?label } GROUP BY ?label HAVING(COUNT(?c) > 1)"))
        add("g6_skos_health", "SKOS vocabulary health",
            f"{concepts} institution concepts, {no_alt} without altLabels, "
            f"{len(colliding)} colliding preferred labels",
            "Add altLabels (submitters' spellings) to improve mapping coverage; "
            "split colliding labels.",
            "gap" if no_alt or colliding else "ok",
            {"concepts": concepts, "no_alt_label": no_alt, "colliding": colliding})
    except Exception as exc:  # noqa: BLE001
        add("g6_skos_health", "SKOS health", str(exc), "—", "error")

    # G7 — linkage density / dangling refs (plan §3.7)
    try:
        study_refs = scalar(sparql(args.endpoint,
            "SELECT (COUNT(DISTINCT ?st) AS ?n) WHERE { ?s a fhrs:Sample ; "
            "fhrs:study ?st }"), "n")
        study_entities = scalar(sparql(args.endpoint,
            "SELECT (COUNT(?s) AS ?n) WHERE { ?s a fhrs:Study }"), "n")
        dangling_overlays = int(scalar(sparql(args.endpoint,
            "SELECT (COUNT(?e) AS ?n) WHERE { ?e a fhrs:CurationEvent ; "
            "fhrs:wasOverlayOf ?t FILTER NOT EXISTS { ?t a fhrs:Sample } }"), "n"))
        events = scalar(sparql(args.endpoint,
            "SELECT (COUNT(?e) AS ?n) WHERE { ?e a prov:Entity }"), "n")
        src_events = scalar(sparql(args.endpoint,
            "SELECT (COUNT(?e) AS ?n) WHERE { ?e a fhrs:SourceEvent }"), "n")
        add("g7_linkage_density", "Linkage density & dangling refs",
            f"{study_refs} distinct study references but {study_entities} study "
            f"entities materialized (all refs dangling until the study plane "
            f"lands); {dangling_overlays} overlay events point at missing "
            f"samples; {src_events} source events under {events} PROV entities",
            "Materialize Study entities from source events next increment; "
            "dangling overlays would signal an export bug (none expected).",
            "gap" if int(dangling_overlays) or int(study_refs) != int(study_entities) else "ok",
            {"study_refs": study_refs, "study_entities": study_entities,
             "dangling_overlays": dangling_overlays, "source_events": src_events})
    except Exception as exc:  # noqa: BLE001
        add("g7_linkage_density", "Linkage density", str(exc), "—", "error")

    # G8 — overlay-plane health
    try:
        by_status = rows(sparql(args.endpoint,
            "SELECT ?status (COUNT(?e) AS ?n) WHERE { ?e a fhrs:CurationEvent ; "
            "fhrs:curationStatus ?status } GROUP BY ?status"))
        add("g8_overlay_health", "Overlay-plane health",
            "Curation events by status: "
            + ", ".join(f"{r['status']}={r['n']}" for r in by_status),
            "Open events are the ingest queue markers; applied events are the "
            "correction plane. A spike in errors would signal guard bypass.",
            "ok", {"by_status": by_status})
    except Exception as exc:  # noqa: BLE001
        add("g8_overlay_health", "Overlay health", str(exc), "—", "error")

    # Pending gaps — need the KSADB runs/studies plane (later increment)
    for gid, name, why in [
        ("g9_study_completeness", "Study completeness",
         "needs KSADB study/run plane (publications, BioSample links, ENVO, geo)"),
        ("g10_pathogen_linkage", "Pathogen linkage",
         "needs KSADB pathogen-curation plane"),
        ("g11_volume_anomalies", "Data-volume anomalies",
         "needs KSADB run plane (reads/SIZE per run)"),
    ]:
        add(gid, name, why, "Load the KSADB plane into the store first.", "pending")

    summary = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "endpoint": args.endpoint,
        "gaps": gaps,
        "counts": {
            "ok": sum(1 for g in gaps if g["status"] == "ok"),
            "gap": sum(1 for g in gaps if g["status"] == "gap"),
            "pending": sum(1 for g in gaps if g["status"] == "pending"),
            "error": sum(1 for g in gaps if g["status"] == "error"),
        },
    }
    with open(args.out, "w", encoding="utf-8") as fh:
        json.dump(summary, fh, indent=1, ensure_ascii=False)
    print(f"wrote {args.out}: {summary['counts']}")
    for g in gaps:
        print(f"  [{g['status']:>7}] {g['id']}: {g['interpretation'][:100]}")
    return 0 if summary["counts"]["error"] == 0 else 1


if __name__ == "__main__":
    sys.exit(main())