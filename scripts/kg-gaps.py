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
            "fhrs:collectionDate ?d . FILTER(REGEX(STR(?d), '^[0-9]{4}')) } } } "
            "GROUP BY ?year ORDER BY ?year"))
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
            "SELECT (COUNT(?s) AS ?n) WHERE { ?s a fhrs:Sample ; "
            "fhrs:inclusionTier ?tier }"), "n")
        with_taxon = scalar(sparql(args.endpoint,
            "SELECT (COUNT(?s) AS ?n) WHERE { ?s a fhrs:Sample ; "
            "fhrs:inclusionTier ?tier ; fhrs:taxon ?t }"), "n")
        untaxed = rows(sparql(args.endpoint,
            "SELECT ?name (COUNT(?s) AS ?n) WHERE { ?s a fhrs:Sample ; "
            'fhrs:inclusionTier ?tier ; fhrs:scientificName ?name '
            "FILTER NOT EXISTS { ?s fhrs:taxon ?t } } "
            "GROUP BY ?name ORDER BY DESC(?n) LIMIT 10"))
        pct = 100 * int(with_taxon) / max(int(total), 1)
        add("g5_taxonomy_linkage", "Taxonomy resolution rate (samples)",
            f"{pct:.1f}% of FHRS-plane samples carry a taxon link (KSADB-plane "
            "enrichment samples carry taxId literals, a different series)",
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
        study_resolved = scalar(sparql(args.endpoint,
            "SELECT (COUNT(DISTINCT ?st) AS ?n) WHERE { ?s a fhrs:Sample ; "
            "fhrs:study ?st . ?st a fhrs:Study }"), "n")
        ksadb_studies_g7 = scalar(sparql(args.endpoint,
            'SELECT (COUNT(?s) AS ?n) WHERE { ?s a fhrs:Study '
            "FILTER(!REGEX(STR(?s), '/study/[0-9]+$')) }"), "n")
        dangling_overlays = int(scalar(sparql(args.endpoint,
            "SELECT (COUNT(?e) AS ?n) WHERE { ?e a fhrs:CurationEvent ; "
            "fhrs:wasOverlayOf ?t FILTER NOT EXISTS { ?t a fhrs:Sample } }"), "n"))
        events = scalar(sparql(args.endpoint,
            "SELECT (COUNT(?e) AS ?n) WHERE { ?e a prov:Entity }"), "n")
        src_events = scalar(sparql(args.endpoint,
            "SELECT (COUNT(?e) AS ?n) WHERE { ?e a fhrs:SourceEvent }"), "n")
        add("g7_linkage_density", "Linkage density & dangling refs",
            f"{study_resolved}/{study_refs} study references resolve to "
            f"materialized FHRS study entities; {ksadb_studies_g7} KSADB study "
            f"entities (referenced from runs); {dangling_overlays} overlay events "
            f"point at missing samples; {src_events} source events under {events} "
            f"PROV entities",
            "Study plane materialized; dangling overlays would signal an export "
            "bug (none expected).",
            "gap" if int(dangling_overlays) or int(study_resolved) != int(study_refs) else "ok",
            {"study_refs": study_refs, "study_resolved": study_resolved,
             "ksadb_studies": ksadb_studies_g7,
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

    # g9 — Study completeness (KSADB study/run plane loaded)
    try:
        total_studies = int(scalar(sparql(args.endpoint,
            "SELECT (COUNT(?s) AS ?cnt) WHERE { ?s a fhrs:Study }"), "cnt"))
        ksadb_studies = int(scalar(sparql(args.endpoint,
            'SELECT (COUNT(?s) AS ?cnt) WHERE { ?s a fhrs:Study '
            "FILTER(!REGEX(STR(?s), '/study/[0-9]+$')) }"), "cnt"))
        unreferenced = int(scalar(sparql(args.endpoint,
            "SELECT (COUNT(?s) AS ?cnt) WHERE { ?s a fhrs:Study "
            "FILTER NOT EXISTS { ?x fhrs:study ?s } }"), "cnt"))
        total_runs = int(scalar(sparql(args.endpoint,
            "SELECT (COUNT(?r) AS ?cnt) WHERE { ?r a fhrs:Run }"), "cnt"))
        geo_unresolved = int(scalar(sparql(args.endpoint,
            "SELECT (COUNT(?r) AS ?cnt) WHERE { ?r a fhrs:Run ; fhrs:bioSample ?sb "
            "OPTIONAL { ?sb fhrs:latLon ?ll } OPTIONAL { ?sb fhrs:lat ?la } "
            "FILTER(!BOUND(?ll) && !BOUND(?la)) }"), "cnt"))
        data = {"studies_total": total_studies, "studies_ksadb": ksadb_studies,
                "studies_unreferenced": unreferenced,
                "runs_geo_unresolved": geo_unresolved, "runs_total": total_runs}
        add("g9_study_completeness", "Study completeness",
            f"{total_studies} study entities (FHRS {total_studies - ksadb_studies} + "
            f"KSADB {ksadb_studies}); {unreferenced} unreferenced by any sample/run; "
            f"{geo_unresolved}/{total_runs} runs lack geo resolution (no lat/latLon "
            "on the linked sample). ENVO/publication coverage pending star-schema "
            "support.",
            "Reconcile unreferenced studies; source collection dates/coords for "
            "geo-unresolved runs.",
            "gap" if (unreferenced or geo_unresolved) else "ok", data)
    except Exception as exc:  # noqa: BLE001
        add("g9_study_completeness", "Study completeness", str(exc), "—", "error")

    # g10 — Pathogen linkage (patterns loaded; detections pending schema support)
    try:
        patterns = int(scalar(sparql(args.endpoint,
            "SELECT (COUNT(?p) AS ?cnt) WHERE { ?p a skos:Concept "
            "FILTER(REGEX(STR(?p), '/pathogen-pattern/')) }"), "cnt"))
        add("g10_pathogen_linkage", "Pathogen linkage",
            f"{patterns} pathogen detection patterns loaded; no detection records "
            "yet — becomes actionable once pathogen curation emits detections linked "
            "to runs/samples.",
            "Await pathogen-curation increment (detection records in the star "
            "schema).", "pending", {"patterns": patterns})
    except Exception as exc:  # noqa: BLE001
        add("g10_pathogen_linkage", "Pathogen linkage", str(exc), "—", "error")

    # g11 — Data-volume anomalies (run plane loaded)
    try:
        zero_reads = int(scalar(sparql(args.endpoint,
            "SELECT (COUNT(?r) AS ?cnt) WHERE { ?r a fhrs:Run ; fhrs:reads ?n . "
            "FILTER(?n = 0) }"), "cnt"))
        no_size = int(scalar(sparql(args.endpoint,
            "SELECT (COUNT(?r) AS ?cnt) WHERE { ?r a fhrs:Run "
            "FILTER NOT EXISTS { ?r fhrs:sizeBytes ?b } }"), "cnt"))
        top = rows(sparql(args.endpoint,
            "SELECT ?st (COUNT(?r) AS ?cnt) WHERE { ?r a fhrs:Run ; fhrs:reads ?n ; "
            "fhrs:study ?st . FILTER(?n = 0) } GROUP BY ?st ORDER BY DESC(?cnt) "
            "LIMIT 10"))
        data = {"zero_read_runs": zero_reads, "runs_without_size": no_size,
                "top_studies": [(t["st"], t["cnt"]) for t in top]}
        add("g11_volume_anomalies", "Data-volume anomalies",
            f"{zero_reads} SA runs with 0 reads, {no_size} without SIZE — the work "
            "queue for re-harvest or exclusion.",
            "Re-fetch or exclude anomalous runs; track decisions via curation "
            "overlays (never mutate the original).",
            "gap" if (zero_reads or no_size) else "ok", data)
    except Exception as exc:  # noqa: BLE001
        add("g11_volume_anomalies", "Data-volume anomalies", str(exc), "—", "error")

    # g12 — Cross-plane linkage coverage (discovered 2026-12-23: the two planes
    # use disjoint INSDC accession series — SRS/ERS/DRS vs SAMEA)
    try:
        in_plane = int(scalar(sparql(args.endpoint,
            "SELECT (COUNT(?r) AS ?cnt) WHERE { ?r a fhrs:Run ; fhrs:bioSample ?sb . "
            "?sb fhrs:organism ?o }"), "cnt"))
        total_runs = int(scalar(sparql(args.endpoint,
            "SELECT (COUNT(?r) AS ?cnt) WHERE { ?r a fhrs:Run }"), "cnt"))
        cross_plane = int(scalar(sparql(args.endpoint,
            "SELECT (COUNT(?r) AS ?cnt) WHERE { ?r a fhrs:Run ; fhrs:bioSample ?sb . "
            "?sb fhrs:canonicalAccession ?ca }"), "cnt"))
        add("g12_cross_plane_linkage", "Cross-plane linkage coverage",
            f"{in_plane}/{total_runs} runs resolve their bioSample link within the "
            f"KSADB plane; {cross_plane} resolve to the FHRS BioSample (SAMEA) "
            "plane — the two planes use disjoint INSDC series (SRS/ERS/DRS vs "
            "SAMEA). Identity reconciliation is pending.",
            "Build BioSample<->Sample alias reconciliation (ENA cross-references, "
            "owl:sameAs) as a later increment.", "gap",
            {"runs_total": total_runs, "in_plane": in_plane,
             "cross_plane": cross_plane})
    except Exception as exc:  # noqa: BLE001
        add("g12_cross_plane_linkage", "Cross-plane linkage coverage",
            str(exc), "—", "error")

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