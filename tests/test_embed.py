import pytest

from sync.embed import (
    ENTITY_TYPES,
    embed_texts,
    run_text,
    sample_text,
    statements_to_mark_embedded,
    study_text,
)


class FakeResp:
    def __init__(self, payload): self._p = payload
    def raise_for_status(self): pass
    def json(self): return self._p


class FakeHttp:
    def __init__(self, payload): self.payload = payload; self.calls = []
    def post(self, url, headers=None, json=None, timeout=None):
        self.calls.append((url, json, headers))
        return FakeResp(self.payload)


class RoutingHttp:
    """Returns a payload chosen by a substring of the first SQL in the batch."""
    def __init__(self, routes, default=None):
        self.routes = routes
        self.default = default or {"result": [{"results": []}]}
        self.calls = []

    def post(self, url, headers=None, json=None, timeout=None):
        self.calls.append((url, json, headers))
        sql = json["batch"][0]["sql"]
        for key, payload in self.routes.items():
            if key in sql:
                return FakeResp(payload)
        return FakeResp(self.default)


def test_embed_texts_posts_batch():
    http = FakeHttp({"result": {"data": [[0.1] * 384, [0.2] * 384]}})
    out = embed_texts(["a", "b"], "acct", "tok", http=http)
    assert len(out) == 2 and len(out[0]) == 384
    assert "ai/run/@cf/baai/bge-small-en-v1.5" in http.calls[0][0]
    assert http.calls[0][1]["text"] == ["a", "b"]


def test_embed_texts_sends_bearer_token():
    http = FakeHttp({"result": {"data": [[0.1] * 384]}})
    embed_texts(["a"], "acct", "tok", http=http)
    assert http.calls[0][2] == {"Authorization": "Bearer tok"}


def test_vectorize_upsert_wraps_vectors_key():
    """Vectorize v2 upsert rejects a bare JSON array (40023); body must be
    {"vectors": [...]}."""
    from sync.embed import vectorize_upsert
    http = FakeHttp({})
    rows = [{"id": "PRJEB1", "values": [0.1] * 384,
             "metadata": {"type": "study", "accession": "PRJEB1"}}]
    vectorize_upsert("acct", "tok", "studies-vec", rows, http=http)
    assert len(http.calls) == 1
    url, body, headers = http.calls[0]
    assert url.endswith("/vectorize/v2/indexes/studies-vec/upsert")
    assert list(body.keys()) == ["vectors"]
    assert body["vectors"] == rows
    assert headers == {"Authorization": "Bearer tok"}


def test_embed_texts_batches_large_inputs():
    class EchoHttp:
        def __init__(self): self.calls = []
        def post(self, url, headers=None, json=None, timeout=None):
            self.calls.append((url, json, headers))
            return FakeResp({"result": {"data": [[0.1] * 384] * len(json["text"])}})

    http = EchoHttp()
    texts = [f"t{i}" for i in range(250)]
    out = embed_texts(texts, "acct", "tok", http=http)
    assert len(out) == 250
    assert len(http.calls) == 3
    assert [len(c[1]["text"]) for c in http.calls] == [100, 100, 50]


def test_pending_select_sql_per_type_includes_sa_filter():
    assert [s["type"] for s in ENTITY_TYPES] == ["study", "sample", "run"]
    for spec in ENTITY_TYPES:
        assert "country = 'SA'" in spec["sql"], spec["type"]
    # studies are restricted via EXISTS over runs joined to SA samples
    study_sql = next(s["sql"] for s in ENTITY_TYPES if s["type"] == "study")
    assert "EXISTS" in study_sql
    assert "JOIN samples" in study_sql
    # samples table has no description column
    sample_sql = next(s["sql"] for s in ENTITY_TYPES if s["type"] == "sample")
    assert "description" not in sample_sql.lower()


def test_study_text_is_title_plus_abstract():
    row = {"accession": "PRJEB1", "title": "Camel study", "abstract": "Gut metagenome"}
    assert study_text(row) == "Camel study\nGut metagenome"


def test_sample_text_includes_metadata_fields():
    row = {"accession": "SAMEA1", "organism": "Camelus dromedarius", "host": "camel",
           "tissue": "gut", "country": "SA", "region": "Riyadh",
           "collection_date": "2022-01-01", "lat_lon": "24.7:46.7"}
    text = sample_text(row)
    for field in ("SAMEA1", "Camelus dromedarius", "camel", "gut", "SA",
                  "Riyadh", "2022-01-01", "24.7:46.7"):
        assert field in text


