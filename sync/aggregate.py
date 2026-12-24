"""Precompute dashboard aggregates from D1 into R2-ready JSON files."""
import json
import re
import time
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

# Per-project rows: one GROUP BY over (center_name, study). The 766-study
# corpus keeps the result small; canonical grouping + ontology enrichment
# happen in Python (offline artifacts), never in SQL.
INSTITUTION_PROJECTS_SQL = (
    "SELECT sub.center_name AS name, st.accession AS accession, "
    "MAX(st.title) AS title, COUNT(*) AS runs, "
    "COUNT(DISTINCT r.biosample_accession) AS samples, "
    "COALESCE(SUM(r.bytes),0) AS bytes, "
    "MIN(st.submitted_date) AS first_date, "
    "MAX(st.submitted_date) AS last_date "
    "FROM ena_runs r "
    "JOIN samples s ON s.biosample_accession = r.biosample_accession "
    "JOIN studies st ON st.accession = r.study_accession "
    "JOIN submitters sub ON sub.id = st.submitter_id "
    "WHERE s.country = 'SA' "
    "GROUP BY sub.center_name, st.accession"
)

# Month × dimension scan for the timeline aggregates. One Saudi-scoped scan
# feeds habitat/institution/state/total month breakdowns; NULL organisms are
# kept (they still count toward totals/institution/state) so the month
# totals stay consistent with by-month.json. Rows without a submitted_date
# cannot be placed on the timeline and are excluded by the SQL itself.
MONTH_DIM_SQL = (
    "SELECT substr(st.submitted_date, 1, 7) AS month, "
    "sub.center_name AS name, st.accession AS accession, "
    "s.organism AS organism, MAX(s.tax_id) AS tax_id, COUNT(*) AS runs "
    "FROM ena_runs r "
    "JOIN samples s ON s.biosample_accession = r.biosample_accession "
    "JOIN studies st ON st.accession = r.study_accession "
    "JOIN submitters sub ON sub.id = st.submitter_id "
    "WHERE s.country = 'SA' AND st.submitted_date IS NOT NULL "
    "GROUP BY 1, 2, 3, 4"
)

# One (study, organism) scan serves BOTH the per-project top organisms and
# the global environment profile (sum runs per organism across studies).
PROJECT_ORGANISMS_SQL = (
    "SELECT r.study_accession AS accession, s.organism AS organism, "
    "COUNT(*) AS runs, MAX(s.tax_id) AS tax_id "
    "FROM ena_runs r "
    "JOIN samples s ON s.biosample_accession = r.biosample_accession "
    "WHERE s.country = 'SA' AND s.organism IS NOT NULL "
    "GROUP BY r.study_accession, s.organism"
)

# O10 — collection-year lens: group by RAW collection_date (ENA free text);
# normalisation happens in Python with deterministic rules (offline tests).
# Garbage values are counted as unparsed, never silently dropped; raw samples
# stay frozen (corrections are overlays, not mutations).
COLLECTION_YEAR_SQL = (
    "SELECT s.collection_date AS collection_date, COUNT(*) AS runs "
    "FROM ena_runs r "
    "JOIN samples s ON s.biosample_accession = r.biosample_accession "
    "WHERE s.country = 'SA' "
    "GROUP BY s.collection_date"
)

_YEAR_RE = re.compile(r"^(\d{4})")


def _collection_year(value, current_year):
    """Deterministic normalisation of an ENA collection_date free-text value.

    Accepts a leading 4-digit year (YYYY, YYYY-MM, YYYY-MM-DD) within
    [1900, current_year + 1]; anything else (empty, "restricted access",
    2922-08-23, …) → None, which callers count as unparsed.
    """
    if value is None:
        return None
    m = _YEAR_RE.match(str(value).strip())
    if not m:
        return None
    year = int(m.group(1))
    if 1900 <= year <= current_year + 1:
        return year
    return None


def _build_collection_year(rows, current_year=None):
    """Build the by-collection-year aggregate from grouped raw dates."""
    if current_year is None:
        current_year = time.gmtime().tm_year
    years: dict = {}
    unparsed_values = 0
    unparsed_runs = 0
    dated_runs = 0
    for row in rows:
        runs = int(row.get("runs") or 0)
        year = _collection_year(row.get("collection_date"), current_year)
        if year is None:
            unparsed_values += 1
            unparsed_runs += runs
        else:
            years[year] = years.get(year, 0) + runs
            dated_runs += runs
    return {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "years": [{"year": y, "runs": n} for y, n in sorted(years.items())],
        "dated_runs": dated_runs,
        "unparsed_values": unparsed_values,
        "unparsed_runs": unparsed_runs,
        "note": ("Collection dates are free text in ENA; values that cannot "
                 "be parsed are counted as unparsed, never silently dropped. "
                 "Raw samples keep their original values."),
    }


