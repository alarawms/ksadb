-- 0009: content hashes for embedded entities (PRD FR-7.4).
-- embedded_entities marks "we embedded this once"; this table lets the
-- nightly embed job detect metadata changes (title/abstract edits) and
-- re-embed only what actually changed. Separate table (not ALTER) so the
-- migration stays idempotent under re-application.
CREATE TABLE IF NOT EXISTS embedded_content (
  type TEXT NOT NULL,
  accession TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  embedded_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (type, accession)
);