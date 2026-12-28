"""Extract the submitter corpus from the ms01 D1 replica (d1-shim).

Writes submitters-extract.json — the input for resolve_submitters.py and
harmonize.py. Read-only: the shim is a replica, never a write target.

The shim speaks the D1 REST batch shape at any path ending in
/d1/database/ksadb-db/query. Bring up an SSH tunnel first:

    ssh -f -N -L 18789:127.0.0.1:8789 alarawms@100.123.139.125
    D1_SHIM_URL=http://127.0.0.1:18789/x/d1/database/ksadb-db/query \
        python3 sync/curation/scripts/extract_submitters.py

saudi_runs follows the platform's own definition (sync/aggregate.py
"by-submitter"): ENA runs whose sample country is SA, per submitter.
"""
import json
import os
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
URL = os.environ.get(
    "D1_SHIM_URL", "http://127.0.0.1:18789/x/d1/database/ksadb-db/query"
)


def query(sql):
    body = json.dumps({"sql": sql}).encode()
    req = urllib.request.Request(
        URL, data=body, headers={"Content-Type": "application/json"}
    )
    with urllib.request.urlopen(req, timeout=180) as r:
        d = json.loads(r.read())
    res = d["result"][0]
    if not res.get("success"):
        raise RuntimeError(res.get("errors") or d.get("errors"))
    return res.get("results", [])


def main():
    subs = query("SELECT id, center_name FROM submitters ORDER BY id")
    studies = query(
        "SELECT submitter_id, GROUP_CONCAT(accession) AS accs FROM studies "
        "WHERE submitter_id IS NOT NULL GROUP BY submitter_id"
    )
    saudi = query(
        "SELECT sub.center_name AS name, COUNT(*) AS runs "
        "FROM ena_runs r "
        "JOIN samples s ON s.biosample_accession = r.biosample_accession "
        "JOIN studies st ON st.accession = r.study_accession "
        "JOIN submitters sub ON sub.id = st.submitter_id "
        "WHERE s.country = 'SA' GROUP BY sub.center_name"
    )
    fresh = query(
        "SELECT (SELECT MAX(published_dt) FROM runs) AS max_pub, "
        "(SELECT COUNT(*) FROM runs) AS n_runs, "
        "(SELECT COUNT(*) FROM ena_runs) AS n_ena"
    )[0]

    saudi_by_name = {r["name"]: int(r["runs"] or 0) for r in saudi}
    studies_by_sid = {
        int(r["submitter_id"]): [a for a in (r["accs"] or "").split(",") if a]
        for r in studies
    }

    out = []
    for s in subs:
        sid, cname = int(s["id"]), s["center_name"]
        out.append(
            {
                "submitter_id": sid,
                "center_name": cname,
                "is_sub_id": cname.startswith("SUB"),
                "study_accessions": studies_by_sid.get(sid, []),
                "saudi_runs": saudi_by_name.get(cname, 0),
            }
        )

    (HERE / "submitters-extract.json").write_text(json.dumps(out, indent=1))
    n_sub = sum(1 for r in out if r["is_sub_id"])
    print(f"submitters: {len(out)} ({n_sub} SUB-ids, {len(out) - n_sub} names)")
    print(f"corpus: {fresh['n_runs']} NCBI runs, {fresh['n_ena']} ENA runs, "
          f"max published_dt {fresh['max_pub']}")
    print(f"wrote {HERE / 'submitters-extract.json'}")


if __name__ == "__main__":
    main()