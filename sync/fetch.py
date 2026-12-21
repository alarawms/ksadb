import io
import time

import pandas as pd
import requests

from sync.normalize import finalize_row

NCBI_EUTILS = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils"
ENA_PORTAL = "https://www.ebi.ac.uk/ena/portal/api/search"

ENA_FIELDS = (
    "run_accession,study_accession,secondary_sample_accession,base_count,"
    "read_count,first_public,instrument_platform,instrument_model,"
    "library_strategy,library_source,scientific_name,center_name"
)

# The portal 500s when `last_updated` appears in `fields` on a full-size
# result set (verified 2026-12-21: small windows and queries without the
# field both work at full slice size). Stamp lookups therefore run as a
# separate lean query — always with a bounded `since` filter.
STAMP_FIELDS = "run_accession,last_updated"


def fetch_ncbi(http=requests, term='"Saudi Arabia"[Country]', chunk: int = 10000):
    """Fetch SRA runinfo for the given esearch term; return canonical row dicts."""
    resp = http.get(
        f"{NCBI_EUTILS}/esearch.fcgi",
        params={
            "db": "sra",
            "term": term,
            "retmode": "json",
            "retmax": 0,
            "usehistory": "y",
        },
        timeout=60,
    )
    resp.raise_for_status()
    result = resp.json()["esearchresult"]
    webenv, query_key, count = result["webenv"], result["querykey"], int(result["count"])

    rows: list[dict] = []
    # Always issue at least one efetch: a history-based esearch may report
    # count 0 while the WebEnv still holds records.
    for start in range(0, count if count else 1, chunk):
        r = http.get(
            f"{NCBI_EUTILS}/efetch.fcgi",
            params={
                "db": "sra",
                "query_key": query_key,
                "WebEnv": webenv,
                "rettype": "runinfo",
                "retmode": "text",
                "retstart": start,
                "retmax": chunk,
            },
            timeout=180,
        )
        r.raise_for_status()
        df = pd.read_csv(io.StringIO(r.text))
        for rec in df.to_dict("records"):
            rows.append(_ncbi_row(rec))
        time.sleep(0.35)  # be polite to NCBI
    return rows


def _ncbi_row(rec: dict) -> dict:
    def g(key):
        v = rec.get(key)
        return None if pd.isna(v) else v

    published = g("ReleaseDate")
    return finalize_row(
        {
            "run_accession": g("Run"),
            "bioproject_accession": g("BioProject"),
            "biosample_accession": g("BioSample"),
            "total_bases": float(g("bases") or 0),
            "total_spots": float(g("spots") or 0),
            "published_dt": pd.to_datetime(published).to_pydatetime() if published else None,
            "platform": g("Platform"),
            "instrument_model": g("Model"),
            "library_strategy": g("LibraryStrategy"),
            "library_source": g("LibrarySource"),
            "organism": g("ScientificName"),
            "center_name": g("CenterName"),
            "organization_name": None,  # not present in runinfo
            "geo_loc_name": None,       # esearch term already filters country
            "file_size_mb": float(g("size_MB") or 0),
            "source": "NCBI",
        }
    )


def _ena_records(query, http=requests, fields=ENA_FIELDS, attempts=3,
                 backoff=5.0):
    """Fetch raw ENA read_run TSV records for `query`.

    The portal is intermittently flaky (500s and premature chunk
    terminations under load — observed live 2026-12-21), and a nightly
    sync that dies on one hiccup serves stale data for a day. Retry
    transient failures with a short backoff before giving up.
    """
    last = None
    for attempt in range(attempts):
        try:
            resp = http.get(
                ENA_PORTAL,
                params={
                    "result": "read_run",
                    "query": query,
                    "fields": fields,
                    "format": "tsv",
                    "limit": 0,
                },
                timeout=300,
            )
            resp.raise_for_status()
            df = pd.read_csv(io.StringIO(resp.text), sep="\t")
            return df.to_dict("records")
        except Exception as e:  # transient network/portal/parse failure
            last = e
            if attempt < attempts - 1:
                time.sleep(backoff * (attempt + 1))
    if last is None:  # pragma: no cover — attempts >= 1 always sets it
        raise RuntimeError("_ena_records: no attempt made")
    raise last


