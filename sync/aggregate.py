"""Precompute dashboard aggregates from D1 into R2-ready JSON files."""
import json
from pathlib import Path

from sync.d1_push import DEFAULT_BASE_URL
import requests

AGGREGATES = {
    "summary": "SELECT COUNT(*) AS runs, COUNT(DISTINCT r.study_accession) AS studies, COUNT(DISTINCT r.biosample_accession) AS samples, COALESCE(SUM(r.bytes),0) AS bytes, MIN(r.submitted_date) AS date_min, MAX(r.submitted_date) AS date_max FROM ena_runs r JOIN samples s ON s.biosample_accession = r.biosample_accession WHERE s.country = 'SA'",
    # v1 flat-catalog total for /api/search's unfiltered listing: the search
    # endpoint serves `total` from this R2 file instead of burning a full
    # COUNT(*) scan (48k row reads) on every cache miss. The runs table is
    # Saudi-scoped by construction (sync pushes only Saudi rows), so the
    # star-schema scope assertions below don't apply to this entry.
    "v1-summary": "SELECT COUNT(*) AS runs FROM runs",
    "by-month": "SELECT substr(r.submitted_date,1,7) AS month, COUNT(*) AS runs, COALESCE(SUM(r.bytes),0) AS bytes FROM ena_runs r JOIN samples s ON s.biosample_accession = r.biosample_accession WHERE s.country = 'SA' AND r.submitted_date IS NOT NULL GROUP BY month ORDER BY month",
    "by-country": "SELECT s.country AS name, COUNT(*) AS runs, COALESCE(SUM(r.bytes),0) AS bytes FROM ena_runs r JOIN samples s ON s.biosample_accession = r.biosample_accession WHERE s.country = 'SA' GROUP BY s.country ORDER BY runs DESC",
    "by-region": "SELECT s.region AS name, COUNT(*) AS runs FROM ena_runs r JOIN samples s ON s.biosample_accession = r.biosample_accession WHERE s.country = 'SA' AND s.region IS NOT NULL GROUP BY s.region ORDER BY runs DESC",
    "by-organism": "SELECT s.organism AS name, COUNT(*) AS runs FROM ena_runs r JOIN samples s ON s.biosample_accession = r.biosample_accession WHERE s.country = 'SA' AND s.organism IS NOT NULL GROUP BY s.organism ORDER BY runs DESC LIMIT 100",
    "by-submitter": "SELECT sub.center_name AS name, COUNT(*) AS runs, COUNT(DISTINCT r.study_accession) AS studies FROM ena_runs r JOIN samples s ON s.biosample_accession = r.biosample_accession JOIN studies st ON st.accession = r.study_accession JOIN submitters sub ON sub.id = st.submitter_id WHERE s.country = 'SA' GROUP BY sub.center_name ORDER BY runs DESC LIMIT 100",
    "by-platform": "SELECT r.platform AS name, COUNT(*) AS runs FROM ena_runs r JOIN samples s ON s.biosample_accession = r.biosample_accession WHERE s.country = 'SA' AND r.platform IS NOT NULL GROUP BY r.platform ORDER BY runs DESC",
    "by-strategy": "SELECT r.library_strategy AS name, COUNT(*) AS runs FROM ena_runs r JOIN samples s ON s.biosample_accession = r.biosample_accession WHERE s.country = 'SA' AND r.library_strategy IS NOT NULL GROUP BY r.library_strategy ORDER BY runs DESC",
}

def _bare_center_name(raw) -> str:
    """Strip alias decorations ENA data carries on center_name.

    The same institution appears as "X", "X;KAUST" and "X (KAUST)".
    ';ALIAS' suffixes and trailing '(ALIAS)' groups are decorations on
    the bare name; a name that is entirely a paren group is kept as-is.
    """
    name = str(raw).split(";")[0].strip()
    while name.endswith(")"):
        cut = name.rfind("(")
        if cut <= 0:
            break
        name = name[:cut].strip()
    return name


def _merge_submitter_rows(rows):
    """Merge center_name alias variants (audit item 12: duplicate KAUST
    entries in Top submitters).

    ENA center_name values carry ';ALIAS' suffixes and '(ALIAS)' groups —
    the same institution appears under several spellings. Rows whose bare
    names match (case-insensitive) are the same submitter: sum
    runs/studies, keep the bare name. NULL names are dropped — they carry
    no leaderboard meaning. Studies are summed across variants; a study
    belongs to exactly one center_name, so the sum is the distinct count
    in practice.
    """
    merged: dict[str, dict] = {}
    for row in rows:
        raw = row.get("name")
        if not raw:
            continue
        bare = _bare_center_name(raw)
        if not bare:
            continue
        key = bare.casefold()
        runs = int(row.get("runs") or 0)
        studies = int(row.get("studies") or 0)
        if key in merged:
            merged[key]["runs"] += runs
            merged[key]["studies"] += studies
        else:
            merged[key] = {"name": bare, "runs": runs, "studies": studies}
    out = sorted(merged.values(), key=lambda r: -r["runs"])
    return out[:100]


