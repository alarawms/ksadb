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


from sync.aggregate import (_build_institutions, INSTITUTIONS_SQL,
                             _load_center_name_map)


def test_institutions_sql_is_saudi_scoped():
    assert "JOIN samples s" in INSTITUTIONS_SQL
    assert "s.country = 'SA'" in INSTITUTIONS_SQL
    assert "GROUP BY sub.center_name" in INSTITUTIONS_SQL
    # no LIMIT — canonical grouping needs every center_name (KAUST alone
    # absorbs 180+ raw center_names incl. resolved SUB-ids)
    assert "LIMIT" not in INSTITUTIONS_SQL


def test_build_institutions_merges_and_resolves():
    cmap = {
        "KAUST": {"canonical": "King Abdullah University of Science and Technology",
                  "state": "curated", "is_institution": True, "is_saudi": True},
        "WDRC KAUST": {"canonical": "King Abdullah University of Science and Technology",
                       "state": "curated", "is_institution": True, "is_saudi": True},
        "SUB14861649": {"canonical": "King Abdulaziz University",
                        "state": "curated", "is_institution": True, "is_saudi": True},
        "KAIMRC": {"canonical": "King Abdullah International Medical Research Center",
                   "state": "curated", "is_institution": True, "is_saudi": True},
    }
    rows = [
        {"name": "KAUST", "runs": 733, "studies": 40, "bytes": 1000},
        {"name": "WDRC KAUST", "runs": 2574, "studies": 60, "bytes": 2000},
        {"name": "SUB14861649", "runs": 83, "studies": 5, "bytes": 500},
        {"name": "KAIMRC", "runs": 196, "studies": 10, "bytes": 300},
        {"name": None, "runs": 5, "studies": 1, "bytes": 10},
    ]
    out = _build_institutions(rows, cmap)
    by_name = {r["name"]: r for r in out}
    # KAUST alias variants merge under the canonical
    assert by_name["King Abdullah University of Science and Technology"]["runs"] == 733 + 2574
    # SUB-id resolves to its institute via the center-name map
    assert by_name["King Abdulaziz University"]["runs"] == 83
    # KAIMRC stays DISTINCT from KAUST / King Abdulaziz University
    assert by_name["King Abdullah International Medical Research Center"]["runs"] == 196
    assert len(by_name) == 3
    # NULL dropped; sorted by runs desc
    assert out[0]["name"] == "King Abdullah University of Science and Technology"
    assert not any(r["name"] is None for r in out)


def test_build_institutions_unmapped_and_empty_map():
    rows = [{"name": "Mystery Lab", "runs": 7, "studies": 2, "bytes": 90}]
    out = _build_institutions(rows, {})  # empty map -> bare-name fallback
    assert out[0]["name"] == "Mystery Lab"
    assert out[0]["state"] == "unmapped"


def test_build_institutions_non_institute_needs_false_majority():
    cmap = {
        "A Lab": {"canonical": "Some Institute", "state": "predicted",
                  "is_institution": True, "is_saudi": True},
        "B Lab": {"canonical": "Some Institute", "state": "predicted",
                  "is_institution": True, "is_saudi": True},
        "C SUB": {"canonical": "Some Institute", "state": "predicted",
                  "is_institution": False, "is_saudi": True},  # noisy outlier
        "D Corp": {"canonical": "Some Company", "state": "predicted",
                   "is_institution": False, "is_saudi": False},
        "E Corp": {"canonical": "Some Company", "state": "predicted",
                   "is_institution": False, "is_saudi": False},
    }
    rows = [{"name": k, "runs": 10, "studies": 1, "bytes": 100} for k in cmap]
    out = _build_institutions(rows, cmap)
    by_name = {r["name"]: r for r in out}
    # 2T/1F -> institution: one noisy false must not taint the canonical
    # (observed in prod data: KAIMRC, 12 true sources vs 1 false)
    assert by_name["Some Institute"]["is_institution"] is True
    # 0T/2F -> non-institute: strict false majority keeps the badge honest
    assert by_name["Some Company"]["is_institution"] is False


def test_load_center_name_map_reads_committed_artifact():
    cmap = _load_center_name_map()
    if cmap:  # artifact present in the repo
        assert cmap["KAUST"]["canonical"] == \
            "King Abdullah University of Science and Technology"


from sync.aggregate import (_build_institution_projects, _build_by_environment,
                            _build_month_dim, INSTITUTION_PROJECTS_SQL,
                            MONTH_DIM_SQL, PROJECT_ORGANISMS_SQL)


def test_project_sqls_are_saudi_scoped():
    for sql in (INSTITUTION_PROJECTS_SQL, PROJECT_ORGANISMS_SQL, MONTH_DIM_SQL):
        assert "JOIN samples s" in sql
        assert "s.country = 'SA'" in sql
        assert "GROUP BY" in sql


def test_build_month_dim_pivots_totals_habitat_institution_state():
    cmap = {
        "KAUST": {"canonical": "King Abdullah University of Science and Technology",
                  "state": "curated"},
    }
    org_env = {"Staphylococcus": {"status": "environment", "label": "soil"}}
    rows = [
        # organism row feeds habitat; the NULL-organism row still feeds
        # total/institution/state (month totals stay consistent with by-month)
        {"month": "2024-01", "name": "KAUST", "accession": "PRJ1",
         "organism": "Staphylococcus", "tax_id": 1280, "runs": 10},
        {"month": "2024-01", "name": "KAUST", "accession": "PRJ1",
         "organism": None, "tax_id": None, "runs": 5},
        {"month": "2024-02", "name": "KAIMRC", "accession": "PRJ2",
         "organism": "Coriobacteriaceae", "tax_id": 561, "runs": 7},
    ]
    md = _build_month_dim(rows, cmap, org_env)
    assert md["months"] == ["2024-01", "2024-02"]
    assert md["total"] == {"2024-01": 15, "2024-02": 7}
    assert md["habitat"] == {"2024-01": {"soil": 10}}
    assert md["institution"]["2024-01"] == {
        "King Abdullah University of Science and Technology": 15}
    # KAIMRC is not in the map: bare-name canonical + unmapped state
    assert md["institution"]["2024-02"] == {"KAIMRC": 7}
    assert md["state"]["2024-01"] == {"curated": 15}
    assert md["state"]["2024-02"] == {"unmapped": 7}


