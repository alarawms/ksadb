"""O10 — collection-year lens: deterministic normalisation + aggregation.

collection_date is free text in ENA (empty strings, "restricted access",
typos like 2922-08-23). These tests pin the normalisation rules and the
counted-not-dropped guarantee: garbage is never silently lost.
"""

from sync.aggregate import COLLECTION_YEAR_SQL, _build_collection_year, _collection_year


def test_sql_is_saudi_scoped():
    assert "JOIN samples s" in COLLECTION_YEAR_SQL
    assert "s.country = 'SA'" in COLLECTION_YEAR_SQL
    assert "GROUP BY s.collection_date" in COLLECTION_YEAR_SQL


def test_collection_year_normalisation():
    cy = 2026
    # valid shapes
    assert _collection_year("1990-10-26", cy) == 1990
    assert _collection_year("2009-09", cy) == 2009
    assert _collection_year("2009", cy) == 2009
    assert _collection_year(" 2015-03-01 ", cy) == 2015
    # boundary years
    assert _collection_year("1900-01-20", cy) == 1900          # floor inclusive
    assert _collection_year("2027-06-15", cy) == 2027           # current+1 inclusive
    # garbage → None (never silently dropped; counted as unparsed)
    assert _collection_year("2922-08-23", cy) is None            # future typo
    assert _collection_year("1899-12-31", cy) is None            # below floor
    assert _collection_year("restricted access", cy) is None
    assert _collection_year("", cy) is None
    assert _collection_year(None, cy) is None
    assert _collection_year("20th century", cy) is None


def test_build_collection_year_counts_unparsed():
    rows = [
        {"collection_date": "1990-10-26", "runs": 1},
        {"collection_date": "2009-09-25", "runs": 5},
        {"collection_date": "2009-06", "runs": 2},
        {"collection_date": "restricted access", "runs": 7},
        {"collection_date": "", "runs": 3},
        {"collection_date": "2922-08-23", "runs": 1},
    ]
    agg = _build_collection_year(rows, current_year=2026)
    assert agg["years"] == [{"year": 1990, "runs": 1}, {"year": 2009, "runs": 7}]
    assert agg["dated_runs"] == 8
    assert agg["unparsed_values"] == 3
    assert agg["unparsed_runs"] == 11
    assert "never silently dropped" in agg["note"]


def test_build_collection_year_empty():
    agg = _build_collection_year([], current_year=2026)
    assert agg["years"] == []
    assert agg["dated_runs"] == 0
    assert agg["unparsed_values"] == 0