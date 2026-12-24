"""Validation tests for the O1 ontology mapping (docs/ONTOLOGY-ENRICHMENT-PLAN.md).

These tests run fully offline against the committed generated artefacts —
no taxdump, no network. They guard the invariants O2 (D1 seed) and the
frozen-plane discipline rely on:

- every ENVO term used resolves in the vendored subset (with a label)
- every resolved taxon has a name, a recognised rank, and a non-empty
  lineage of well-formed entries
- ambiguous/control statuses always carry a note (no silent ambiguity)
- curated rule application matches the intended semantics (body-site
  priority beats generic host; specific habitat beats generic marine)
- corpus coverage (environment OR resolved taxon) stays >= 90%
"""

import json
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
ONTO = REPO / "sync" / "ontology"
sys.path.insert(0, str(ONTO))

import build_map  # noqa: E402  (pure module: no I/O at import time)

VALID_RANKS = {
    "no rank", "clade", "superkingdom", "kingdom", "subkingdom",
    "superphylum", "phylum", "subphylum", "infraphylum", "superclass",
    "class", "subclass", "superorder", "order", "suborder", "infraorder",
    "parvorder", "superfamily", "family", "subfamily", "tribe", "subtribe",
    "genus", "subgenus", "species subgroup", "species group", "species",
    "subspecies", "variety", "form", "breed", "lineage", "isolate",
    "strain", "clone", "pool", "contig", "biotype",
}


def _load(name):
    return json.loads((ONTO / name).read_text())


TAXA = _load("taxa.json")
ENV = _load("organism-environment.json")
SUBSET = _load("envo-subset.json")
RULES_DOC = _load("habitat-rules.json")
VOCAB = _load("vocabulary-snapshot.json")


def test_envo_terms_resolve_in_subset():
    subset_ids = {e["id"] for e in SUBSET}
    subset_labels = {e["id"]: e["label"] for e in SUBSET}
    used = {v["envo"] for v in ENV.values()
            if v.get("status") == "environment" and v.get("envo")}
    assert used, "no environment terms mapped — rules broken?"
    missing = used - subset_ids
    assert not missing, f"ENVO terms missing from subset: {missing}"
    for term_id in used:
        label = subset_labels[term_id]
        assert label, f"{term_id} has no label in subset"


def test_taxa_shape():
    resolved = [t for t in TAXA.values() if t.get("resolved")]
    assert resolved, "no taxa resolved — taxdump build broken?"
    for tid, t in TAXA.items():
        if not t.get("resolved"):
            assert t.get("reason"), f"{tid}: unresolved without reason"
            continue
        assert t.get("name"), f"{tid}: resolved without scientific name"
        assert t.get("rank") in VALID_RANKS, \
            f"{tid}: rank {t.get('rank')!r} not in valid set"
        lin = t.get("lineage")
        assert lin, f"{tid}: resolved without lineage"
        for entry in lin:
            assert entry["taxid"] and entry["name"] and entry["rank"], \
                f"{tid}: malformed lineage entry {entry}"
        assert lin[-1]["taxid"] == int(tid), \
            f"{tid}: lineage does not end at the taxon itself"


def test_ambiguous_and_control_have_notes():
    for name, v in ENV.items():
        if v.get("status") in ("ambiguous", "control"):
            assert v.get("note"), f"{name!r}: {v['status']} without a note"


def test_rule_application_semantics():
    rules, explicit = RULES_DOC["rules"], RULES_DOC["explicit"]
    me = build_map.match_environment

    # body-site priority (30) beats generic host (10)
    assert me("insect gut metagenome", rules, explicit)["label"] == \
        "intestine environment"
    # specific habitat (20) beats generic marine (5)
    assert me("marine sediment metagenome", rules, explicit)["label"] == \
        "sediment"
    # plain matches
    assert me("coral metagenome", rules, explicit)["envo"] == "ENVO_00000150"
    assert me("wastewater metagenome", rules, explicit)["envo"] == \
        "ENVO_00002001"
    # binomials carry no habitat → organism_only (taxon side covers them)
    assert me("Homo sapiens", rules, explicit)["status"] == "organism_only"
    # explicit overrides
    assert me("metagenome", rules, explicit)["status"] == "ambiguous"
    assert me("blank sample", rules, explicit)["status"] == "control"
    assert me("human lung metagenome", rules, explicit)["status"] == \
        "ambiguous"


def test_rules_reference_valid_envo():
    subset_ids = {e["id"] for e in SUBSET}
    for rule in RULES_DOC["rules"]:
        assert rule["match"], "rule without match"
        assert rule["envo"] in subset_ids, \
            f"rule envo {rule['envo']} missing from subset"
        assert isinstance(rule.get("priority", 10), int)


def test_corpus_coverage_at_least_90():
    total = sum(r["runs"] for r in VOCAB)
    assert total > 0
    union = sum(
        r["runs"] for r in VOCAB
        if ENV.get(r["name"], {}).get("status") == "environment"
        or (r.get("tax_id") and str(r["tax_id"]) in TAXA
            and TAXA[str(r["tax_id"])].get("resolved"))
    )
    assert union / total >= 0.90, \
        f"coverage {union / total:.1%} below 90% target"


def test_build_meta_pinned():
    meta = _load("build-meta.json")
    assert meta["envo_release"], "missing pinned ENVO release"
    assert "envo" in meta["envo_source"]
    assert meta["taxdump"]["source"].endswith("taxdump.tar.gz")
    assert meta["built_at"]
    assert meta["coverage"]["union_pct"] >= 90


def test_vocabulary_snapshot_shape():
    assert len(VOCAB) > 100
    for row in VOCAB:
        assert row["name"] and row["runs"] > 0
        assert row.get("tax_id") is not None, \
            f"{row['name']!r}: missing tax_id (ENA populates it for all SA samples)"