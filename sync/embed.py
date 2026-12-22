"""Embed study/sample/run metadata via Workers AI REST; upsert into Vectorize.

Saudi-only: only entities linked to samples with country = 'SA' are embedded,
and each vector's metadata carries {type, accession} so the query endpoint can
resolve it with its own SA-restricted SQL.
"""

import hashlib
import os

import requests

from sync.d1_push import cf_base_url

# Per-pass batch cap for pending-entity selects. 5000 keeps a nightly embed
# pass polite to the CPU-bound embedder; a local full backfill raises
# KSADB_EMBED_LIMIT (e.g. 100000) to cover the whole archive in one pass.
_EMBED_LIMIT = int(os.getenv("KSADB_EMBED_LIMIT", "5000"))

EMBED_MODEL = "@cf/baai/bge-small-en-v1.5"
BATCH = 100  # texts per AI call


def content_hash(text) -> str:
    """Short stable hash of an entity's embed text (PRD FR-7.4).

    Stored per entity in `embedded_content` so the nightly job can detect
    title/abstract edits and re-embed only what actually changed.
    """
    return hashlib.sha256((text or "").encode("utf-8")).hexdigest()[:16]


def _ai_base() -> str:
    return os.getenv("AI_BASE_URL", "https://api.cloudflare.com/client/v4")


def _vectorize_base() -> str:
    return os.getenv("VECTORIZE_BASE_URL",
                    "https://api.cloudflare.com/client/v4")


def embed_texts(texts, account_id, api_token, http=requests, model=EMBED_MODEL):
    vectors = []
    for i in range(0, len(texts), BATCH):
        chunk = texts[i:i + BATCH]
        r = http.post(
            f"{_ai_base()}/accounts/{account_id}/ai/run/{model}",
            headers={"Authorization": f"Bearer {api_token}"},
            json={"text": chunk}, timeout=120,
        )
        r.raise_for_status()
        vectors.extend(r.json()["result"]["data"])
    return vectors


def vectorize_upsert(account_id, api_token, index, rows, http=requests):
    """rows: [{id, values, metadata}] — max 1000 per call."""
    url = (f"{_vectorize_base()}/accounts/{account_id}"
           f"/vectorize/v2/indexes/{index}/upsert")
    for i in range(0, len(rows), 1000):
        r = http.post(url, headers={"Authorization": f"Bearer {api_token}"},
                      json={"vectors": rows[i:i + 1000]}, timeout=120)
        r.raise_for_status()


def statements_to_mark_embedded(entity_type, accessions, hashes=None):
    stmts = [
        f"INSERT OR IGNORE INTO embedded_entities (type, accession) "
        f"VALUES ('{entity_type}', '{a}')"
        for a in accessions
    ]
    if hashes:
        # Content hashes (FR-7.4): REPLACE so a re-embedded entity's stored
        # hash tracks its new text. Emitted after the mark statements so
        # batches keep the embed-marker first.
        stmts += [
            f"INSERT OR REPLACE INTO embedded_content (type, accession, content_hash) "
            f"VALUES ('{entity_type}', '{a}', '{hashes[a]}')"
            for a in accessions if a in hashes
        ]
    return stmts


# Saudi-only at embed time: every pending select filters samples.country = 'SA'
# (non-Saudi rows have country = NULL from normalize_country, so = 'SA' is right).
# Candidate condition (FR-7.4): rows never embedded OR already carrying a
# content hash — the hash comparison happens in Python, since the stored hash
# must be compared against the text we compute here.
PENDING_STUDY_SQL = (
    "SELECT st.accession, st.title, st.abstract, ec.content_hash AS stored_hash "
    "FROM studies st "
    "LEFT JOIN embedded_entities e ON e.type = 'study' AND e.accession = st.accession "
    "LEFT JOIN embedded_content ec ON ec.type = 'study' AND ec.accession = st.accession "
    "WHERE (e.accession IS NULL OR ec.accession IS NOT NULL) AND st.abstract IS NOT NULL "
    "AND EXISTS (SELECT 1 FROM ena_runs r "
    "JOIN samples s ON s.biosample_accession = r.biosample_accession "
    f"WHERE r.study_accession = st.accession AND s.country = 'SA') LIMIT {_EMBED_LIMIT}"
)

