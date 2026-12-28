"""Harmonize submitter/institute names into a canonical institution list.

Pipeline:
  1. deterministic — normalize (casefold, strip ;ALIAS/(ALIAS), collapse
     whitespace, strip leading P.O.-box numbers + trailing country) then
     match the curated SAUDI_INSTITUTION_KEYWORDS dict (+ extra KAUST
     sub-center rules) -> canonical.
  2. LLM — for the residual, batch-validate via the local vLLM endpoint
     (model auto-discovered, FHRS convention): roll labs/centers into parent
     institutions, keep distinct institutions distinct, flag companies /
     consortia / people as is_institution=false.
  3. emit harmonized-institutions.json: raw -> {canonical, status,
     confidence, is_institution, method, evidence}.

No-data SUB-ids (zero studies/runs — never surface in Saudi views) are
recorded as status=no_data and skipped from the active set.
"""
import json
import re
import sys
import time
import urllib.request
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "ksadb"))  # for sync.institutions dict

VLLM = "http://localhost:11434/v1"
BATCH = 20
MAX_TOKENS = 2500

# Extra curated roll-ups beyond sync/institutions.py (KAUST sub-centers the
# keyword dict misses). Kept tiny + explicit; the LLM covers the long tail.
EXTRA_RULES = {
    "KAUST": ["red sea research center", "rsrc",
             "biological and environmental science and engineering", "bese",
             "bioscience research center"],
}


def discover_model():
    with urllib.request.urlopen(f"{VLLM}/models", timeout=15) as r:
        d = json.loads(r.read())
    models = [m["id"] for m in d.get("data", [])]
    return models[0] if models else None


def llm_chat(system, user, model):
    body = json.dumps({
        "model": model,
        "messages": [{"role": "system", "content": system},
                     {"role": "user", "content": user}],
        "max_tokens": MAX_TOKENS, "temperature": 0.1,
        "chat_template_kwargs": {"enable_thinking": False},
    }).encode()
    req = urllib.request.Request(
        f"{VLLM}/chat/completions", data=body,
        headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=300) as r:
        d = json.loads(r.read())
    content = d["choices"][0]["message"]["content"] or ""
    content = content.strip()
    if content.startswith("```"):
        content = re.sub(r"^```(?:json)?\s*", "", content)
        content = re.sub(r"\s*```$", "", content)
    return json.loads(content)


def normalize(raw):
    t = raw.lower().strip()
    t = re.sub(r"\s*;\s*[a-z0-9 .&/-]+$", "", t)      # ;ALIAS suffix
    t = re.sub(r"\s*\([a-z0-9 .&/-]+\)\s*$", "", t)   # (ALIAS) suffix
    t = re.sub(r"^\d+\s+", "", t)                       # leading P.O. box no.
    t = re.sub(r"[,\s]+(saudi arabia|ksa|uae|united arab emirates|qatar|kuwait|oman|bahrain)$", "", t)
    t = re.sub(r"\s+", " ", t).strip(" ,")
    return t


def dict_match(raw, rules):
    text = normalize(raw)
    for canonical, keywords in rules:
        for k in keywords:
            k = k.strip()
            if not k:
                continue
            if " " in k or len(k) > 6:
                # distinctive phrase / long token: plain substring
                if k in text:
                    return canonical
            else:
                # short acronym: require word boundaries so e.g. 'nbu' does
                # not match inside 'edinburgh' (the old substring bug)
                if re.search(r"(?<![a-z])" + re.escape(k) + r"(?![a-z])", text):
                    return canonical
    return None