def _build_manifest(out_dir):
    """manifest.json: per-artifact provenance for the /data open-data page.

    One R2 read serves the page instead of one per file: name, size in
    bytes, and each artifact's own generated_at (parsed from the file when
    present). Excludes itself; a file that cannot be parsed still gets a
    listing entry with generated_at=None (honest, never silently dropped).
    """
    files = []
    for path in sorted(Path(out_dir).glob("*.json")):
        name = path.stem
        if name == "manifest":
            continue
        generated_at = None
        try:
            data = json.loads(path.read_text())
            if isinstance(data, dict):
                generated_at = data.get("generated_at")
        except Exception:  # noqa: BLE001 — provenance optional, listing kept
            pass
        files.append({
            "name": name,
            "file": path.name,
            "bytes": path.stat().st_size,
            "generated_at": generated_at,
        })
    return {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "scope": "country=SA (Saudi Arabia) — derived from ENA/NCBI public archives",
        "files": files,
    }


def _d1_rows(http, url, headers, sql, timeout=120):
    """POST one statement to the D1 REST endpoint; return its rows."""
    r = http.post(url, headers=headers, json={"batch": [{"sql": sql}]},
                  timeout=timeout)
    r.raise_for_status()
    body = r.json()
    result = body["result"][0]
    if not result.get("success"):
        raise RuntimeError(body.get("errors"))
    return result.get("results", [])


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
        if v is None and cmap:
            bare0 = _bare_center_name(raw)
            if bare0 and bare0 != raw:
                v = cmap.get(bare0)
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


def _load_ontology():
    """Load the O1 artifacts for keyword/habitat enrichment.

    taxa.json: tax_id -> {name, rank, lineage} where lineage keeps only
    Linnean ranks (species..phylum) root->leaf, so the deepest specific
    names can be reversed off for keywords. organism-environment.json:
    organism string -> {status, envo, label, ...}. Both degrade to {} when
    absent so the aggregates ship bare rows instead of failing the sync.
    """
    base = Path(__file__).resolve().parent / "ontology"
    taxa: dict = {}
    org_env: dict = {}
    try:
        raw = json.loads((base / "taxa.json").read_text())
        keep_ranks = {"species", "subspecies", "genus", "family", "order",
                      "class", "phylum"}
        for tid, v in raw.items():
            if not isinstance(v, dict):
                continue
            taxa[str(tid)] = {
                "name": v.get("name"),
                "rank": v.get("rank"),
                "lineage": [e.get("name") for e in (v.get("lineage") or [])
                           if e.get("rank") in keep_ranks and e.get("name")],
            }
    except (OSError, ValueError):
        pass
    try:
        org_env = json.loads((base / "organism-environment.json").read_text())
    except (OSError, ValueError):
        org_env = {}
    return taxa, org_env


def _organism_entry(organism, runs, tax_id, taxa, org_env):
    """One organism's enrichment record: run count + taxon keywords + the
    ENVO habitat label when the O1 map resolved the string to an environment.
    """
    ent = {"name": organism, "runs": int(runs or 0),
           "tax_id": str(tax_id) if tax_id is not None else None,
           "status": None, "environment": None, "keywords": []}
    oe = org_env.get(organism) if org_env else None
    if isinstance(oe, dict):
        ent["status"] = oe.get("status")
        if oe.get("status") == "environment" and oe.get("label"):
            ent["environment"] = oe["label"]
    t = taxa.get(ent["tax_id"]) if ent["tax_id"] else None
    if t and t.get("lineage"):
        # lineage is root->leaf with Linnean ranks only: deepest first, but
        # skip the organism's own string (species name duplicates it) so the
        # chips carry the next-specific names (genus, family).
        org_l = str(organism).lower()
        kws = [n for n in reversed(t["lineage"]) if n.lower() != org_l]
        ent["keywords"] = kws[:2]
    return ent


