import argparse
import os
import sys

import requests

from sync.aggregate import run_aggregates
from sync.d1_push import (D1Error, cf_base_url, push_rows, sql_literal,
                          write_sql_files)
from sync.embed import cmd_embed
from sync.portal import COUNTRIES, fetch_country
from sync.star import row_to_entities
from sync.star_push import build_statements, filter_new_rows, push_star, write_sql_files as write_star_sql_files

V2_WATERMARK_KEY = "v2_last_sync"
# Watermark for the nightly incremental v1 refresh (refresh-v1 command).
V1_REFRESH_WATERMARK_KEY = "v1_last_refresh"

# PEP 562 lazy module attributes: sync.fetch and sync.loader pull in pandas,
# which only v1 fetch/seed commands need. Deferring them keeps `literature`
# (and any stdlib-light subcommand) runnable on minimal CI runners, while
# `sync.cli.fetch_ena_changed` etc. stay resolvable — and monkeypatchable —
# exactly like module-level names.
_LAZY_ATTRS = {
    "fetch_ena_changed": "sync.fetch",
    "pull_rows": "sync.fetch",
    "rows_from_csv": "sync.loader",
}


def __getattr__(name):
    mod = _LAZY_ATTRS.get(name)
    if mod is None:
        raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
    import importlib
    return getattr(importlib.import_module(mod), name)


def _lazy(name):
    """Resolve a _LAZY_ATTRS name through the module object.

    PEP 562 module ``__getattr__`` only fires for attribute access on the
    module object — a bare global reference inside this module never reaches
    it (NameError in CI, where nothing was monkeypatched into the module
    dict; local tests passed because they patch the attribute in). Routing
    internal call sites through getattr() keeps both contracts: a patched
    attribute wins, and an unpatched name lazily imports its heavy module.
    """
    return getattr(sys.modules[__name__], name)

# First-run bootstrap window: the portal 500s on last_updated in `fields`
# at full-slice size, so a missing watermark starts from a bounded lookback
# instead of a full re-push; the weekly full pull covers anything older.
# Operational override (KSADB_V1_BOOTSTRAP_LOOKBACK_DAYS) lets a local
# replica backfill the serving table in one pass (e.g. 9999 = full archive).
V1_BOOTSTRAP_LOOKBACK_DAYS = int(os.getenv("KSADB_V1_BOOTSTRAP_LOOKBACK_DAYS", "90"))

# D1 credentials from the environment, shaped for _d1_query(**creds).
_D1_CRED_ENV = {
    "account_id": "D1_ACCOUNT_ID",
    "database_id": "D1_DATABASE_ID",
    "api_token": "D1_API_TOKEN",
}


def _d1_creds():
    return {k: os.environ[v] for k, v in _D1_CRED_ENV.items()}




def _load_curation_rules():
    """Activate D1 curation rules (migration 0008) for this process.

    Silent fallback to code constants when the tables are absent or D1 is
    unreachable (local SQL-file mode, pre-0008 databases): curation is an
    optimization, never a sync failure mode.
    """
    from sync.curation import load_rules, set_rules

    def query_fn(sql):
        # _d1_creds() raises when env vars are missing (dry-run, local
        # SQL mode); load_rules catches per-dataset and falls back to defaults.
        body = _d1_query(sql, base_url=cf_base_url(), **_d1_creds())
        return body.get("result", [{}])[0].get("results", [])

    try:
        rules = load_rules(query_fn)
        set_rules(rules)
        print(
            f"curation rules loaded from D1: {len(rules.pathogens)} pathogens, "
            f"{len(rules.institutions)} institutions, {len(rules.countries)} countries"
        )
    except Exception as e:
        print(f"curation rules unavailable ({e}); using code defaults",
              file=sys.stderr)


def _deliver(rows: list[dict], mode: str) -> None:
    out_dir = os.getenv("KSADB_D1_SQL_OUT")
    if out_dir:
        files = write_sql_files(rows, out_dir, mode=mode)
        print(f"sql written: {len(files)} files -> {out_dir}")
        return
    stats = push_rows(
        rows, mode=mode,
        account_id=os.environ["D1_ACCOUNT_ID"],
        database_id=os.environ["D1_DATABASE_ID"],
        api_token=os.environ["D1_API_TOKEN"],
        base_url=cf_base_url(),
    )
    print(f"push done: {stats}")