def test_run_text_includes_metadata_fields():
    row = {"accession": "ERR1", "study_title": "Camel study",
           "organism": "Camelus dromedarius", "platform": "ILLUMINA",
           "instrument_model": "NovaSeq 6000", "library_strategy": "WGS",
           "library_source": "METAGENOMIC", "submitted_date": "2022-02-02"}
    text = run_text(row)
    for field in ("ERR1", "Camel study", "Camelus dromedarius", "ILLUMINA",
                  "NovaSeq 6000", "WGS", "METAGENOMIC", "2022-02-02"):
        assert field in text


def test_statements_to_mark_embedded():
    stmts = statements_to_mark_embedded("sample", ["SAMEA1", "SAMEA2"])
    assert stmts == [
        "INSERT OR IGNORE INTO embedded_entities (type, accession) "
        "VALUES ('sample', 'SAMEA1')",
        "INSERT OR IGNORE INTO embedded_entities (type, accession) "
        "VALUES ('sample', 'SAMEA2')",
    ]


def _env(monkeypatch):
    monkeypatch.setenv("D1_ACCOUNT_ID", "acct")
    monkeypatch.setenv("D1_DATABASE_ID", "db1")
    monkeypatch.setenv("D1_API_TOKEN", "d1-tok")
    monkeypatch.setenv("CF_API_TOKEN", "cf-tok")
    import sync.embed as embed_mod
    return embed_mod


def test_cmd_embed_embeds_each_type_and_marks_typed(monkeypatch):
    embed_mod = _env(monkeypatch)
    d1_http = RoutingHttp({
        "FROM studies st": {"result": [{"results": [
            {"accession": "PRJEB1", "title": "Camel study", "abstract": "Gut metagenome"},
        ]}]},
        "FROM samples s": {"result": [{"results": [
            {"accession": "SAMEA1", "organism": "Camelus dromedarius", "host": "camel",
             "tissue": "gut", "country": "SA", "region": "Riyadh",
             "collection_date": "2022-01-01", "lat_lon": "24.7:46.7"},
        ]}]},
        "FROM ena_runs r": {"result": [{"results": [
            {"accession": "ERR1", "study_title": "Camel study",
             "organism": "Camelus dromedarius", "platform": "ILLUMINA",
             "instrument_model": "NovaSeq 6000", "library_strategy": "WGS",
             "library_source": "METAGENOMIC", "submitted_date": "2022-02-02"},
        ]}]},
    })
    monkeypatch.setattr(embed_mod, "requests", d1_http)

    calls = {"embed": [], "upsert": []}

    def fake_embed_texts(texts, account_id, api_token, **kw):
        calls["embed"].append((texts, account_id, api_token))
        return [[0.1] * 384] * len(texts)

    def fake_upsert(account_id, api_token, index, rows, **kw):
        calls["upsert"].append((account_id, api_token, index, rows))

    monkeypatch.setattr(embed_mod, "embed_texts", fake_embed_texts)
    monkeypatch.setattr(embed_mod, "vectorize_upsert", fake_upsert)

    embed_mod.cmd_embed()

    # one AI/upsert round per entity type, all using the CF token
    assert len(calls["embed"]) == 3
    for texts, acct, tok in calls["embed"]:
        assert acct == "acct" and tok == "cf-tok"
    assert [t[0] for t in calls["embed"]] == [
        ["Camel study\nGut metagenome"],
        ["SAMEA1 Camelus dromedarius camel gut SA Riyadh 2022-01-01 24.7:46.7"],
        ["ERR1 Camel study Camelus dromedarius ILLUMINA NovaSeq 6000 WGS "
         "METAGENOMIC 2022-02-02"],
    ]
    assert len(calls["upsert"]) == 3
    for acct, tok, index, rows in calls["upsert"]:
        assert acct == "acct" and tok == "cf-tok"
        assert index == "studies-vec"
    assert calls["upsert"][0][3] == [
        {"id": "PRJEB1", "values": [0.1] * 384,
         "metadata": {"type": "study", "accession": "PRJEB1"}},
    ]
    assert calls["upsert"][1][3] == [
        {"id": "SAMEA1", "values": [0.1] * 384,
         "metadata": {"type": "sample", "accession": "SAMEA1"}},
    ]
    assert calls["upsert"][2][3] == [
        {"id": "ERR1", "values": [0.1] * 384,
         "metadata": {"type": "run", "accession": "ERR1"}},
    ]
    # D1 read + mark-embedded writes go to the D1 REST endpoint
    d1_urls = [u for u, _, _ in d1_http.calls]
    assert all("/d1/database/db1/query" in u for u in d1_urls)
    mark_calls = [j for _, j, _ in d1_http.calls
                  if any("INSERT OR IGNORE INTO embedded_entities" in s["sql"]
                         for s in j["batch"])]
    assert len(mark_calls) == 3
    assert mark_calls[0]["batch"][0]["sql"] == \
        "INSERT OR IGNORE INTO embedded_entities (type, accession) VALUES ('study', 'PRJEB1')"
    assert mark_calls[1]["batch"][0]["sql"] == \
        "INSERT OR IGNORE INTO embedded_entities (type, accession) VALUES ('sample', 'SAMEA1')"
    assert mark_calls[2]["batch"][0]["sql"] == \
        "INSERT OR IGNORE INTO embedded_entities (type, accession) VALUES ('run', 'ERR1')"


