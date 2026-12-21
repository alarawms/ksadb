"""refresh-v1: nightly incremental ENA refresh of the v1 runs table.

Parity with the full pull is structural — fetch_ena_changed reuses the
same ENA_FIELDS, _ena_row mapping and push path — and pinned here by the
first test. The rest cover watermark behavior and the no-work cases that
keep nightly D1 row writes near zero.
"""
import argparse

import sync.cli as cli
from sync.fetch import ENA_FIELDS, fetch_ena, fetch_ena_changed


def make_tsv(records):
    """Canned TSV in the same column order as the portal fields param."""
    cols = ENA_FIELDS.split(",")
    lines = ["\t".join(cols)]
    for rec in records:
        lines.append("\t".join(
            "" if rec.get(c) is None else str(rec.get(c)) for c in cols))
    return "\n".join(lines) + "\n"


REC1 = {
    "run_accession": "ERR1000001", "study_accession": "PRJEB40001",
    "secondary_sample_accession": "SAMEA1000001", "base_count": "5000000",
    "read_count": "50000", "first_public": "2026-01-15",
    "instrument_platform": "ILLUMINA", "instrument_model": "NovaSeq 6000",
    "library_strategy": "WGS", "library_source": "GENOMIC",
    "scientific_name": "Klebsiella pneumoniae", "center_name": "KAUST",
    "last_updated": "2026-12-20T03:00:00Z",
}
REC2 = dict(REC1, run_accession="ERR1000002", center_name="KACST",
            last_updated="")  # blank stamp -> NaN after TSV round-trip


class FakeResp:
    def __init__(self, text):
        self.text = text

    def raise_for_status(self):
        pass


class FakeHttp:
    def __init__(self, tsv):
        self.tsv = tsv
        self.queries = []

    def get(self, url, params=None, headers=None, timeout=None):
        self.queries.append((params or {}).get("query", ""))
        return FakeResp(self.tsv)


def test_fetch_ena_changed_produces_identical_rows_to_fetch_ena():
    """Parity: same records -> same canonical rows through both paths."""
    tsv = make_tsv([REC1, REC2])
    rows_changed, newest = fetch_ena_changed(since=None, http=FakeHttp(tsv))
    rows_full = fetch_ena(http=FakeHttp(tsv))
    assert rows_changed == rows_full
    assert len(rows_changed) == 2
    assert rows_changed[0]["source"] == "ENA"
    # curation integration flows through the refresh path too
    assert rows_changed[0]["is_pathogen"] == 1
    assert rows_changed[0]["institution_name"] == "KAUST"
    assert newest == "2026-12-20T03:00:00Z"


def test_fetch_ena_changed_appends_since_filter_and_skips_blank_stamps():
    http = FakeHttp(make_tsv([REC2]))
    rows, newest = fetch_ena_changed(since="2026-12-01T00:00:00Z", http=http)
    assert http.queries[0].startswith('country="Saudi Arabia"')
    assert 'last_updated>="2026-12-01T00:00:00Z"' in http.queries[0]
    assert rows and newest is None  # blank last_updated must not advance it


def _args(dry_run=False):
    return argparse.Namespace(dry_run=dry_run)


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


def test_refresh_v1_first_run_pushes_and_sets_watermark(monkeypatch):
    calls = {}
    _wire(monkeypatch, calls, watermark=None,
          slice_result=([{"run_accession": "ERR9"}], "2026-12-21T03:00:00Z"))
    cli.cmd_refresh_v1(_args())
    assert calls["since"] is None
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
    assert "1 ENA runs changed since the beginning" in capsys.readouterr().out


def test_refresh_v1_sql_out_mode_skips_watermark(monkeypatch, tmp_path):
    calls = {}
    _wire(monkeypatch, calls, out_dir=str(tmp_path),
          slice_result=([{"run_accession": "ERR9"}], "2026-12-21T03:00:00Z"))
    cli.cmd_refresh_v1(_args())
    assert "read_key" not in calls   # no watermark read without creds
    assert "written" not in calls    # and no watermark write
    assert calls.get("mode") == "refresh-ena"