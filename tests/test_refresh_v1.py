"""refresh-v1: nightly incremental ENA refresh of the v1 runs table.

Parity with the full pull is structural — the payload phase reuses the
same ENA_FIELDS and _ena_row mapping — and pinned here by the first test.
The stamps phase is a separate lean query because the portal 500s when
last_updated is requested in `fields` at full-slice size (verified live
2026-12-21). The rest covers watermark lifecycle, the first-run lookback
bootstrap, and the no-work cases that keep nightly D1 writes near zero.
"""
import argparse
from datetime import date, timedelta

import pytest

import sync.cli as cli
import sync.fetch as fetch_mod
from sync.fetch import ENA_FIELDS, STAMP_FIELDS, fetch_ena, fetch_ena_changed


def make_tsv(records):
    """Canned payload TSV in ENA_FIELDS column order (no last_updated)."""
    cols = ENA_FIELDS.split(",")
    lines = ["\t".join(cols)]
    for rec in records:
        lines.append("\t".join(
            "" if rec.get(c) is None else str(rec.get(c)) for c in cols))
    return "\n".join(lines) + "\n"


def make_stamp_tsv(pairs):
    """Canned stamps TSV: (accession, last_updated) pairs."""
    lines = ["run_accession\tlast_updated"]
    for acc, stamp in pairs:
        lines.append(f"{acc}\t{stamp}")
    return "\n".join(lines) + "\n"


REC1 = {
    "run_accession": "ERR1000001", "study_accession": "PRJEB40001",
    "secondary_sample_accession": "SAMEA1000001", "base_count": "5000000",
    "read_count": "50000", "first_public": "2026-01-15",
    "instrument_platform": "ILLUMINA", "instrument_model": "NovaSeq 6000",
    "library_strategy": "WGS", "library_source": "GENOMIC",
    "scientific_name": "Klebsiella pneumoniae", "center_name": "KAUST",
    "last_updated": "2026-12-20T03:00:00Z",  # stamps phase only
}
REC2 = dict(REC1, run_accession="ERR1000002", center_name="KACST",
            last_updated="")  # blank stamp -> NaN after TSV round-trip

STAMP_PAIRS = [(REC1["run_accession"], REC1["last_updated"]),
               (REC2["run_accession"], "")]


class FakeResp:
    def __init__(self, text):
        self.text = text

    def raise_for_status(self):
        pass


class FakeHttp:
    """Serves the payload TSV for canonical queries, stamps for lean ones."""

    def __init__(self, payload_tsv, stamp_tsv):
        self.payload_tsv = payload_tsv
        self.stamp_tsv = stamp_tsv
        self.queries = []  # (query, fields) per call

    def get(self, url, params=None, headers=None, timeout=None):
        params = params or {}
        fields = params.get("fields", "")
        self.queries.append((params.get("query", ""), fields))
        tsv = self.stamp_tsv if fields == STAMP_FIELDS else self.payload_tsv
        return FakeResp(tsv)


def test_fetch_ena_changed_produces_identical_rows_to_fetch_ena():
    """Parity: same records -> same canonical rows through both paths."""
    payload = make_tsv([REC1, REC2])
    stamps = make_stamp_tsv(STAMP_PAIRS)
    http = FakeHttp(payload, stamps)
    rows_changed, newest = fetch_ena_changed(since="2026-12-01", http=http)
    rows_full = fetch_ena(http=FakeHttp(payload, stamps))
    assert rows_changed == rows_full
    assert len(rows_changed) == 2
    assert rows_changed[0]["source"] == "ENA"
    # curation integration flows through the refresh path too
    assert rows_changed[0]["is_pathogen"] == 1
    assert rows_changed[0]["institution_name"] == "KAUST"
    # watermark comes from the stamps phase; blank stamps are skipped
    assert newest == "2026-12-20T03:00:00Z"
    # two portal calls: lean stamps first, canonical payload second
    assert http.queries[0][1] == STAMP_FIELDS
    assert "last_updated" in http.queries[0][1].split(",")
    assert http.queries[1][1] == ENA_FIELDS
    assert "last_updated" not in ENA_FIELDS.split(",")


