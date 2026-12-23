from sync.aggregate import AGGREGATES


def test_known_aggregates():
    assert set(AGGREGATES) >= {"summary", "v1-summary", "by-month", "by-country",
                              "by-organism", "by-submitter", "by-platform",
                              "by-strategy", "by-region"}
    assert "GROUP BY" in AGGREGATES["by-country"]
    # summary must not GROUP BY
    assert "GROUP BY" not in AGGREGATES["summary"]
    # v1-summary feeds /api/search's unfiltered total from R2 (no live
    # COUNT per cache miss); single-table count of the flat catalog.
    assert "FROM runs" in AGGREGATES["v1-summary"]
    assert "GROUP BY" not in AGGREGATES["v1-summary"]


def test_all_aggregates_are_saudi_scoped():
    """Dashboard aggregates power the Saudi-scope portal: every aggregate must
    restrict to samples.country = 'SA' (the store deliberately holds all GCC
    rows; read paths must never leak them).

    v1-summary is exempt: it counts the flat v1 `runs` catalog, which is
    Saudi-scoped by construction (the sync pushes only Saudi rows) and has
    no samples join."""
    for name, sql in AGGREGATES.items():
        if name == "v1-summary":
            continue
        assert "JOIN samples s" in sql, f"{name}: missing samples join"
        assert "s.country = 'SA'" in sql, f"{name}: missing Saudi filter"


from sync.aggregate import _merge_submitter_rows


def test_merge_submitter_rows_aliases():
    """The same institution under ";ALIAS" and "(ALIAS)" center_name
    variants merges into one row (audit item 12: duplicate KAUST entries
    in Top submitters). NULL names are dropped; rows re-sort by merged
    runs."""
    rows = [
        {"name": "King Abdullah University of Science and Technology;KAUST",
         "runs": 6952, "studies": 32},
        {"name": "King Abdullah University of Science and Technology",
         "runs": 4321, "studies": 19},
        {"name": "King Abdullah University of Science and Technology (KAUST)",
         "runs": 240, "studies": 4},
        {"name": "WDRC KAUST", "runs": 2574, "studies": 55},
        {"name": None, "runs": 10, "studies": 1},
    ]
    out = _merge_submitter_rows(rows)
    assert out == [
        {"name": "King Abdullah University of Science and Technology",
         "runs": 11513, "studies": 55},
        {"name": "WDRC KAUST", "runs": 2574, "studies": 55},
    ]
