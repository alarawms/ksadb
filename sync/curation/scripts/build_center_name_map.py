"""Derive the sync-applied center-name map from the curation artifacts.

Reads from scripts/: submitters-extract.json, resolved-institutions.json,
harmonized-institutions.json — plus the curated Saudi canonical set in
sync/curation/saudi-canonicals.json. Writes:

  sync/curation/center-name-map.json          (applied at sync time)
  sync/curation/institution-harmonization.json (richer committed artifact)

Derivation rules — verified against the 2026-12-24 committed artifacts,
where state and is_institution reproduce 150/150 name-key entries exactly:

  name submitter  -> harmonization[center_name]
  SUB submitter   -> resolved org (via NCBI BioProject) -> harmonization[org]
  dictionary hit  -> state curated; LLM hit -> state predicted
  unresolved      -> state unmapped, canonical null (never guessed)
  is_saudi        -> canonical (or its consolidated_from ancestor) in the
                     curated saudi-canonicals set

is_saudi is a curated property of the canonical name, not a run-count
threshold (checked: zero correlation with saudi_runs; consistent per
canonical). New canonicals default to False until a curator flags them
(the /curate console's is_saudi toggle is where that happens).

--baseline freezes previously curated entries: when a prior map says
state=curated for a key and the new harmonization run only predicted it
(LLM sampling variance), the committed curated fact wins. A fresh
dictionary hit always takes over — deterministic beats frozen.
"""
import argparse
import json
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent          # sync/curation/scripts
CUR = HERE.parent                                # sync/curation
REPO = CUR.parent.parent                          # repo root


def load(p):
    return json.loads(Path(p).read_text())


def saudi_flag(canonical, entry, saudi_set):
    """Curated property: canonical itself or its consolidation ancestor."""
    if not canonical:
        return False
    if canonical in saudi_set:
        return True
    cf = (entry or {}).get("consolidated_from")
    return bool(cf and cf in saudi_set)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--baseline",
                    help="previous center-name-map.json; its curated entries "
                         "are frozen when the new run only predicted them")
    args = ap.parse_args()

    sys.path.insert(0, str(REPO))
    from sync.institutions import SAUDI_INSTITUTION_KEYWORDS

    extract = load(HERE / "submitters-extract.json")
    resolved = load(HERE / "resolved-institutions.json")["submitter_resolution"]
    harmonized = load(HERE / "harmonized-institutions.json")
    saudi_set = set(load(CUR / "saudi-canonicals.json")["canonicals"])
    saudi_set |= set(SAUDI_INSTITUTION_KEYWORDS.keys())
    baseline_doc = load(args.baseline) if args.baseline else None
    baseline = baseline_doc.get("center_names", {}) if baseline_doc else {}

    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    center_names = {}
    institutions = {}
    n_frozen = 0

    for row in extract:
        raw = row["center_name"]
        if row["is_sub_id"]:
            rr = resolved.get(str(row["submitter_id"]))
            org = rr.get("org") if rr else None
            e = harmonized.get(org) if org else None
        else:
            e = harmonized.get(raw)

        old = baseline.get(raw)
        old_curated = bool(old and old.get("state") == "curated"
                           and old.get("canonical"))
        fresh = bool(e and e.get("canonical")
                     and e.get("status") in ("dictionary", "llm"))
        frozen_saudi = None

        if fresh and e["status"] == "dictionary":
            # deterministic dictionary hit: always takes over
            canonical = e["canonical"]
            state = "curated"
            is_inst = bool(e.get("is_institution", True))
            confidence = 1.0
            rich = {
                "canonical": canonical,
                "state": state,
                "is_institution": is_inst,
                "confidence": confidence,
                "saudi_runs": row.get("saudi_runs", 0),
            }
            if e.get("consolidated_from"):
                rich["consolidated_from"] = e["consolidated_from"]
            institutions[raw] = rich
        elif fresh and old_curated:
            # committed curated fact wins over LLM sampling variance
            canonical = old["canonical"]
            state = "curated"
            is_inst = bool(old.get("is_institution", True))
            confidence = 1.0
            institutions[raw] = {
                "canonical": canonical,
                "state": state,
                "is_institution": is_inst,
                "confidence": confidence,
                "saudi_runs": row.get("saudi_runs", 0),
                "frozen_from_baseline": True,
            }
            n_frozen += 1
            frozen_saudi = bool(old.get("is_saudi", False))
        elif fresh:
            canonical = e["canonical"]
            state = "predicted"
            is_inst = bool(e.get("is_institution", True))
            confidence = float(e.get("confidence", 0.5))
            rich = {
                "canonical": canonical,
                "state": state,
                "is_institution": is_inst,
                "confidence": confidence,
                "saudi_runs": row.get("saudi_runs", 0),
            }
            if e.get("consolidated_from"):
                rich["consolidated_from"] = e["consolidated_from"]
            if e.get("note"):
                rich["note"] = e["note"]
            institutions[raw] = rich
        else:
            canonical, state, is_inst, confidence = None, "unmapped", True, None

        entry = {
            "canonical": canonical,
            "state": state,
            "is_institution": is_inst,
            "is_saudi": (frozen_saudi if frozen_saudi is not None
                        else saudi_flag(canonical, e, saudi_set)),
        }
        if confidence is not None:
            entry["confidence"] = confidence
        center_names[raw] = entry

    st = Counter(v["state"] for v in center_names.values())
    map_meta = {
        "generated_at": now,
        "purpose": (
            "raw center_name (incl. SUB-ids) -> harmonized canonical "
            "institution + curated/predicted state; applied at sync time"
        ),
        "counts": {
            "center_names": len(center_names),
            "by_state": dict(st),
            "submitters": len(extract),
            "frozen_curated": n_frozen,
        },
    }
    if baseline_doc:
        map_meta["baseline"] = baseline_doc.get("_meta", {}).get("generated_at")
    map_doc = {"_meta": map_meta, "center_names": center_names}
    (CUR / "center-name-map.json").write_text(json.dumps(map_doc, indent=1))

    harm_doc = {
        "_meta": {
            "generated_at": now,
            "source": "ENA/NCBI submitter corpus (ms01 D1 replica)",
            "method": (
                "deterministic Saudi dictionary + LLM residual (qwen3.8-27b, "
                "enable_thinking=false) + LLM consolidation + corrections"
            ),
        },
        "institutions": institutions,
    }
    (CUR / "institution-harmonization.json").write_text(
        json.dumps(harm_doc, indent=1)
    )

    print(f"center-name-map: {len(center_names)} entries {dict(st)} "
          f"(frozen curated: {n_frozen})")
    print(f"institution-harmonization: {len(institutions)} resolved entries")
    print(f"wrote {CUR / 'center-name-map.json'}")
    print(f"wrote {CUR / 'institution-harmonization.json'}")


if __name__ == "__main__":
    main()