PENDING_SAMPLE_SQL = (
    "SELECT s.biosample_accession AS accession, s.organism, s.host, s.tissue, "
    "s.country, s.region, s.collection_date, s.lat_lon, "
    "ec.content_hash AS stored_hash FROM samples s "
    "LEFT JOIN embedded_entities e ON e.type = 'sample' AND e.accession = s.biosample_accession "
    "LEFT JOIN embedded_content ec ON ec.type = 'sample' AND ec.accession = s.biosample_accession "
    f"WHERE (e.accession IS NULL OR ec.accession IS NOT NULL) AND s.country = 'SA' LIMIT {_EMBED_LIMIT}"
)

PENDING_RUN_SQL = (
    "SELECT r.run_accession AS accession, st.title AS study_title, s.organism, "
    "r.platform, r.instrument_model, r.library_strategy, r.library_source, "
    "r.submitted_date, ec.content_hash AS stored_hash FROM ena_runs r "
    "JOIN studies st ON st.accession = r.study_accession "
    "JOIN samples s ON s.biosample_accession = r.biosample_accession "
    "LEFT JOIN embedded_entities e ON e.type = 'run' AND e.accession = r.run_accession "
    "LEFT JOIN embedded_content ec ON ec.type = 'run' AND ec.accession = r.run_accession "
    f"WHERE (e.accession IS NULL OR ec.accession IS NOT NULL) AND s.country = 'SA' LIMIT {_EMBED_LIMIT}"
)


def study_text(row):
    return (row.get("title") or "") + "\n" + (row.get("abstract") or "")


def sample_text(row):
    parts = [row.get(k) for k in (
        "accession", "organism", "host", "tissue", "country",
        "region", "collection_date", "lat_lon")]
    return " ".join(str(p) for p in parts if p)


def run_text(row):
    parts = [row.get(k) for k in (
        "accession", "study_title", "organism", "platform", "instrument_model",
        "library_strategy", "library_source", "submitted_date")]
    return " ".join(str(p) for p in parts if p)


ENTITY_TYPES = [
    {"type": "study", "sql": PENDING_STUDY_SQL, "text": study_text},
    {"type": "sample", "sql": PENDING_SAMPLE_SQL, "text": sample_text},
    {"type": "run", "sql": PENDING_RUN_SQL, "text": run_text},
]


def cmd_embed():
    acct = os.environ["D1_ACCOUNT_ID"]
    d1_token = os.environ["D1_API_TOKEN"]
    cf_token = os.environ["CF_API_TOKEN"]  # wrangler token: Workers AI + Vectorize
    db = os.environ["D1_DATABASE_ID"]
    base = f"{cf_base_url()}/accounts/{acct}/d1/database/{db}/query"
    h = {"Authorization": f"Bearer {d1_token}"}
    total = 0
    for spec in ENTITY_TYPES:
        pending = requests.post(base, headers=h, json={"batch": [{"sql":
            spec["sql"]}]}, timeout=120
        ).json()["result"][0].get("results", [])
        if not pending:
            continue
        # Content-hash filter (FR-7.4): re-embed only entities whose text
        # changed since last embedding (or that predate the hash table).
        changed = []
        changed_hashes = {}
        for row in pending:
            text = spec["text"](row)
            h_new = content_hash(text)
            if row.get("stored_hash") == h_new:
                continue
            changed.append((row, text))
            changed_hashes[row["accession"]] = h_new
        unchanged = len(pending) - len(changed)
        if not changed:
            print(f"{len(pending)} {spec['type']} entities unchanged "
                  "(content hash match)")
            continue
        texts = [t for _, t in changed]
        vectors = embed_texts(texts, acct, cf_token)
        vectorize_upsert(acct, cf_token, "studies-vec", [
            {"id": row["accession"], "values": v,
             "metadata": {"type": spec["type"], "accession": row["accession"]}}
            for (row, _), v in zip(changed, vectors)
        ])
        # mark embedded + store new content hashes; SQL strings come from D1
        # itself, no injection surface
        stmts = statements_to_mark_embedded(
            spec["type"], [row["accession"] for row, _ in changed],
            changed_hashes)
        for i in range(0, len(stmts), 25):
            requests.post(base, headers=h,
                          json={"batch": [{"sql": s} for s in stmts[i:i + 25]]}, timeout=120).raise_for_status()
        note = f" ({unchanged} unchanged by content hash)" if unchanged else ""
        print(f"embedded {len(changed)} {spec['type']} entities{note}")
        total += len(changed)
    if not total:
        print("nothing to embed")