def _build_institution_projects(proj_rows, org_rows, cmap, taxa, org_env,
                                max_projects=500, max_organisms=5,
                                max_keywords=8):
    """Canonical-institution -> BioProject list with keywords + ontology.

    proj_rows: (center_name, study) groups. org_rows: (study, organism)
    groups. Each project carries its top organisms, the ENVO habitats they
    resolve to, and keyword chips (deepest taxon names + habitat labels).
    Projects of raw names sharing a canonical are merged under it; per
    project the state comes from that raw's map entry.
    """
    orgs_by_study: dict = {}
    for row in org_rows:
        acc = row.get("accession")
        org = row.get("organism")
        if not acc or not org:
            continue
        orgs_by_study.setdefault(acc, []).append(
            _organism_entry(org, row.get("runs"), row.get("tax_id"),
                           taxa, org_env))
    for lst in orgs_by_study.values():
        lst.sort(key=lambda e: -e["runs"])

    projects_by_canon: dict = {}
    for row in proj_rows:
        raw = row.get("name")
        acc = row.get("accession")
        if not raw or not acc:
            continue
        v = cmap.get(raw) if cmap else None
        if v is None and cmap:
            # alias-decorated raws ("X;ALIAS", "X (ALIAS)") may postdate the
            # map build: retry with the bare name before giving up.
            bare = _bare_center_name(raw)
            if bare and bare != raw:
                v = cmap.get(bare)
        if v and v.get("canonical"):
            canon = v["canonical"]
            state = v.get("state", "predicted")
        else:
            canon = _bare_center_name(raw) or str(raw)
            state = "unmapped"
        if not canon:
            continue
        orgs = orgs_by_study.get(acc, [])[:max_organisms]
        keywords: list = []
        environments: list = []
        for e in orgs:
            for kw in (e.get("keywords") or [e["name"]]):
                if kw and kw not in keywords and len(keywords) < max_keywords:
                    keywords.append(kw)
            env = e.get("environment")
            if env and env not in environments:
                environments.append(env)
        projects_by_canon.setdefault(canon, []).append({
            "accession": acc,
            "title": row.get("title"),
            "runs": int(row.get("runs") or 0),
            "samples": int(row.get("samples") or 0),
            "bytes": int(row.get("bytes") or 0),
            "state": state,
            "first_date": row.get("first_date") or None,
            "last_date": row.get("last_date") or None,
            "keywords": keywords,
            "environments": environments,
            "organisms": [
                {"name": e["name"], "runs": e["runs"], "tax_id": e["tax_id"],
                 "status": e["status"], "environment": e["environment"]}
                for e in orgs
            ],
        })

    out: dict = {}
    for canon, projects in projects_by_canon.items():
        projects.sort(key=lambda p: -p["runs"])
        out[canon] = {
            "runs": sum(p["runs"] for p in projects),
            "projects_count": len(projects),
            "projects": projects[:max_projects],
        }
    return out


def _build_by_environment(org_rows, org_env, top=15):
    """Runs per ENVO habitat + coverage breakdown from the (study, organism)
    scan. Organism strings missing from the O1 map count as 'unmapped' —
    an honest gap signal, not a silent drop.
    """
    totals: dict = {}
    for row in org_rows:
        org = row.get("organism")
        if not org:
            continue
        totals[org] = totals.get(org, 0) + int(row.get("runs") or 0)
    coverage = {"total_runs": 0, "environment": 0, "organism_only": 0,
                "ambiguous": 0, "control": 0, "unmapped": 0}
    env_runs: dict = {}
    for org, runs in totals.items():
        coverage["total_runs"] += runs
        oe = org_env.get(org) if org_env else None
        status = oe.get("status") if isinstance(oe, dict) else None
        if status == "environment":
            coverage["environment"] += runs
            label = oe.get("label") or oe.get("envo") or "unknown"
            key = (label, oe.get("envo"))
            env_runs[key] = env_runs.get(key, 0) + runs
        elif status in ("organism_only", "ambiguous", "control"):
            coverage[status] += runs
        else:
            coverage["unmapped"] += runs
    total = coverage["total_runs"] or 1
    envs = [{"label": k[0], "envo": k[1], "runs": v,
             "pct": round(100.0 * v / total, 1)}
            for k, v in env_runs.items()]
    envs.sort(key=lambda e: -e["runs"])
    coverage["environment_pct"] = round(
        100.0 * coverage["environment"] / total, 1)
    return {"coverage": coverage, "environments": envs[:top]}


