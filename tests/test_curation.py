"""Curation rules (migration 0008 / PRD FR-7.2).

Three guarantees under test:
1. Seed parity — the migration's INSERT statements must equal the Python
   constants they were generated from, so code and DB cannot drift.
2. Behavior — default rules reproduce pre-0008 normalization exactly.
3. Override — rules loaded from D1 rows win over code constants, and any
   broken/empty dataset falls back silently.
"""
import re
from pathlib import Path

import pytest

from sync.curation import CurationRules, current_rules, default_rules, load_rules, set_rules
from sync.institutions import SAUDI_INSTITUTION_KEYWORDS, normalize_institution
from sync.normalize import PATHOGEN_KEYWORDS, compute_is_pathogen
from sync.star import _COUNTRY_ALIASES, GCC, normalize_country

MIGRATION = Path(__file__).resolve().parents[1] / "migrations" / "0008_curation_tables.sql"


def _seeded_values(sql_text, table):
    """Extract (tuple-of-quoted-strings) rows from an INSERT OR IGNORE block."""
    m = re.search(
        rf"INSERT OR IGNORE INTO {table}[^;]*VALUES(.*?);", sql_text, re.DOTALL
    )
    assert m, f"no INSERT block for {table}"
    rows = []
    # Robust parse: every quoted-string tuple inside the VALUES block.
    for pm in re.finditer(r"\(([^()]*)\)", m.group(1)):
        vals = tuple(v.replace("''", "'") for v in re.findall(r"'((?:[^']|'')*)'", pm.group(1)))
        if vals:
            rows.append(vals)
    return rows


@pytest.fixture(autouse=True)
def _reset_active_rules():
    """Every test starts and ends with no process-wide active rules."""
    import sync.curation as cur

    saved = cur._ACTIVE
    cur._ACTIVE = None
    yield
    cur._ACTIVE = saved


# --- 1. Seed parity ---------------------------------------------------------

def test_migration_file_exists_and_creates_all_three_tables():
    sql = MIGRATION.read_text()
    for table in ("pathogen_taxa", "institution_aliases", "country_aliases"):
        assert f"CREATE TABLE IF NOT EXISTS {table}" in sql


def test_pathogen_seeds_match_code_constants():
    sql = MIGRATION.read_text()
    seeded = {r[0] for r in _seeded_values(sql, "pathogen_taxa")}
    assert seeded == set(PATHOGEN_KEYWORDS)


def test_institution_seeds_match_code_constants():
    sql = MIGRATION.read_text()
    seeded = set(_seeded_values(sql, "institution_aliases"))
    expected = {(kw, canon)
                for canon, kws in SAUDI_INSTITUTION_KEYWORDS.items()
                for kw in kws}
    assert seeded == expected


def test_country_seeds_match_code_constants():
    sql = MIGRATION.read_text()
    seeded = set(_seeded_values(sql, "country_aliases"))
    expected = {(alias, iso, "GCC" if iso in GCC else "MENA")
                for alias, iso in _COUNTRY_ALIASES.items()}
    assert seeded == expected


# --- 2. Default behavior ----------------------------------------------------

def test_default_rules_reproduce_pre_0008_behavior():
    assert compute_is_pathogen("Klebsiella pneumoniae") is True
    assert compute_is_pathogen("Camelus dromedarius") is False
    assert normalize_institution(
        "King Abdullah University of Science and Technology", None) == "KAUST"
    assert normalize_institution("Some Unknown Lab", None) == "Some Unknown Lab"
    assert normalize_country("Saudi Arabia") == ("SA", "GCC")
    assert normalize_country("Bahrain") == ("BH", "GCC")
    assert normalize_country("Egypt") == (None, None)


# --- 3. Override from D1 rows -------------------------------------------------

def test_set_rules_overrides_normalization():
    custom = CurationRules(
        pathogens=("tropmy-virus",),
        institutions=[("Custom Lab", ("weird center",))],
        countries={"atlantis": ("AT", "EU")},
    )
    set_rules(custom)
    assert compute_is_pathogen("Tropmy-virus outbreak") is True
    assert compute_is_pathogen("Klebsiella pneumoniae") is False  # default list gone
    assert normalize_institution("A Weird Center", None) == "Custom Lab"
    assert normalize_country("Atlantis") == ("AT", "EU")
    assert normalize_country("Saudi Arabia") == (None, None)
    assert current_rules() is custom


def test_load_rules_uses_d1_rows():
    def query_fn(sql):
        if "pathogen_taxa" in sql:
            return [{"pattern": "mba-pneumoniae"}]
        if "institution_aliases" in sql:
            return [{"canonical": "KAUST", "alias": "kaust"},
                    {"canonical": "KAUST", "alias": "kusted"}]
        if "country_aliases" in sql:
            return [{"alias": "saudi", "iso2": "SA", "region": "GCC"}]
        raise AssertionError(f"unexpected query: {sql}")

    rules = load_rules(query_fn)
    assert rules.pathogens == ("mba-pneumoniae",)
    assert rules.institutions == [("KAUST", ("kaust", "kusted"))]
    assert rules.countries == {"saudi": ("SA", "GCC")}


def test_load_rules_falls_back_per_dataset_on_error_or_empty():
    def broken_query_fn(sql):
        if "pathogen_taxa" in sql:
            return [{"pattern": "mba-pneumoniae"}]
        raise RuntimeError("table missing")

    rules = load_rules(broken_query_fn)
    assert rules.pathogens == ("mba-pneumoniae",)          # loaded from D1
    assert rules.institutions == default_rules().institutions  # fallback
    assert rules.countries == default_rules().countries        # fallback

    def empty_query_fn(sql):
        return []

    empty = load_rules(empty_query_fn)
    assert empty.pathogens == tuple(PATHOGEN_KEYWORDS)
    assert empty.countries == default_rules().countries


def test_load_rules_groups_institution_aliases_by_canonical_order():
    def query_fn(sql):
        if "pathogen_taxa" in sql:
            return []
        if "institution_aliases" in sql:
            # canonical order = first-seen; alias order = rowid within group
            return [{"canonical": "B Lab", "alias": "b1"},
                    {"canonical": "A Lab", "alias": "a1"},
                    {"canonical": "B Lab", "alias": "b2"}]
        if "country_aliases" in sql:
            return []
        return []

    rules = load_rules(query_fn)
    assert rules.institutions == [("B Lab", ("b1", "b2")), ("A Lab", ("a1",))]