def fetch_ena(http=requests, query='country="Saudi Arabia"'):
    """Fetch ENA read_run records for the given query; return canonical row dicts."""
    return [_ena_row(rec) for rec in _ena_records(query, http=http)]


def fetch_ena_changed(since=None, http=requests):
    """Two-phase incremental Saudi ENA slice: (rows, max_last_updated).

    Phase 1 (stamps): a lean run_accession,last_updated query computes the
    watermark. Phase 2 (payload): the canonical ENA_FIELDS query maps
    through _ena_row — identical to fetch_ena for the same records, so
    pushed rows are byte-identical to what the full pull produces.

    Both phases carry the same server-side `since` filter: the portal 500s
    on last_updated in `fields` at full-slice size, so callers must pass a
    bounded window (the CLI bootstraps a missing watermark with a 90-day
    lookback; the weekly full pull covers anything older). D1 meters row
    writes, not statements — re-pushing only changed rows is what keeps
    the nightly sync inside the free-tier budget.
    """
    query = 'country="Saudi Arabia"'
    if since:
        query += f' AND last_updated>="{since}"'
    stamp_records = _ena_records(query, http=http, fields=STAMP_FIELDS)
    stamps = []
    for rec in stamp_records:
        v = rec.get("last_updated")
        if v is not None and not pd.isna(v):
            stamps.append(str(v))
    payload_records = _ena_records(query, http=http)
    rows = [_ena_row(rec) for rec in payload_records]
    return rows, (max(stamps) if stamps else None)


def _ena_row(rec: dict) -> dict:
    def g(key):
        v = rec.get(key)
        return None if pd.isna(v) else v

    published = g("first_public")
    return finalize_row(
        {
            "run_accession": g("run_accession"),
            "bioproject_accession": g("study_accession"),
            "biosample_accession": g("secondary_sample_accession"),
            "total_bases": float(g("base_count") or 0),
            "total_spots": float(g("read_count") or 0),
            "published_dt": pd.to_datetime(published).to_pydatetime() if published else None,
            "platform": g("instrument_platform"),
            "instrument_model": g("instrument_model"),
            "library_strategy": g("library_strategy"),
            "library_source": g("library_source"),
            "organism": g("scientific_name"),
            "center_name": g("center_name"),
            "organization_name": None,
            "geo_loc_name": None,
            "file_size_mb": None,  # ENA portal does not expose file size here
            "source": "ENA",
        }
    )


def pull_rows(http=requests) -> list[dict]:
    """Pull both archives; return merged canonical rows (NCBI preferred)."""
    # NCBI eutils drops chunked transfers under load exactly like the ENA
    # portal does (observed 2026-12-21 on the ms01 full pull); retry the whole
    # fetch — every attempt recreates its own esearch history, so no stale
    # WebEnv is ever reused.
    ncbi_rows = None
    last_exc: Exception | None = None
    for attempt in range(3):
        try:
            ncbi_rows = fetch_ncbi(http=http)
            break
        except (requests.exceptions.RequestException, ValueError) as exc:
            last_exc = exc
            if attempt < 2:
                time.sleep(5.0 * (attempt + 1))
    if ncbi_rows is None:
        raise (last_exc or RuntimeError("fetch_ncbi failed after 3 attempts"))
    ena_rows = fetch_ena(http=http)

    merged: dict[str, dict] = {}
    for row in ncbi_rows:
        merged[row["run_accession"]] = row
    for row in ena_rows:
        merged.setdefault(row["run_accession"], row)  # NCBI wins on overlap
    return list(merged.values())
