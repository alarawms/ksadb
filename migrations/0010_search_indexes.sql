-- 0010_search_indexes.sql
-- Default-listing queries must be index-driven, not full-table scan + sort.
-- The D1 free tier meters ROW reads: an unfiltered search burned ~96k row
-- reads per cache miss (COUNT(*) + ORDER BY sort over the ~48k-row runs
-- table), so ~50 paginating crawlers a day exhausted the 5M daily budget
-- and closed the quota for writes too (ON CONFLICT upserts read rows).
-- With a published_dt index the items query reads just the page window
-- (SQLite scans DESC indexes backwards; NULLs sort last, matching the old
-- `published_dt IS NULL, published_dt DESC` ordering).
CREATE INDEX IF NOT EXISTS idx_runs_published_dt ON runs(published_dt);