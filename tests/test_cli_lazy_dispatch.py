"""Regression tests for the sync.cli lazy-attr dispatch.

The nightly sync died with ``NameError: name 'pull_rows' is not defined``
because ``pull_rows`` / ``rows_from_csv`` are PEP 562 lazy attrs: a bare
global reference inside cli.py never reaches the module's ``__getattr__``,
so it NameErrors in CI, where nothing is monkeypatched into the module dict.
Local tests passed only because they patched the attr in. The fix routes the
call sites through ``_lazy()``.

These tests drive the real dispatch with the *underlying* sync.fetch /
sync.loader functions monkeypatched — deliberately NOT the cli-level names —
so a regression back to a bare global reference would raise NameError here
instead of silently passing on a patched attribute.
"""

import sync.cli as cli


def test_pull_dispatch_resolves_pull_rows(monkeypatch):
    import sync.fetch

    captured: dict = {}
    monkeypatch.setattr(
        sync.fetch, "pull_rows", lambda: [{"run_accession": "RUN1"}]
    )
    monkeypatch.setattr(cli, "_load_curation_rules", lambda: None)
    monkeypatch.setattr(
        cli, "_deliver", lambda rows, mode: captured.update(rows=rows, mode=mode)
    )

    cli.main(["pull"])

    assert captured == {"rows": [{"run_accession": "RUN1"}], "mode": "pull"}


def test_seed_dispatch_resolves_rows_from_csv(monkeypatch, tmp_path):
    import sync.loader

    captured: dict = {}
    csv = tmp_path / "rows.csv"
    csv.write_text("run_accession\nRUN1\n")
    monkeypatch.setattr(
        sync.loader, "rows_from_csv", lambda path: [{"run_accession": "RUN1"}]
    )
    monkeypatch.setattr(
        cli, "_deliver", lambda rows, mode: captured.update(rows=rows, mode=mode)
    )

    cli.main(["seed", "--csv", str(csv)])

    assert captured == {"rows": [{"run_accession": "RUN1"}], "mode": "seed"}


def test_push_d1_dispatch_resolves_rows_from_csv(monkeypatch, tmp_path):
    import sync.loader

    captured: dict = {}
    csv = tmp_path / "rows.csv"
    csv.write_text("run_accession\nRUN1\n")
    monkeypatch.setattr(
        sync.loader, "rows_from_csv", lambda path: [{"run_accession": "RUN1"}]
    )
    monkeypatch.setattr(
        cli, "_deliver", lambda rows, mode: captured.update(rows=rows, mode=mode)
    )

    cli.main(["push-d1", "--from-csv", str(csv)])

    assert captured == {"rows": [{"run_accession": "RUN1"}], "mode": "seed"}