"""Curation rules loaded from D1 with fallback to code constants (PRD FR-7.2).

The tables from migration 0008 (`pathogen_taxa`, `institution_aliases`,
`country_aliases`) are the editable source of truth: the owner can adjust
the pathogen list, add institution aliases, or extend country coverage
without a code deploy. The Python constants (`sync/normalize.py`,
`sync/institutions.py`, `sync/star.py`) seed those tables and act as the
fallback whenever the tables are absent or empty — local stacks running
pre-0008 fixtures keep working unchanged.

`tests/test_curation.py` asserts seed/code parity on every run so the two
sources cannot drift silently.

Usage:
    from sync.curation import load_rules, set_rules
    set_rules(load_rules(query_fn))   # query_fn(sql) -> list[dict]
    # ... then normalize_institution / compute_is_pathogen / normalize_country
    # pick the active rules up automatically via current_rules().
"""
from __future__ import annotations

GCC_REGION = "GCC"


class CurationRules:
    """Immutable-ish bundle of the three curation datasets."""

    def __init__(
        self,
        pathogens: tuple[str, ...],
        institutions: list[tuple[str, tuple[str, ...]]],
        countries: dict[str, tuple[str, str | None]],
    ):
        self.pathogens = pathogens
        # ordered list of (canonical, keywords); first canonical match wins
        self.institutions = institutions
        # alias -> (iso2, region)
        self.countries = countries


def default_rules() -> CurationRules:
    """Rebuild the rules from the code constants (pre-0008 behavior)."""
    # Lazy imports: normalize/institutions/star import this module, so a
    # module-level import here would be circular.
    from sync.institutions import SAUDI_INSTITUTION_KEYWORDS
    from sync.normalize import PATHOGEN_KEYWORDS
    from sync.star import _COUNTRY_ALIASES, GCC

    institutions = [
        (canon, tuple(keywords))
        for canon, keywords in SAUDI_INSTITUTION_KEYWORDS.items()
    ]
    countries = {
        alias: (iso, GCC_REGION if iso in GCC else "MENA")
        for alias, iso in _COUNTRY_ALIASES.items()
    }
    return CurationRules(tuple(PATHOGEN_KEYWORDS), institutions, countries)


def load_rules(query_fn) -> CurationRules:
    """Load rules from D1 via `query_fn(sql) -> list[dict]` rows.

    Any table that is missing, empty, or errors falls back to the code
    constant for that dataset — a half-populated curation setup is still
    usable, and a totally absent one behaves exactly like pre-0008.
    """
    rules = default_rules()

    try:
        rows = query_fn("SELECT pattern FROM pathogen_taxa ORDER BY rowid")
        pathogens = tuple(r["pattern"] for r in rows if r.get("pattern"))
        if pathogens:
            rules.pathogens = pathogens
    except Exception:
        pass

    try:
        rows = query_fn(
            "SELECT canonical, alias FROM institution_aliases ORDER BY rowid"
        )
        if rows:
            # Group by canonical preserving first-seen order (first match wins);
            # aliases within a canonical follow rowid order.
            ordered: dict[str, list[str]] = {}
            for r in rows:
                canonical = r.get("canonical")
                alias = r.get("alias")
                if not canonical or not alias:
                    continue
                ordered.setdefault(canonical, []).append(alias)
            if ordered:
                rules.institutions = [
                    (canon, tuple(aliases)) for canon, aliases in ordered.items()
                ]
    except Exception:
        pass

    try:
        rows = query_fn(
            "SELECT alias, iso2, region FROM country_aliases ORDER BY rowid"
        )
        if rows:
            countries = {
                r["alias"]: (r["iso2"], r.get("region"))
                for r in rows
                if r.get("alias") and r.get("iso2")
            }
            if countries:
                rules.countries = countries
    except Exception:
        pass

    return rules


_ACTIVE: CurationRules | None = None


def set_rules(rules: CurationRules) -> None:
    """Activate rules for the process (called once at sync start)."""
    global _ACTIVE
    _ACTIVE = rules


def current_rules() -> CurationRules:
    """Active rules, or code defaults when nothing was set."""
    return _ACTIVE if _ACTIVE is not None else default_rules()