def main():
    from sync.institutions import SAUDI_INSTITUTION_KEYWORDS
    rules = list(SAUDI_INSTITUTION_KEYWORDS.items()) + \
            [(k, v) for k, v in EXTRA_RULES.items()]

    subs = json.loads((HERE / "submitters-extract.json").read_text())
    resolved = json.loads((HERE / "resolved-institutions.json").read_text())
    cache = resolved["cache"]
    sub_res = resolved["submitter_resolution"]

    # Build the active raw-string set: name submitters + resolved org strings.
    # Map every submitter to a raw string + saudi_runs.
    raw_rows = []           # (raw_string, submitter_id, saudi_runs, source)
    seen_org = {}
    for s in subs:
        sid, cname = s["submitter_id"], s["center_name"]
        runs = s["saudi_runs"]
        if s["is_sub_id"]:
            rr = sub_res.get(str(sid))
            if rr and rr.get("org"):
                raw_rows.append((rr["org"], sid, runs, "resolved"))
            else:
                raw_rows.append((cname, sid, runs, "no_data"))
        else:
            raw_rows.append((cname, sid, runs, "name"))

    # Distinct raw strings to harmonize (active = has saudi runs OR is a name)
    active = {}
    for raw, sid, runs, source in raw_rows:
        if source == "no_data":
            continue
        active.setdefault(raw, {"runs": 0, "submitters": [], "source": source})
        active[raw]["runs"] += runs
        active[raw]["submitters"].append(sid)

    print(f"active raw strings to harmonize: {len(active)}")

    # Pass 1: deterministic dict match
    out = {}
    residual = []
    for raw in active:
        canon = dict_match(raw, rules)
        if canon:
            out[raw] = {"canonical": canon, "status": "dictionary",
                        "method": "keyword-rule", "is_institution": True,
                        "confidence": 1.0}
        else:
            residual.append(raw)
    print(f"  dict-matched: {len(out)} | residual for LLM: {len(residual)}")

    # Pass 2: LLM validation on the residual (batched)
    model = discover_model()
    print(f"  LLM model: {model}")
    SYSTEM = (
        "You harmonize submitter/institution names from a genomics sequence "
        "corpus (Saudi-Gulf focused, international). For each input string, "
        "decide the canonical institution. Rules: roll labs/centers/units into "
        "their parent institution when clearly part of one; keep distinct "
        "institutions distinct (never merge King Abdullah University KAUST with "
        "King Abdullah International Medical Research Center KAIMRC); prefer the "
        "full formal institution name; if the string is a company, project, "
        "consortium, or person rather than an institution, set "
        "is_institution=false. Return ONLY a JSON array, one object per input, "
        "in order: [{\"raw\":...,\"canonical\":...,\"is_institution\":bool,"
        "\"confidence\":0-1,\"note\":...}]")
    from concurrent.futures import ThreadPoolExecutor, as_completed
    PARTIAL = HERE / "harmonized-partial.json"
    partial = json.loads(PARTIAL.read_text()) if PARTIAL.exists() else {}
    todo = [b for b in residual if b not in partial]
    print(f"  LLM: residual {len(residual)} ({len(residual) - len(todo)} already done)")

    def process(batch):
        user = "Harmonize these:\n" + "\n".join(f"{j+1}. {b}" for j, b in enumerate(batch))
        for attempt in range(3):
            try:
                arr = llm_chat(SYSTEM, user, model)
                by_raw = {it.get("raw", ""): it for it in arr}
                res = {}
                for b in batch:
                    it = by_raw.get(b)
                    if it:
                        res[b] = {"canonical": it.get("canonical") or b,
                                  "status": "llm", "method": "vllm",
                                  "is_institution": it.get("is_institution", True),
                                  "confidence": it.get("confidence", 0.5),
                                  "note": it.get("note", "")}
                    else:
                        res[b] = {"canonical": b, "status": "unresolved",
                                  "method": "llm-miss", "is_institution": None,
                                  "confidence": 0.0}
                return res
            except Exception as e:
                print(f"    attempt {attempt}: {e}")
                time.sleep(2 * (attempt + 1))
        return {b: {"canonical": b, "status": "unresolved", "method": "llm-error",
                    "is_institution": None, "confidence": 0.0} for b in batch}

    batches = [todo[i:i + BATCH] for i in range(0, len(todo), BATCH)]
    done = 0
    with ThreadPoolExecutor(max_workers=4) as ex:
        futs = [ex.submit(process, b) for b in batches]
        for fut in as_completed(futs):
            res = fut.result()
            partial.update(res)
            out.update(res)
            done += len(res)
            if done % (BATCH * 2) < BATCH or done == len(todo):
                PARTIAL.write_text(json.dumps(partial, indent=1))
                print(f"  LLM progress: {done}/{len(todo)}")
    PARTIAL.write_text(json.dumps(partial, indent=1))
    out.update(partial)  # merge cached/resumed LLM results into out

    # Pass 3: consolidate canonical names — reconcile dict short-forms with
    # LLM formal names (e.g. all KAUST variants -> one preferred formal name).
    canons = sorted({v["canonical"] for v in out.values()
                      if v["status"] in ("dictionary", "llm") and v.get("canonical")})
    print(f"  consolidating {len(canons)} distinct canonical names ...")
    CONS_SYS = (
        "You group institution names that refer to the same real-world "
        "institution. For each input name return the single best formal "
        "canonical name for its institution: expand abbreviations/variants to "
        "the full formal name (e.g. 'KAUST' -> 'King Abdullah University of "
        "Science and Technology'); keep a name as-is if already the standard "
        "form; never merge distinct institutions (KAUST != King Abdullah "
        "International Medical Research Center KAIMRC). Return ONLY a JSON "
        "array: [{\"name\": <input name exactly>, \"canonical\": <preferred>}]")

    def cprocess(batch):
        user = "Group these institution names:\n" + "\n".join(f"- {b}" for b in batch)
        for attempt in range(3):
            try:
                arr = llm_chat(CONS_SYS, user, model)
                return {it.get("name", ""): it.get("canonical", "")
                        for it in arr if isinstance(it, dict)}
            except Exception as e:
                print(f"    consolidate attempt {attempt}: {e}")
                time.sleep(2 * (attempt + 1))
        return {}

    cmapping = {}
    cbatches = [canons[i:i + BATCH] for i in range(0, len(canons), BATCH)]
    with ThreadPoolExecutor(max_workers=4) as ex:
        for fut in as_completed([ex.submit(cprocess, b) for b in cbatches]):
            cmapping.update(fut.result())
    n_remap = 0
    for raw, v in out.items():
        c = v.get("canonical")
        if c and c in cmapping and cmapping[c] and cmapping[c] != c:
            v["canonical"] = cmapping[c]
            v["consolidated_from"] = c
            n_remap += 1
    print(f"  consolidation: {len(cmapping)} mappings, {n_remap} entries remapped")

    # Curated corrections — keyed on the RAW string (robust to whatever wrong
    # name consolidation hallucinates) or on the canonical. The correction,
    # not the model's guess, is the curated fact. KAIMRC is pinned by raw
    # because the consolidation model repeatedly confuses it with the
    # similarly-named King Abdulaziz Medical City (Riyadh) — a different
    # institution. Plus: honest "Unknown (...)" refusals become
    # status=unresolved rather than polluting the canonical-name space.
    def raw_correction(raw):
        rl = raw.lower()
        if "kaimrc" in rl or "king abdullah international medical" in rl:
            return "King Abdullah International Medical Research Center"
        # The KAIMRC genomics group surfaces as a PI-name list in NCBI
        # Submitter_Organization; the committed map pinned it to KAIMRC.
        if "asayil alghamdi" in rl or "sherif edris" in rl:
            return "King Abdullah International Medical Research Center"
        return None

    CORRECTIONS = {
        "American University of Kuwait": "Abdullah Al Salem University",
        # RSRC sub-center compound -> parent KAUST canonical (the keyword
        # dict already treats Red Sea Research Center as a KAUST sub-centre).
        "Red Sea Research Center, King Abdullah University of Science and Technology":
            "King Abdullah University of Science and Technology",
        # raw-key echo with alias suffix -> clean canonical (committed-map value)
        "Center of Excellence- Sustainability and Food Security;COE-SFS":
            "Center of Excellence for Sustainability and Food Security",
    }
    n_corr = n_unk = 0
    for raw, v in out.items():
        rc = raw_correction(raw)
        c = v.get("canonical")
        if rc:
            v.setdefault("consolidated_from", c)
            v["canonical"] = rc
            n_corr += 1
        elif c in CORRECTIONS:
            v.setdefault("consolidated_from", c)
            v["canonical"] = CORRECTIONS[c]
            n_corr += 1
        elif c and c.lower().startswith("unknown"):
            v["status"] = "unresolved"
            v["note"] = c
            v["canonical"] = None
            n_unk += 1
    print(f"  corrections: {n_corr} remapped, {n_unk} unknown->unresolved")

    # no-data submitters record
    for raw, sid, runs, source in raw_rows:
        if source == "no_data" and raw not in out:
            out.setdefault(raw, {"canonical": None, "status": "no_data",
                                 "method": "no-studies", "is_institution": None,
                                 "confidence": 0.0})

    # Annotate each entry with run coverage + submitter ids
    for raw, entry in out.items():
        a = active.get(raw)
        entry["saudi_runs"] = a["runs"] if a else 0
        entry["submitters"] = a["submitters"] if a else []

    (HERE / "harmonized-institutions.json").write_text(json.dumps(out, indent=1))
    # summary
    from collections import Counter
    st = Counter(v["status"] for v in out.values())
    non_inst = [r for r, v in out.items()
                if v.get("is_institution") is False]
    print(f"\nstatus: {dict(st)}")
    print(f"non-institution (company/consortium/person): {len(non_inst)}")
    print(f"wrote {HERE / 'harmonized-institutions.json'}")


if __name__ == "__main__":
    main()