def pull_portal_slice(countries=None, since=None) -> list[dict]:
    wanted = countries or list(COUNTRIES.values())
    rows = []
    for value in wanted:
        rows.extend(fetch_country(value, since=since))
    return rows


def _d1_query(sql, *, account_id, database_id, api_token,
              base_url=None) -> dict:
    if base_url is None:
        base_url = cf_base_url()
    url = (f"{base_url}/accounts/{account_id}"
           f"/d1/database/{database_id}/query")
    resp = requests.post(url, headers={"Authorization": f"Bearer {api_token}"},
                         json={"batch": [{"sql": sql}]}, timeout=120)
    if resp.status_code >= 400:
        raise D1Error(f"D1 HTTP {resp.status_code} for query "
                      f"{sql[:80]!r}: {resp.text[:500]}")
    body = resp.json()
    if not body.get("success"):
        raise D1Error(f"D1 query failed: {body.get('errors')}")
    return body


def _env_int(name):
    raw = os.getenv(name)
    if not raw:
        return None
    try:
        return int(raw)
    except ValueError:
        return None


def _existing_runs(*, account_id, database_id, api_token,
                   base_url=None) -> set:
    """All run accessions currently in ena_runs (for resume de-dup)."""
    body = _d1_query("SELECT run_accession FROM ena_runs",
                     account_id=account_id, database_id=database_id,
                     api_token=api_token, base_url=base_url)
    return {r["run_accession"]
            for res in body.get("result", []) for r in res.get("results", [])}


def _read_v2_watermark(*, account_id, database_id, api_token,
                       base_url=None):
    """Return the stored v2 watermark, or None if unset/unavailable.

    A missing sync_meta table (migration not applied) is treated as "no
    watermark" so the first run bootstraps with a full pull.
    """
    try:
        body = _d1_query(
            "SELECT value FROM sync_meta WHERE key = "
            f"{sql_literal(V2_WATERMARK_KEY)}",
            account_id=account_id, database_id=database_id,
            api_token=api_token, base_url=base_url)
    except D1Error:
        # A missing sync_meta table (migration not applied) and an
        # unavailable D1 (e.g. the free-tier read quota closed — the
        # nightly syncs died this way since 2026-11-14) both degrade to
        # "no watermark": the caller bootstraps (bounded lookback / full
        # slice) instead of crashing the run.
        return None
    results = body.get("result", [{}])[0].get("results", [])
    return results[0]["value"] if results else None


def _write_v2_watermark(value, *, account_id, database_id, api_token,
                        base_url=None):
    stmt = ("INSERT INTO sync_meta (key, value) VALUES "
            f"({sql_literal(V2_WATERMARK_KEY)}, {sql_literal(value)}) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    push_star([stmt], account_id=account_id, database_id=database_id,
              api_token=api_token, base_url=base_url)


def _read_meta_watermark(key, creds):
    """Watermark stored under `key`, or None if unset/unavailable.

    A missing sync_meta table (migration not applied) counts as "no
    watermark" so the first run bootstraps with a full fetch.
    """
    try:
        body = _d1_query(
            f"SELECT value FROM sync_meta WHERE key = {sql_literal(key)}",
            **creds)
    except D1Error:
        # A missing sync_meta table (migration not applied) and an
        # unavailable D1 (e.g. the free-tier read quota closed — the
        # nightly syncs died this way since 2026-11-14) both degrade to
        # "no watermark": the caller bootstraps (bounded lookback / full
        # slice) instead of crashing the run.
        return None
    results = body.get("result", [{}])[0].get("results", [])
    return results[0]["value"] if results else None


