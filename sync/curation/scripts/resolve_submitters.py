"""Resolve SUB-id submitters to institute names via NCBI BioProject esummary.

Chain: submitter (SUB-id) -> its study accession (PRJNA/PRJDB BioProject)
-> NCBI esearch(db=bioproject) -> uid -> esummary -> Submitter_Organization.

Batched: accessions are OR-chunked (30 per esearch), then esummary'd in one
call, so ~1,100 accessions cost ~70 requests instead of ~2,200. Results are
cached incrementally to resolved-cache.json (re-runs skip cached accessions).
PRJEB (EBI) accessions are NOT NCBI-indexed and are left unresolved.
"""
import json
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

EUTILS = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils"
HERE = Path(__file__).resolve().parent
EXTRACT = HERE / "submitters-extract.json"
CACHE = HERE / "resolved-cache.json"
CHUNK = 30
SLEEP = 0.34  # ~3 req/s, NCBI no-key limit
NCBI_INDEXED = ("PRJNA", "PRJDB", "PRJCA", "PRJMA")  # PRJEB is EBI, skip


def get(url, params=None, timeout=40):
    if params:
        url = url + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"User-Agent": "ksadb-curation/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", "replace")


def esummary_orgs(uids):
    """uid list -> {Project_Acc: Submitter_Organization}."""
    xml = get(f"{EUTILS}/esummary.fcgi",
              {"db": "bioproject", "id": ",".join(uids), "retmode": "xml"})
    root = ET.fromstring(xml)
    out = {}
    for ds in root.iter("DocumentSummary"):
        acc = (ds.findtext("Project_Acc") or "").strip()
        org_el = ds.find("Submitter_Organization")
        org = ""
        if org_el is not None:
            org = (org_el.text or "").strip()
            if not org:
                for s in org_el.iter("string"):
                    if s.text and s.text.strip():
                        org = s.text.strip()
                        break
        if acc:
            out[acc] = org
    return out


def main():
    subs = json.loads(EXTRACT.read_text())
    cache = json.loads(CACHE.read_text()) if CACHE.exists() else {}

    # collect NCBI-indexed study accessions from SUB-id submitters
    acc_to_submitter = {}
    for s in subs:
        if not s["is_sub_id"]:
            continue
        for acc in s["study_accessions"]:
            if acc.startswith(NCBI_INDEXED):
                acc_to_submitter.setdefault(acc, s["submitter_id"])
    accs = sorted(acc_to_submitter)
    todo = [a for a in accs if a not in cache]
    print(f"{len(accs)} NCBI-indexed accessions; {len(todo)} to resolve "
          f"({len(cache)} cached)")

    for i in range(0, len(todo), CHUNK):
        chunk = todo[i:i + CHUNK]
        term = " OR ".join(chunk)
        try:
            es = json.loads(get(f"{EUTILS}/esearch.fcgi",
                                {"db": "bioproject", "term": term,
                                 "retmode": "json", "retmax": len(chunk) + 5}))
            uids = es["esearchresult"].get("idlist", [])
            if uids:
                orgs = esummary_orgs(uids)
                for acc, org in orgs.items():
                    cache[acc] = org
        except Exception as e:
            print(f"  chunk {i} ERR: {e} — retrying per-accession")
            for acc in chunk:
                try:
                    es = json.loads(get(f"{EUTILS}/esearch.fcgi",
                                        {"db": "bioproject", "term": acc,
                                         "retmode": "json", "retmax": 1}))
                    uids = es["esearchresult"].get("idlist", [])
                    if uids:
                        cache[acc] = esummary_orgs(uids[:1]).get(acc, "")
                except Exception as e2:
                    print(f"    {acc} ERR: {e2}")
                time.sleep(SLEEP)
        CACHE.write_text(json.dumps(cache, indent=0))
        done = min(i + CHUNK, len(todo))
        if (i // CHUNK) % 5 == 0 or done == len(todo):
            print(f"  progress: {done}/{len(todo)}")
        time.sleep(SLEEP)

    # map submitters -> resolved org (first resolvable accession)
    resolved = {}
    for acc, org in cache.items():
        sid = acc_to_submitter.get(acc)
        if sid is not None and org and sid not in resolved:
            resolved[sid] = {"org": org, "via": acc}
    out = {"cache": cache, "submitter_resolution": resolved}
    (HERE / "resolved-institutions.json").write_text(json.dumps(out, indent=1))
    got = sum(1 for v in resolved.values() if v["org"])
    print(f"\nresolved {got}/{len(acc_to_submitter)} SUB-id submitters "
          f"-> cache {HERE / 'resolved-institutions.json'}")
    # sample
    for sid, v in list(resolved.items())[:8]:
        print(f"  submitter {sid}: {v['org']!r} (via {v['via']})")


if __name__ == "__main__":
    main()