def test_build_month_dim_caps_institutions_per_month():
    rows = [
        {"month": "2024-01", "name": f"INST{i}", "accession": f"PRJ{i}",
         "organism": None, "tax_id": None, "runs": i + 1}
        for i in range(20)
    ]
    md = _build_month_dim(rows, {}, {}, max_institutions=5)
    assert len(md["institution"]["2024-01"]) == 5
    # the cap keeps the biggest five
    top = sorted(md["institution"]["2024-01"].values(), reverse=True)
    assert top == [20, 19, 18, 17, 16]


def test_build_institution_projects_merges_and_enriches():
    cmap = {
        "KAUST": {"canonical": "King Abdullah University of Science and Technology",
                  "state": "curated"},
    }
    taxa = {"562": {"name": "Escherichia coli", "rank": "species",
                    "lineage": ["Bacteria", "Pseudomonadota",
                                "Gammaproteobacteria", "Enterobacterales",
                                "Enterobacteriaceae", "Escherichia",
                                "Escherichia coli"]}}
    org_env = {
        "coral metagenome": {"status": "environment", "label": "coral reef",
                            "envo": "ENVO_00000150"},
        "Escherichia coli": {"status": "organism_only"},
    }
    proj_rows = [
        {"name": "KAUST", "accession": "PRJ1", "title": "T", "runs": 10,
         "samples": 2, "bytes": 100,
         "first_date": "2022-03-14", "last_date": "2024-06-02"},
        # alias-decorated raw postdates the map: bare-name fallback applies
        {"name": "KAUST;LAB", "accession": "PRJ2", "title": None, "runs": 4,
         "samples": 1, "bytes": 10},
    ]
    org_rows = [
        {"accession": "PRJ1", "organism": "coral metagenome", "runs": 6,
         "tax_id": None},
        {"accession": "PRJ1", "organism": "Escherichia coli", "runs": 4,
         "tax_id": 562},
    ]
    out = _build_institution_projects(proj_rows, org_rows, cmap, taxa, org_env)
    inst = out["King Abdullah University of Science and Technology"]
    # both raws merge under the canonical (alias fallback), sorted by runs
    assert inst["projects_count"] == 2
    p = inst["projects"][0]
    assert p["accession"] == "PRJ1" and p["runs"] == 10 and p["samples"] == 2
    assert p["state"] == "curated"
    # ontology: habitat label from the O1 map; keywords skip the organism's
    # own string and carry the next-specific Linnean names
    assert p["environments"] == ["coral reef"]
    assert "Escherichia" in p["keywords"]
    assert "Escherichia coli" not in p["keywords"]
    # organisms sorted by runs desc, enrichment attached
    assert p["organisms"][0]["runs"] == 6
    assert p["organisms"][0]["environment"] == "coral reef"
    assert inst["projects"][1]["state"] == "curated"  # fallback kept state
    # study-date columns carry through; a missing date degrades to null
    assert p["first_date"] == "2022-03-14"
    assert p["last_date"] == "2024-06-02"
    assert inst["projects"][1]["first_date"] is None


def test_build_institution_projects_degrades_without_artifacts():
    proj_rows = [{"name": "Mystery Lab", "accession": "PRJ9", "title": None,
                 "runs": 3, "samples": 1, "bytes": 0}]
    org_rows = [{"accession": "PRJ9", "organism": "odd string", "runs": 3,
                 "tax_id": None}]
    out = _build_institution_projects(proj_rows, org_rows, {}, {}, {})
    p = out["Mystery Lab"]["projects"][0]
    assert p["state"] == "unmapped"
    assert p["keywords"] == ["odd string"]  # organism string is the keyword
    assert p["environments"] == []


def test_build_by_environment_coverage_and_top():
    org_env = {
        "coral metagenome": {"status": "environment", "label": "coral reef",
                             "envo": "ENVO_00000150"},
        "soil metagenome": {"status": "environment", "label": "soil",
                           "envo": "ENVO_00001998"},
        "Homo sapiens": {"status": "organism_only"},
    }
    org_rows = [
        {"accession": "A", "organism": "coral metagenome", "runs": 6,
         "tax_id": None},
        {"accession": "B", "organism": "coral metagenome", "runs": 4,
         "tax_id": None},
        {"accession": "A", "organism": "soil metagenome", "runs": 5,
         "tax_id": None},
        {"accession": "B", "organism": "Homo sapiens", "runs": 3,
         "tax_id": None},
        {"accession": "B", "organism": "new string", "runs": 2, "tax_id": None},
    ]
    be = _build_by_environment(org_rows, org_env)
    c = be["coverage"]
    assert c["total_runs"] == 20
    assert c["environment"] == 15
    assert c["organism_only"] == 3
    assert c["unmapped"] == 2  # honest gap signal, not a silent drop
    assert be["environments"][0] == {"label": "coral reef",
                                     "envo": "ENVO_00000150", "runs": 10,
                                     "pct": 50.0}
    assert be["environments"][1]["label"] == "soil"