def _write_meta_watermark(key, value, creds):
    stmt = ("INSERT INTO sync_meta (key, value) VALUES "
            f"({sql_literal(key)}, {sql_literal(value)}) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    push_star([stmt], base_url=cf_base_url(), **creds)


def cmd_refresh_v1(args):
    """Nightly incremental refresh of the v1 runs table (ENA rows only).

    D1 meters ROW writes, not statements: the full `pull` rewrites ~48k
    rows every night no matter how clever the rebuild SQL is. ENA metadata
    changes slowly, so this re-fetches only the runs whose portal
    last_updated moved past the watermark and pushes just those, through
    the exact same mapping (_ena_row via fetch_ena_changed) and push path
    as `pull` — parity is structural, not re-derived. NCBI-only rows keep
    the weekly full pull (Sunday cron).
    """
    _load_curation_rules()
    out_dir = os.getenv("KSADB_D1_SQL_OUT")
    creds = None
    since = None
    if not args.dry_run:
        # The watermark READ is ungated in SQL-out mode (read-only,
        # fail-soft): a SQL-out replica still gets an incremental slice
        # instead of re-pulling the full archive every night. The WRITE
        # stays push-mode-only — in SQL-out mode the operator (or the
        # nightly script) owns watermark persistence.
        try:
            read_creds = _d1_creds()
            since = _read_meta_watermark(V1_REFRESH_WATERMARK_KEY, read_creds)
            if not out_dir:
                creds = read_creds
        except (KeyError, OSError):
            since = None
    if since is None:
        # First run: bootstrap the watermark with a bounded lookback
        # instead of pushing the whole slice — the portal 500s when
        # last_updated is requested in `fields` at full-slice size, and
        # unchanged rows don't need re-pushing anyway. Anything older
        # than the lookback is covered by the weekly full pull.
        from datetime import date, timedelta
        since = (
            date.today() - timedelta(days=V1_BOOTSTRAP_LOOKBACK_DAYS)
        ).isoformat()
        print(
            f"no {V1_REFRESH_WATERMARK_KEY} watermark — bootstrapping with a "
            f"{V1_BOOTSTRAP_LOOKBACK_DAYS}-day lookback (since {since})"
        )
    rows, newest = _lazy("fetch_ena_changed")(since=since)
    label = since
    if args.dry_run:
        print(f"{len(rows)} ENA runs changed since {label}")
        return
    if not rows:
        print(f"no ENA changes since {label}")
        return
    _deliver(rows, mode="refresh-ena")
    if creds and newest:
        _write_meta_watermark(V1_REFRESH_WATERMARK_KEY, newest, creds)
        print(f"v1 refresh watermark -> {newest}")


def cmd_pull_v2(args):
    # Curation rules (migration 0008) first: normalize/star reads below pick
    # them up via current_rules(). Falls back to code constants on any error.
    _load_curation_rules()
    # Incremental slice: the watermark READ is ungated in SQL-out mode too
    # (read-only, fail-soft) — a SQL-out replica gets an incremental slice
    # instead of re-pulling the full star archive every night. The WRITE
    # stays push-mode-only (the out_dir early-return below never reaches
    # it); the operator/nightly script owns watermark persistence.
    out_dir = os.getenv("KSADB_D1_SQL_OUT")
    base_url = cf_base_url()
    since = None
    if not args.dry_run:
        try:
            since = _read_v2_watermark(account_id=os.environ["D1_ACCOUNT_ID"],
                                       database_id=os.environ["D1_DATABASE_ID"],
                                       api_token=os.environ["D1_API_TOKEN"],
                                       base_url=base_url)
        except KeyError:
            since = None
        if since:
            print(f"incremental sync since {since}")
    rows = pull_portal_slice(args.country or None, since=since)
    entities = [row_to_entities(r) for r in rows]
    if args.dry_run:
        print(f"{len(entities)} entities from {len(rows)} runs")
        return
    stmts = build_statements(entities)
    if out_dir:
        files = write_star_sql_files(stmts, out_dir)
        print(f"sql written: {len(files)} files -> {out_dir}")
        return
    # Resume (real push path only): drop entities whose run is already in D1
    # (e.g. a previous run died mid-push). Keeps re-runs inside the daily
    # write budget. Safe for FKs: batches apply as a strict prefix, so any
    # run already in D1 has its study/sample rows already in D1 too.
    existing = _existing_runs(account_id=os.environ["D1_ACCOUNT_ID"],
                              database_id=os.environ["D1_DATABASE_ID"],
                              api_token=os.environ["D1_API_TOKEN"],
                              base_url=base_url)
    all_rows = rows
    before = len(rows)
    rows = filter_new_rows(rows, existing)
    if before - len(rows):
        print(f"resume: skipping {before - len(rows)} runs already in D1")
    # Nightly write-budget cap: push at most this many NEW runs per night.
    # The resume logic picks up where the previous night stopped, so the
    # bootstrap fills gradually; raise or unset V2_MAX_RUNS to scale up.
    max_runs = args.max_runs or _env_int("V2_MAX_RUNS")
    if max_runs is not None and len(rows) > max_runs:
        print(f"capping tonight's push at {max_runs} of {len(rows)} new runs")
        rows = rows[:max_runs]
        capped = True
    else:
        capped = False
    if not rows:
        print("nothing new to push")
        return
    entities = [row_to_entities(r) for r in rows]
    stmts = build_statements(entities)
    stats = push_star(stmts, account_id=os.environ["D1_ACCOUNT_ID"],
                      database_id=os.environ["D1_DATABASE_ID"],
                      api_token=os.environ["D1_API_TOKEN"],
                      base_url=base_url)
    print(f"push done: {stats}")
    # Advance the watermark only after a successful push, and only to the
    # newest row actually fetched — a run with zero changed rows leaves it
    # untouched so the next run re-scans the same window. Uses all_rows (not
    # the resume-filtered subset) so a resumed run never regresses it. On a
    # CAPPED run the tail is deliberately unpushed, so advancing would skip
    # it forever — leave the watermark for the next night.
    updated = [] if capped else [r.get("last_updated") for r in all_rows if r.get("last_updated")]
    if updated:
        _write_v2_watermark(max(updated), account_id=os.environ["D1_ACCOUNT_ID"],
                            database_id=os.environ["D1_DATABASE_ID"],
                            api_token=os.environ["D1_API_TOKEN"],
                            base_url=base_url)


def cmd_aggregate(args):
    paths = run_aggregates(
        account_id=os.environ["D1_ACCOUNT_ID"],
        database_id=os.environ["D1_DATABASE_ID"],
        api_token=os.environ["D1_API_TOKEN"],
        out_dir=args.out_dir,
        base_url=cf_base_url(),
    )
    print(f"aggregates written: {len(paths)} files -> {args.out_dir}")


def cmd_literature(args):
    from .literature import run_literature
    artifact = run_literature(args.projects, args.out,
                              limit=args.limit, rate_sleep=args.sleep)
    print(f"publications: {artifact['linked']}/{artifact['accessions']} "
          f"projects linked · {artifact['papers_total']} papers · "
          f"{artifact['citations_total']} citations -> {args.out}")


def main(argv=None):
    parser = argparse.ArgumentParser(prog="ksadb-sync")
    sub = parser.add_subparsers(dest="command", required=True)
    p_seed = sub.add_parser("seed")
    p_seed.add_argument("--csv", required=True)
    sub.add_parser("pull")
    p_push = sub.add_parser("push-d1")
    p_push.add_argument("--from-csv", required=True)
    p_v2 = sub.add_parser("pull-v2")
    p_v2.add_argument("--country", action="append")
    p_v2.add_argument("--dry-run", action="store_true")
    p_v2.add_argument("--max-runs", type=int, default=None,
                      help="cap new runs pushed tonight (bootstrap pacing; "
                           "the resume logic continues next run)")
    p_rv1 = sub.add_parser(
        "refresh-v1",
        help="nightly incremental ENA refresh of v1 runs (watermarked)")
    p_rv1.add_argument("--dry-run", action="store_true")
    p_agg = sub.add_parser("aggregate")
    p_agg.add_argument("--out-dir", required=True)
    p_lit = sub.add_parser(
        "literature",
        help="study→publication linkage + impact (weekly; zero D1 reads)")
    p_lit.add_argument("--projects", required=True,
                      help="institution-projects.json aggregate or the "
                           "committed flat snapshot (both accepted)")
    p_lit.add_argument("--out", required=True)
    p_lit.add_argument("--limit", type=int, default=0,
                      help="cap accessions processed (0 = all)")
    p_lit.add_argument("--sleep", type=float, default=0.4,
                      help="polite delay between external calls (seconds)")
    sub.add_parser("embed")
    args = parser.parse_args(argv)

    if args.command == "seed":
        _deliver(_lazy("rows_from_csv")(args.csv), mode="seed")
    elif args.command == "push-d1":
        _deliver(_lazy("rows_from_csv")(args.from_csv), mode="seed")
    elif args.command == "pull-v2":
        cmd_pull_v2(args)
    elif args.command == "refresh-v1":
        cmd_refresh_v1(args)
    elif args.command == "aggregate":
        cmd_aggregate(args)
    elif args.command == "literature":
        cmd_literature(args)
    elif args.command == "embed":
        cmd_embed()
    else:
        _load_curation_rules()
        _deliver(_lazy("pull_rows")(), mode="pull")


if __name__ == "__main__":
    main()
