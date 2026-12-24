"""O9 — study → publication linkage + impact.

Links each Saudi BioProject in KSADB to the papers that published/used it,
with citation counts. Three free source tiers, measured on real data
(2026-12-24, 10-project sample):

- **Europe PMC accession search** (workhorse, ~60% sample coverage):
  papers whose text mentions the accession — data-availability statements,
  which is exactly "where was this data published".
- **NCBI elink** (bioproject → pubmed): formal curated links. Sparse
  (0/2 probes) but authoritative when present; kept as a supplement and
  badged separately so formal links are never blurred with mentions.
- **OpenAlex** (cited_by_count) with **Crossref** fallback
  (is-referenced-by-count): citation counts per unique DOI.

Design constraints (free tier, house rules):
- ZERO D1 reads — the accession scope comes from the precomputed
  ``institution-projects.json`` aggregate (or a committed flat snapshot);
  nothing here touches the database.
- Fail-soft per accession: one bad fetch never kills the run; errors are
  recorded per project and surfaced honestly.
- Deterministic + offline-testable: all HTTP goes through injectable
  callables (``epmc_search``/``elink_formal``/``citation_count``), so the
  test suite runs against fixtures with no network.
- Polite rate limits: ``sleep`` between external calls (0.4s Europe PMC,
  0.25s OpenAlex); ``NCBI_API_KEY`` raises the elink budget 3→10 req/s.

Cadence: weekly (papers lag data by months — nightly is pointless).
"""

from __future__ import annotations

import json
import os
import time
import urllib.parse
import urllib.request

EPMC_SEARCH = "https://www.ebi.ac.uk/europepmc/webservices/rest/search"
EPMC_BY_PMID = EPMC_SEARCH  # EXT_ID:<pmid> query
NCBI_ESEARCH = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi"
NCBI_ELINK = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/elink.fcgi"
OPENALEX_WORKS = "https://api.openalex.org/works"
CROSSREF_WORKS = "https://api.crossref.org/works"

EPMC_PAGE_SIZE = 5  # papers per accession cap (artifact size bound)
FORMAL = "formal"
MENTION = "mention"


def _get_json(url: str, params: dict | None = None, timeout: int = 25,
              retries: int = 3) -> dict:
    """GET with linear-backoff retries (house fetch pattern)."""
    if params:
        url = url + "?" + urllib.parse.urlencode(params)
    last: Exception | None = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "ksadb-sync/1.0 (literature enrichment)"})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception as exc:  # noqa: BLE001 — fail-soft per caller
            last = exc
            if attempt < retries - 1:
                time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"fetch failed after {retries} attempts: {url}: {last}")


def _norm_doi(doi: str | None) -> str | None:
    if not doi:
        return None
    doi = doi.strip().lower()
    for prefix in ("https://doi.org/", "http://doi.org/", "doi.org/"):
        if doi.startswith(prefix):
            doi = doi[len(prefix):]
    return doi or None


def _paper_from_epmc(rec: dict) -> dict:
    return {
        "pmid": rec.get("pmid") or None,
        "pmcid": rec.get("pmcid") or None,
        "doi": _norm_doi(rec.get("doi")),
        "title": rec.get("title") or None,
        "journal": rec.get("journalTitle") or rec.get("fullJournalTitle") or None,
        "year": rec.get("pubYear"),
    }


def epmc_search(accession: str) -> list[dict]:
    """Papers whose text mentions the accession (Europe PMC index)."""
    data = _get_json(EPMC_SEARCH, {
        "query": accession, "format": "json",
        "pageSize": EPMC_PAGE_SIZE, "resultType": "lite",
    })
    out = []
    for rec in (data.get("resultList") or {}).get("result") or []:
        paper = _paper_from_epmc(rec)
        if paper["pmid"] or paper["doi"]:
            out.append(paper)
    return out


def epmc_by_pmid(pmid: str) -> dict | None:
    """Minimal metadata for a formal-link PMID missing from the search."""
    data = _get_json(EPMC_BY_PMID, {
        "query": f"EXT_ID:{pmid}", "format": "json",
        "pageSize": 1, "resultType": "lite",
    })
    recs = (data.get("resultList") or {}).get("result") or []
    return _paper_from_epmc(recs[0]) if recs else None


def elink_formal(accession: str) -> list[str]:
    """NCBI formal bioproject → pubmed links (PMIDs). [] when absent."""
    api_key = os.environ.get("NCBI_API_KEY")
    params = {"db": "bioproject", "term": accession, "retmode": "json"}
    if api_key:
        params["api_key"] = api_key
    data = _get_json(NCBI_ESEARCH, params)
    ids = ((data.get("esearchresult") or {}).get("idlist")) or []
    if not ids:
        return []
    link_params = {"dbfrom": "bioproject", "db": "pubmed", "id": ids[0],
                   "retmode": "json"}
    if api_key:
        link_params["api_key"] = api_key
    linked = _get_json(NCBI_ELINK, link_params)
    pmids: list[str] = []
    for linkset in linked.get("linksets") or []:
        for ldb in linkset.get("linksetdbs") or []:
            pmids.extend(str(p) for p in ldb.get("idlist") or [])
    return pmids