# Harmonized institution leaderboard: same join as by-submitter but WITHOUT
# the LIMIT 100 (we need every center_name so canonical grouping is exact —
# KAUST alone absorbs 180+ raw center_names incl. resolved SUB-ids). Run once
# per sync; the result is a precomputed R2 aggregate, never a hot-path query.
INSTITUTIONS_SQL = (
    "SELECT sub.center_name AS name, COUNT(*) AS runs, "
    "COUNT(DISTINCT r.study_accession) AS studies, "
    "COALESCE(SUM(r.bytes),0) AS bytes "
    "FROM ena_runs r "
    "JOIN samples s ON s.biosample_accession = r.biosample_accession "
    "JOIN studies st ON st.accession = r.study_accession "
    "JOIN submitters sub ON sub.id = st.submitter_id "
    "WHERE s.country = 'SA' "
    "GROUP BY sub.center_name"
)


def _load_center_name_map():
    """Load sync/curation/center-name-map.json (raw center_name -> canonical
    institution + curated/predicted state). Returns {} when absent so the
    aggregate degrades to bare-name rows instead of failing the sync."""
    p = Path(__file__).resolve().parent / "curation" / "center-name-map.json"
    try:
        return json.loads(p.read_text()).get("center_names", {})
    except (OSError, ValueError):
        return {}


def _build_institutions(rows, cmap):
    """Group raw center_name rows into harmonized canonical institutions.

    Applies the center-name map (SUB-id resolution + name harmonization):
    rows whose center_name maps to a canonical are summed under it; the
    canonical's state is 'curated' if any contributing row is a deterministic
    dictionary match, else 'predicted'. Unmapped center_names keep their bare
    name with state 'unmapped'. NULL names are dropped.
    """
    merged: dict[str, dict] = {}
    for row in rows:
        raw = row.get("name")
        if not raw:
            continue
        v = cmap.get(raw) if cmap else None
        if v and v.get("canonical"):
            canon = v["canonical"]
            state = v.get("state", "predicted")
            isi = v.get("is_institution", True)
            saudi = bool(v.get("is_saudi", False))
        else:
            canon = _bare_center_name(raw) or str(raw)
            state = "unmapped"
            isi = True
            saudi = False
        if not canon:
            continue
        runs = int(row.get("runs") or 0)
        studies = int(row.get("studies") or 0)
        bases = int(row.get("bytes") or 0)
        key = canon.casefold()
        if key in merged:
            m = merged[key]
            m["runs"] += runs
            m["studies"] += studies
            m["total_bases"] += bases
            if state == "curated":
                m["state"] = "curated"
            if saudi:
                m["is_saudi"] = True
            m["_inst"][0 if isi else 1] += 1
            if len(m["raw_variants"]) < 60:
                m["raw_variants"].append(raw)
        else:
            merged[key] = {"name": canon, "runs": runs, "studies": studies,
                           "total_bases": bases, "state": state,
                           "is_saudi": saudi, "raw_variants": [raw],
                           "_inst": [1 if isi else 0, 0 if isi else 1]}
    out = []
    for m in merged.values():
        t, f = m.pop("_inst")
        # non-institute only on a STRICT false majority: one noisy source
        # must not taint a canonical the rest of the evidence calls an
        # institution (observed: KAIMRC, 12 true sources vs 1 false).
        m["is_institution"] = not (f > t)
        out.append(m)
    out.sort(key=lambda r: -r["runs"])
    return out[:200]


def run_aggregates(account_id, database_id, api_token, out_dir, http=requests,
                   base_url=DEFAULT_BASE_URL, batch=None):
    out = []
    url = f"{base_url}/accounts/{account_id}/d1/database/{database_id}/query"
    headers = {"Authorization": f"Bearer {api_token}"}
    for name, sql in AGGREGATES.items():
        r = http.post(url, headers=headers, json={"batch": [{"sql": sql}]}, timeout=120)
        r.raise_for_status()
        body = r.json()
        result = body["result"][0]
        if not result.get("success"):
            raise RuntimeError(f"aggregate {name} failed: {body.get('errors')}")
        rows = result.get("results", [])
        if name == "by-submitter":
            rows = _merge_submitter_rows(rows)
        path = Path(out_dir) / f"{name}.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        if name in ("summary", "v1-summary"):
            path.write_text(json.dumps(rows[0] if rows else {}))
        else:
            path.write_text(json.dumps(rows))
        out.append(path)

    # Harmonized institution leaderboard — needs the center-name map, so it
    # is built here (not from the AGGREGATES SQL loop). Best-effort: a failure
    # here must NOT break the nightly sync (the core aggregates matter more),
    # and it degrades to bare-name rows when the map is absent.
    try:
        cmap = _load_center_name_map()
        r = http.post(url, headers=headers,
                      json={"batch": [{"sql": INSTITUTIONS_SQL}]}, timeout=120)
        r.raise_for_status()
        body = r.json()
        result = body["result"][0]
        if not result.get("success"):
            raise RuntimeError(body.get("errors"))
        inst_rows = _build_institutions(result.get("results", []), cmap)
        path = Path(out_dir) / "institutions.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(inst_rows))
        out.append(path)
    except Exception as exc:  # noqa: BLE001 — non-fatal by design
        print(f"WARNING: institutions aggregate skipped (non-fatal): {exc}")
    return out