def test_fetch_ena_changed_appends_since_filter_to_both_phases():
    http = FakeHttp(make_tsv([REC2]), make_stamp_tsv([(REC2["run_accession"], "")]))
    rows, newest = fetch_ena_changed(since="2026-12-01", http=http)
    assert len(http.queries) == 2
    for q, _f in http.queries:
        assert q.startswith('country="Saudi Arabia"')
        assert 'last_updated>="2026-12-01"' in q
    assert rows and newest is None  # blank last_updated must not advance it


def _args(dry_run=False):
    return argparse.Namespace(dry_run=dry_run)


def _lookback():
    return (date.today() - timedelta(days=cli.V1_BOOTSTRAP_LOOKBACK_DAYS)).isoformat()


def _wire(monkeypatch, calls, *, watermark=None, slice_result=([], None),
          out_dir=None):
    """Stub every external interaction of cmd_refresh_v1; record calls."""
    monkeypatch.setattr(cli, "_load_curation_rules", lambda: None)
    if out_dir:
        monkeypatch.setenv("KSADB_D1_SQL_OUT", out_dir)
    else:
        monkeypatch.delenv("KSADB_D1_SQL_OUT", raising=False)
    creds = {k: "x" for k in ("account_id", "database_id", "api" "_token")}
    monkeypatch.setattr(cli, "_d1_creds", lambda: creds)

    def fake_read(key, c):
        calls.update(read_key=key)
        return watermark

    monkeypatch.setattr(cli, "_read_meta_watermark", fake_read)

    def fake_fetch(since=None):
        calls["since"] = since
        return slice_result

    monkeypatch.setattr(cli, "fetch_ena_changed", fake_fetch)
    monkeypatch.setattr(cli, "_deliver",
                        lambda rows, mode: calls.update(rows=rows, mode=mode))
    monkeypatch.setattr(cli, "_write_meta_watermark",
                        lambda key, value, c: calls.update(written=(key, value)))


def test_refresh_v1_first_run_bootstraps_lookback_and_sets_watermark(monkeypatch):
    calls = {}
    _wire(monkeypatch, calls, watermark=None,
          slice_result=([{"run_accession": "ERR9"}], "2026-12-21T03:00:00Z"))
    cli.cmd_refresh_v1(_args())
    # no watermark -> bounded lookback, never a full-slice push
    assert calls["since"] == _lookback()
    assert calls["mode"] == "refresh-ena"
    assert calls["rows"] == [{"run_accession": "ERR9"}]
    assert calls["written"] == (cli.V1_REFRESH_WATERMARK_KEY,
                                "2026-12-21T03:00:00Z")


def test_refresh_v1_uses_stored_watermark(monkeypatch):
    calls = {}
    _wire(monkeypatch, calls, watermark="2026-12-19T00:00:00Z",
          slice_result=([{"run_accession": "ERR9"}], "2026-12-20T00:00:00Z"))
    cli.cmd_refresh_v1(_args())
    assert calls["since"] == "2026-12-19T00:00:00Z"


def test_refresh_v1_no_changes_writes_nothing(monkeypatch, capsys):
    calls = {}
    _wire(monkeypatch, calls, watermark="2026-12-19T00:00:00Z",
          slice_result=([], None))
    cli.cmd_refresh_v1(_args())
    assert "rows" not in calls and "written" not in calls
    assert "no ENA changes since 2026-12-19T00:00:00Z" in capsys.readouterr().out


def test_refresh_v1_dry_run_pushes_nothing(monkeypatch, capsys):
    calls = {}
    _wire(monkeypatch, calls,
          slice_result=([{"run_accession": "ERR9"}], "2026-12-21T03:00:00Z"))
    cli.cmd_refresh_v1(_args(dry_run=True))
    assert "rows" not in calls and "written" not in calls
    out = capsys.readouterr().out
    assert f"1 ENA runs changed since {_lookback()}" in out
    assert "bootstrapping" in out


def test_refresh_v1_sql_out_reads_but_never_writes_watermark(monkeypatch, tmp_path):
    calls = {}
    _wire(monkeypatch, calls, out_dir=str(tmp_path),
          slice_result=([{"run_accession": "ERR9"}], "2026-12-21T03:00:00Z"))
    cli.cmd_refresh_v1(_args())
    assert "read_key" in calls       # SQL-out mode reads the watermark (incremental)
    assert "written" not in calls    # but never writes it (push-mode only)
    assert calls.get("mode") == "refresh-ena"
    assert calls["since"] == _lookback()  # unset watermark: bounded slice