def test_cmd_embed_no_pending(monkeypatch, capsys):
    embed_mod = _env(monkeypatch)
    monkeypatch.setattr(embed_mod, "requests",
                        FakeHttp({"result": [{"results": []}]}))

    embed_mod.cmd_embed()
    assert capsys.readouterr().out.strip() == "nothing to embed"


# --- content-hash re-embedding (FR-7.4) ---------------------------------------

def test_content_hash_is_stable_short_and_null_safe():
    from sync.embed import content_hash

    h1 = content_hash("Camel study\nGut metagenome")
    h2 = content_hash("Camel study\nGut metagenome")
    assert h1 == h2 and len(h1) == 16
    assert content_hash("") == content_hash(None)
    assert content_hash("other") != h1


def test_statements_to_mark_embedded_appends_content_hash_rows():
    from sync.embed import statements_to_mark_embedded

    stmts = statements_to_mark_embedded(
        "study", ["PRJEB1"], {"PRJEB1": "abc123def4567890"})
    assert stmts == [
        "INSERT OR IGNORE INTO embedded_entities (type, accession) "
        "VALUES ('study', 'PRJEB1')",
        "INSERT OR REPLACE INTO embedded_content (type, accession, content_hash) "
        "VALUES ('study', 'PRJEB1', 'abc123def4567890')",
    ]
    # hashes=None keeps the legacy two-arg behavior byte-identical
    legacy = statements_to_mark_embedded("study", ["PRJEB1"])
    assert len(legacy) == 1 and "embedded_entities" in legacy[0]


def test_pending_sql_selects_stored_hash_and_join_content():
    from sync.embed import ENTITY_TYPES

    for spec in ENTITY_TYPES:
        assert "ec.content_hash AS stored_hash" in spec["sql"]
        assert "LEFT JOIN embedded_content ec" in spec["sql"]
        assert "e.accession IS NULL OR ec.accession IS NOT NULL" in spec["sql"]


def _study_rows(stored_hash):
    row = {"accession": "PRJEB1", "title": "Camel study",
           "abstract": "Gut metagenome"}
    if stored_hash is not None:
        row["stored_hash"] = stored_hash
    return row


def _patch_embed(monkeypatch, embed_mod, d1_http, calls):
    monkeypatch.setattr(embed_mod, "requests", d1_http)

    def fake_embed_texts(texts, account_id, api_token, **kw):
        calls["embed"].append(texts)
        return [[0.1] * 384] * len(texts)

    monkeypatch.setattr(embed_mod, "embed_texts", fake_embed_texts)
    monkeypatch.setattr(embed_mod, "vectorize_upsert",
                        lambda *a, **kw: calls["upsert"].append(a))