def openalex_citations(doi: str) -> int | None:
    """cited_by_count for a DOI; Crossref is-referenced-by-count fallback."""
    params = {"filter": f"doi:https://doi.org/{doi}"}
    mailto = os.environ.get("OPENALEX_MAILTO")
    if mailto:
        params["mailto"] = mailto
    try:
        data = _get_json(OPENALEX_WORKS, params, retries=2)
        results = data.get("results") or []
        if results:
            return results[0].get("cited_by_count")
    except RuntimeError:
        pass
    try:
        data = _get_json(f"{CROSSREF_WORKS}/{urllib.parse.quote(doi, safe='')}",
                         retries=2)
        return (data.get("message") or {}).get("is-referenced-by-count")
    except RuntimeError:
        return None


def load_project_scope(path: str) -> dict[str, dict]:
    """Accession scope + metadata from either accepted input shape.

    Shape A — ``institution-projects.json`` aggregate:
      {institution: {projects: [{accession, title, ...}]}}
    Shape B — committed flat snapshot:
      [{accession, title, institution}, ...]
    """
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
    scope: dict[str, dict] = {}
    if isinstance(data, list):
        for item in data:
            acc = item.get("accession")
            if acc:
                scope[acc] = {
                    "title": item.get("title"),
                    "institution": item.get("institution"),
                }
        return scope
    if isinstance(data, dict):
        # Aggregate shape: top-level keys are institution names.
        for inst_name, inst_info in data.items():
            if not isinstance(inst_info, dict):
                continue
            for proj in inst_info.get("projects") or []:
                acc = proj.get("accession")
                if acc:
                    scope[acc] = {
                        "title": proj.get("title"),
                        "institution": inst_name,
                    }
    return scope


def build_publications(
    scope: dict[str, dict],
    *,
    epmc_search=epmc_search,
    epmc_by_pmid=epmc_by_pmid,
    elink=elink_formal,
    citation_count=openalex_citations,
    sleep=lambda _s: time.sleep(_s),
    rate_sleep: float = 0.4,
    limit: int = 0,
) -> dict:
    """Build the publications artifact. Injectable HTTP = offline tests."""
    accessions = list(scope)
    if limit:
        accessions = accessions[:limit]
    projects: dict[str, dict] = {}
    papers_total = 0
    linked = 0
    citations_total = 0
    for accession in accessions:
        meta = scope[accession]
        entry: dict = {"title": meta.get("title"),
                       "institution": meta.get("institution"),
                       "papers": []}
        try:
            papers = list(epmc_search(accession))
            sleep(rate_sleep)
            formal_pmids = []
            try:
                formal_pmids = elink(accession)
            except RuntimeError:
                formal_pmids = []
            papers_list: list[dict] = []
            by_key: dict[str, dict] = {}
            for paper in papers:
                paper["doi"] = _norm_doi(paper.get("doi"))
                paper["sources"] = [MENTION]
                keys = [k for k in (paper.get("doi"), paper.get("pmid")) if k]
                if any(k in by_key for k in keys):
                    continue  # same paper already seen — drop the duplicate
                papers_list.append(paper)
                for k in keys:
                    by_key[k] = paper
            for pmid in formal_pmids:
                existing = by_key.get(pmid)
                if existing:
                    if FORMAL not in existing["sources"]:
                        existing["sources"].append(FORMAL)
                    continue
                paper = None
                try:
                    paper = epmc_by_pmid(pmid)
                except RuntimeError:
                    paper = None
                paper = paper or {"pmid": pmid, "pmcid": None, "doi": None,
                                 "title": None, "journal": None, "year": None}
                paper["sources"] = [FORMAL]
                papers_list.append(paper)
                by_key[pmid] = paper
                if paper.get("doi"):
                    by_key.setdefault(paper["doi"], paper)
                sleep(rate_sleep)
            # citation counts for DOI-bearing papers (unique DOIs once)
            doi_cache: dict[str, int | None] = {}
            for paper in papers_list:
                doi = paper.get("doi")
                if not doi:
                    continue
                if doi not in doi_cache:
                    try:
                        doi_cache[doi] = citation_count(doi)
                    except RuntimeError:
                        doi_cache[doi] = None
                    sleep(0.25)
                paper["citations"] = doi_cache[doi]
            entry["papers"] = papers_list
            if entry["papers"]:
                linked += 1
                papers_total += len(entry["papers"])
                citations_total += sum(
                    p.get("citations") or 0 for p in entry["papers"])
        except RuntimeError as exc:
            entry["papers"] = []
            entry["error"] = str(exc)[:200]
        projects[accession] = entry
    return {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "source": "europe-pmc (mentions) + ncbi-elink (formal) + openalex/crossref (citations)",
        "accessions": len(accessions),
        "linked": linked,
        "papers_total": papers_total,
        "citations_total": citations_total,
        "projects": projects,
    }


def run_literature(projects_path: str, out_path: str, *,
                   limit: int = 0, rate_sleep: float = 0.4) -> dict:
    """CLI entry: load scope, build, write. Returns the artifact dict."""
    scope = load_project_scope(projects_path)
    if not scope:
        raise SystemExit(
            f"no accessions found in {projects_path} — nothing to do")
    artifact = build_publications(scope, limit=limit, rate_sleep=rate_sleep)
    os.makedirs(os.path.dirname(out_path) or ".", exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as fh:
        json.dump(artifact, fh, ensure_ascii=False, indent=1)
    return artifact