def _build_month_dim(rows, cmap, org_env, max_institutions=15):
    """Runs per study month × {total, habitat, institution, state}.

    rows: (month, center_name, accession, organism) groups from
    MONTH_DIM_SQL. Institutions canonicalise + carry state through the
    center-name map (alias-decorated raws retry the bare name, same rule
    as the institution-projects builder); habitats come from the O1
    organism map and count only 'environment'-status labels (same rule as
    by-environment). NULL-organism rows still feed total/institution/
    state. Institutions per month are capped to the top-N by runs.
    """
    total: dict = {}
    habitat: dict = {}
    institution: dict = {}
    state: dict = {}
    for row in rows:
        month = row.get("month")
        if not month:
            continue
        runs = int(row.get("runs") or 0)
        total[month] = total.get(month, 0) + runs
        raw = row.get("name")
        if raw:
            v = cmap.get(raw) if cmap else None
            if v is None and cmap:
                bare = _bare_center_name(raw)
                if bare and bare != raw:
                    v = cmap.get(bare)
            if v and v.get("canonical"):
                canon = v["canonical"]
                st = v.get("state", "predicted")
            else:
                canon = _bare_center_name(raw) or str(raw)
                st = "unmapped"
            if canon:
                institution.setdefault(month, {})
                institution[month][canon] = (
                    institution[month].get(canon, 0) + runs)
                state.setdefault(month, {})
                state[month][st] = state[month].get(st, 0) + runs
        org = row.get("organism")
        if org and org_env:
            oe = org_env.get(org)
            if isinstance(oe, dict) and oe.get("status") == "environment":
                label = oe.get("label") or oe.get("envo") or "unknown"
                habitat.setdefault(month, {})
                habitat[month][label] = habitat[month].get(label, 0) + runs
    months = sorted(total)
    inst_out: dict = {}
    for m, d in institution.items():
        top = sorted(d.items(), key=lambda kv: -kv[1])[:max_institutions]
        inst_out[m] = dict(top)
    return {"months": months, "total": total, "habitat": habitat,
            "institution": inst_out, "state": state}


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

    # Project-level BioProject lists (keywords + ENVO habitats per project)
    # and the global environment profile. Two extra Saudi-scoped scans,
    # enriched offline with the O1 artifacts — same non-fatal discipline.
    try:
        cmap = _load_center_name_map()
        taxa, org_env = _load_ontology()
        org_rows = _d1_rows(http, url, headers, PROJECT_ORGANISMS_SQL)
        proj_rows = _d1_rows(http, url, headers, INSTITUTION_PROJECTS_SQL)
        inst_projects = _build_institution_projects(
            proj_rows, org_rows, cmap, taxa, org_env)
        path = Path(out_dir) / "institution-projects.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(inst_projects))
        out.append(path)
        env_profile = _build_by_environment(org_rows, org_env)
        path = Path(out_dir) / "by-environment.json"
        path.write_text(json.dumps(env_profile))
        out.append(path)
        # Month × dimension timeline aggregate (third scan in this block).
        md_rows = _d1_rows(http, url, headers, MONTH_DIM_SQL)
        month_dim = _build_month_dim(md_rows, cmap, org_env)
        path = Path(out_dir) / "by-month-dim.json"
        path.write_text(json.dumps(month_dim))
        out.append(path)
        # O10 — collection-year lens: one Saudi-scoped scan grouped by raw
        # collection_date; normalisation is deterministic Python (offline
        # tests); garbage counted as unparsed, never dropped silently.
        cy_rows = _d1_rows(http, url, headers, COLLECTION_YEAR_SQL)
        collection_year = _build_collection_year(cy_rows)
        path = Path(out_dir) / "by-collection-year.json"
        path.write_text(json.dumps(collection_year))
        out.append(path)
    except Exception as exc:  # noqa: BLE001 — non-fatal by design
        print(f"WARNING: project/environment aggregates skipped "
              f"(non-fatal): {exc}")
    # manifest.json indexes every artifact above (non-fatal, always last).
    try:
        path = Path(out_dir) / "manifest.json"
        path.write_text(json.dumps(_build_manifest(out_dir), ensure_ascii=False))
        out.append(path)
    except Exception as exc:  # noqa: BLE001 — non-fatal by design
        print(f"WARNING: manifest skipped (non-fatal): {exc}")
    return out