def test_cmd_embed_skips_entities_with_matching_content_hash(monkeypatch, capsys):
    from sync.embed import content_hash, study_text

    embed_mod = _env(monkeypatch)
    stable = content_hash(study_text(_study_rows(None)))
    d1_http = RoutingHttp({
        "FROM studies st": {"result": [{"results": [_study_rows(stable)]}]},
        "FROM samples s": {"result": [{"results": []}]},
        "FROM ena_runs r": {"result": [{"results": []}]},
    })
    calls = {"embed": [], "upsert": []}
    _patch_embed(monkeypatch, embed_mod, d1_http, calls)

    embed_mod.cmd_embed()
    out = capsys.readouterr().out
    assert "1 study entities unchanged (content hash match)" in out
    assert calls["embed"] == []          # no AI call for unchanged content
    assert calls["upsert"] == []
    # no mark/hash writes at all when nothing changed
    assert not any(
        "INSERT" in s["sql"]
        for _, j, _ in d1_http.calls
        if j and j.get("batch")
        for s in j["batch"]
    )


def test_cmd_embed_reembeds_changed_content_and_stores_new_hash(monkeypatch, capsys):
    from sync.embed import content_hash, study_text

    embed_mod = _env(monkeypatch)
    row = _study_rows("deadbeefdeadbeef")   # stale stored hash
    d1_http = RoutingHttp({
        "FROM studies st": {"result": [{"results": [row]}]},
        "FROM samples s": {"result": [{"results": []}]},
        "FROM ena_runs r": {"result": [{"results": []}]},
    })
    calls = {"embed": [], "upsert": []}
    _patch_embed(monkeypatch, embed_mod, d1_http, calls)

    embed_mod.cmd_embed()
    out = capsys.readouterr().out
    assert "embedded 1 study entities" in out
    assert calls["embed"] == [["Camel study\nGut metagenome"]]
    # the mark batch stores the NEW content hash alongside the embed marker
    all_sql = [s["sql"] for _, j, _ in d1_http.calls
               if j and j.get("batch") for s in j["batch"]]
    marker = [s for s in all_sql if "INSERT OR IGNORE INTO embedded_entities" in s]
    content = [s for s in all_sql if "INSERT OR REPLACE INTO embedded_content" in s]
    assert marker == [
        "INSERT OR IGNORE INTO embedded_entities (type, accession) "
        "VALUES ('study', 'PRJEB1')"]
    new_hash = content_hash(study_text(row))
    assert content == [
        "INSERT OR REPLACE INTO embedded_content (type, accession, content_hash) "
        f"VALUES ('study', 'PRJEB1', '{new_hash}')"]


def test_cmd_embed_mixes_changed_and_unchanged_in_one_type(monkeypatch, capsys):
    from sync.embed import content_hash, study_text

    embed_mod = _env(monkeypatch)
    same = _study_rows(None)
    same["stored_hash"] = content_hash(study_text(same))
    changed = _study_rows("stalestale0000")
    changed["accession"] = "PRJEB2"
    changed["title"] = "Edited study"
    d1_http = RoutingHttp({
        "FROM studies st": {"result": [{"results": [same, changed]}]},
        "FROM samples s": {"result": [{"results": []}]},
        "FROM ena_runs r": {"result": [{"results": []}]},
    })
    calls = {"embed": [], "upsert": []}
    _patch_embed(monkeypatch, embed_mod, d1_http, calls)

    embed_mod.cmd_embed()
    out = capsys.readouterr().out
    assert "embedded 1 study entities (1 unchanged by content hash)" in out
    assert calls["embed"] == [["Edited study\nGut metagenome"]]
    all_sql = [s["sql"] for _, j, _ in d1_http.calls
               if j and j.get("batch") for s in j["batch"]]
    marked = [s for s in all_sql if "INSERT OR IGNORE INTO embedded_entities" in s]
    assert marked == [
        "INSERT OR IGNORE INTO embedded_entities (type, accession) "
        "VALUES ('study', 'PRJEB2')"]


def test_embed_limit_env_override(monkeypatch):
    """KSADB_EMBED_LIMIT raises the per-pass pending batch cap for full local
    backfills; the default stays 5000 (nightly politeness)."""
    import importlib
    import sync.embed as e

    assert "LIMIT 5000" in e.PENDING_RUN_SQL
    monkeypatch.setenv("KSADB_EMBED_LIMIT", "100000")
    importlib.reload(e)
    try:
        assert "LIMIT 100000" in e.PENDING_RUN_SQL
        assert "LIMIT 100000" in e.PENDING_SAMPLE_SQL
        assert "LIMIT 100000" in e.PENDING_STUDY_SQL
    finally:
        monkeypatch.delenv("KSADB_EMBED_LIMIT")
        importlib.reload(e)
    assert "LIMIT 5000" in e.PENDING_RUN_SQL