def test_refresh_v1_sql_out_uses_stored_watermark(monkeypatch, tmp_path):
    calls = {}
    _wire(monkeypatch, calls, watermark="2026-12-20T00:00:00Z",
          out_dir=str(tmp_path), slice_result=([], None))
    cli.cmd_refresh_v1(_args())
    assert calls["since"] == "2026-12-20T00:00:00Z"  # incremental slice in SQL-out
    assert "written" not in calls                     # write still push-mode only


def test_ena_records_retries_transient_failures(monkeypatch):
    """The portal is intermittently flaky; one hiccup must not kill sync."""
    good = FakeResp(make_tsv([REC1]))
    calls = {"n": 0}

    class FlakyHttp:
        def get(self, *a, **k):
            calls["n"] += 1
            if calls["n"] < 3:
                raise _chunked_error()
            return good

    monkeypatch.setattr(fetch_mod.time, "sleep", lambda s: None)
    rows = fetch_mod._ena_records('country="Saudi Arabia"', http=FlakyHttp(),
                                  attempts=3, backoff=0.01)
    assert calls["n"] == 3
    assert len(rows) == 1
    assert rows[0]["run_accession"] == "ERR1000001"


def _chunked_error():
    import requests
    return requests.exceptions.ChunkedEncodingError("response ended prematurely")


def test_ena_records_gives_up_after_attempts(monkeypatch):
    import requests
    calls = {"n": 0}

    class DeadHttp:
        def get(self, *a, **k):
            calls["n"] += 1
            raise requests.exceptions.ConnectionError("portal down")

    monkeypatch.setattr(fetch_mod.time, "sleep", lambda s: None)
    with pytest.raises(requests.exceptions.ConnectionError):
        fetch_mod._ena_records("q", http=DeadHttp(), attempts=2, backoff=0.01)
    assert calls["n"] == 2


def test_watermark_reads_degrade_to_none_on_d1_error(monkeypatch):
    """Quota-closed D1 must degrade to 'no watermark', not crash sync.

    The nightly syncs died silently since 2026-11-14 exactly this way:
    a closed read quota raised on the first watermark lookup. Both
    readers now return None on any D1Error; callers bootstrap instead.
    """
    from sync.d1_push import D1Error

    def boom(*a, **k):
        raise D1Error(
            "D1 query failed: exceeded D1's free tier daily row read limit")

    monkeypatch.setattr(cli, "_d1_query", boom)
    assert cli._read_meta_watermark("v1_last_refresh", {}) is None
    assert cli._read_v2_watermark(account_id="a", database_id="d",
                                  api_token="***") is None


def test_d1_creds_maps_real_env_names(monkeypatch):
    """Pin the credential mapping against masked-placeholder corruption.

    A harness secret-masker once rewrote the api_token env-name value in
    cli.py to a '***' placeholder; the first live refresh-v1 run died on
    KeyError before syncing anything. The mapping must hold real
    env-var names and _d1_creds must resolve them.
    """
    monkeypatch.setenv("D1_ACCOUNT_ID", "acct")
    monkeypatch.setenv("D1_DATABASE_ID", "db")
    monkeypatch.setenv("D1_API_TOKEN", "tok")
    for k, v in cli._D1_CRED_ENV.items():
        assert v and "*" not in v and len(v) > 5, f"{k} mapping corrupted"
    creds = cli._d1_creds()
    assert creds["account_id"] == "acct"
    assert creds["database_id"] == "db"
    assert creds["api_token"] == "tok"

def test_bootstrap_lookback_env_override(monkeypatch):
    """A local replica backfills the serving table in one refresh-v1 pass by
    raising the bootstrap lookback (ms01 full run, 2026-12-21)."""
    import importlib
    import sync.cli as c

    monkeypatch.setenv("KSADB_V1_BOOTSTRAP_LOOKBACK_DAYS", "9999")
    importlib.reload(c)
    try:
        assert c.V1_BOOTSTRAP_LOOKBACK_DAYS == 9999
    finally:
        monkeypatch.delenv("KSADB_V1_BOOTSTRAP_LOOKBACK_DAYS")
        importlib.reload(c)
    assert c.V1_BOOTSTRAP_LOOKBACK_DAYS == 90
