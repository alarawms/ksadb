"""Apply a curator decision patch (ksadb-curation-decisions/v1) to the map.

The curation console stages decisions in the browser and exports them as a
patch file; this is the maintainer-side apply step. The map is never edited
from the UI. Semantics per decision kind:

  approved / edited / mapped  -> state curated, canonical as decided
  rejected                     -> state unmapped, canonical null
                                 (the raw name stands alone; the reviewed-and-
                                 rejected proposal stays in the ledger)

is_institution / is_saudi come from the decision (curator-flagged). The
patch itself is kept as a committed ledger under sync/curation/decisions/
so every applied change has provenance: who, when, on which base snapshot.

Usage:
  python3 apply_decisions.py --patch /path/to/patch.json [--map path] [--ledger]
"""
import argparse
import json
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent          # sync/curation/scripts
CUR = HERE.parent                                # sync/curation
DECISIONS_DIR = CUR / "decisions"

SCHEMA = "ksadb-curation-decisions/v1"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--patch", required=True, help="exported decision patch JSON")
    ap.add_argument("--map", default=str(CUR / "center-name-map.json"))
    ap.add_argument("--ledger", action="store_true",
                    help="copy the patch into sync/curation/decisions/ (commit it)")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    patch = json.loads(Path(args.patch).read_text())
    if patch.get("schema") != SCHEMA:
        sys.exit(f"not a {SCHEMA} patch: {patch.get('schema')!r}")
    decisions = patch.get("decisions", [])

    map_path = Path(args.map)
    map_doc = json.loads(map_path.read_text())
    center_names = map_doc["center_names"]
    map_generated = map_doc.get("_meta", {}).get("generated_at")
    base_generated = patch.get("base", {}).get("generated_at")

    if base_generated and map_generated and base_generated != map_generated:
        print(f"WARNING base drift: patch built on {base_generated}, "
              f"map is {map_generated} — applying by key anyway")

    kinds = Counter()
    skipped = []
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    for d in decisions:
        key = d.get("center_name")
        kind = d.get("decision")
        entry = center_names.get(key)
        if entry is None:
            skipped.append(key)
            continue
        if kind == "rejected":
            entry["canonical"] = None
            entry["state"] = "unmapped"
        elif kind in ("approved", "edited", "mapped"):
            canonical = d.get("canonical")
            if not canonical:
                skipped.append(f"{key} (no canonical in {kind})")
                continue
            entry["canonical"] = canonical
            entry["state"] = "curated"
            entry["confidence"] = 1.0
        else:
            skipped.append(f"{key} (unknown kind {kind!r})")
            continue
        entry["is_institution"] = bool(d.get("is_institution", True))
        entry["is_saudi"] = bool(d.get("is_saudi", False))
        kinds[kind] += 1

    st = Counter(v["state"] for v in center_names.values())
    print(f"applied {sum(kinds.values())}/{len(decisions)} decisions: "
          f"{dict(kinds)}")
    if skipped:
        print(f"skipped {len(skipped)}: {skipped[:8]}")
    print(f"map states now: {dict(st)}")

    if args.dry_run:
        print("dry run — nothing written")
        return

    meta = map_doc.setdefault("_meta", {})
    meta["generated_at"] = now
    counts = meta.setdefault("counts", {})
    counts["center_names"] = len(center_names)
    counts["by_state"] = {k: st.get(k, 0) for k in ("predicted", "curated", "unmapped")}
    meta["last_patch"] = {
        "file": Path(args.patch).name,
        "curator": patch.get("curator"),
        "exported_at": patch.get("exported_at"),
        "applied_at": now,
        "base_generated_at": base_generated,
        "decisions_applied": sum(kinds.values()),
        "by_kind": dict(kinds),
    }
    map_path.write_text(json.dumps(map_doc, indent=1))
    print(f"wrote {map_path}")

    if args.ledger:
        DECISIONS_DIR.mkdir(exist_ok=True)
        curator = (patch.get("curator") or "anonymous").lower()
        slug = "".join(c if c.isalnum() else "-" for c in curator).strip("-")
        stamp = (patch.get("exported_at") or now)[:10]
        led = DECISIONS_DIR / f"{stamp}-{slug}.json"
        led.write_text(json.dumps(patch, indent=1))
        print(f"ledger: {led}")


if __name__ == "__main__":
    main()