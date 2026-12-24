"""manifest.json — per-artifact provenance for the /data open-data page."""

import json

from sync.aggregate import _build_manifest


def test_manifest_lists_files_with_provenance(tmp_path):
    (tmp_path / "summary.json").write_text(
        json.dumps({"generated_at": "2026-12-24T00:00:00Z", "runs": 47206}))
    (tmp_path / "by-month-dim.json").write_text(json.dumps({"months": ["2026-12"]}))
    (tmp_path / "broken.json").write_text("{not json at all")
    (tmp_path / "manifest.json").write_text("{}")  # must exclude itself
    m = _build_manifest(tmp_path)
    by_name = {f["name"]: f for f in m["files"]}
    assert set(by_name) == {"summary", "by-month-dim", "broken"}
    assert by_name["summary"]["generated_at"] == "2026-12-24T00:00:00Z"
    assert by_name["by-month-dim"]["generated_at"] is None
    assert by_name["broken"]["generated_at"] is None  # unparseable → listed, honest None
    assert by_name["summary"]["bytes"] > 0
    assert by_name["summary"]["file"] == "summary.json"
    assert "Saudi" in m["scope"]
    assert m["generated_at"].endswith("Z")


def test_manifest_empty_dir(tmp_path):
    m = _build_manifest(tmp_path)
    assert m["files"] == []