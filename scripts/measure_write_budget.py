#!/usr/bin/env python3
"""Measure the nightly D1 write-budget delta: full pull vs incremental refresh.

The nightly sync used to re-push the whole ENA Saudi slice (~47k row
writes). Since FR-7.1 it pushes only rows whose portal `last_updated`
moved past the `v1_last_refresh` watermark. This script quantifies the
churn so the claim stays honest:

  python scripts/measure_write_budget.py [--days 7]

It queries the ENA Portal API for:
  * the current size of the Saudi slice (full-pull nightly cost),
  * rows changed in the trailing `--days` window (refresh-v1 cost),
  * the implied daily average and the write-budget utilization.

Run it after big submission waves or to re-validate PRD §12 numbers.
The portal is public; no credentials needed. Two requests total.
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from datetime import date, timedelta

import requests

PORTAL = "https://www.ebi.ac.uk/ena/portal/api/search"
SA_QUERY = 'country="Saudi Arabia"'
DAILY_WRITE_BUDGET = 100_000  # Cloudflare D1 free tier, rows/day


def count_rows(query: str, fields: str = "run_accession") -> int:
    resp = requests.get(
        PORTAL,
        params={
            "result": "read_run",
            "query": query,
            "fields": fields,
            "format": "json",
        },
        timeout=120,
    )
    resp.raise_for_status()
    return len(json.loads(resp.text))


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--days", type=int, default=7,
                    help="churn window in days (default 7)")
    args = ap.parse_args()

    total = count_rows(SA_QUERY)
    time.sleep(2)  # be polite to the portal
    since = (date.today() - timedelta(days=args.days)).isoformat()
    changed = count_rows(f'{SA_QUERY} AND last_updated>="{since}"')

    daily = changed / args.days
    old_cost = total
    new_cost = max(round(daily), 1)
    print(f"ENA Saudi slice total:      {total:>7,} runs  "
          f"(full-pull nightly cost)")
    print(f"Changed since {since}:      {changed:>7,} rows  "
          f"({args.days}-day window)")
    print(f"Implied daily churn:        {daily:>7.1f} rows/day")
    print(f"refresh-v1 nightly cost:    {new_cost:>7,} row-writes")
    print(f"Reduction:                  "
          f"{100 * (1 - new_cost / old_cost):.2f}%  "
          f"({old_cost:,} -> {new_cost:,})")
    print(f"Budget check (D1 free {DAILY_WRITE_BUDGET:,} writes/day): "
          f"nightly refresh uses {100 * new_cost / DAILY_WRITE_BUDGET:.3f}%; "
          f"even the weekly full pull uses "
          f"{100 * old_cost / DAILY_WRITE_BUDGET:.1f}%")
    if new_cost * 7 > old_cost:
        print("WARNING: weekly churn exceeds the full-pull cost — "
              "incremental refresh is not paying off yet", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())