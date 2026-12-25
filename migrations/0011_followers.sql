-- 0011: followers — email signups for the /follow "keep me posted" list.
-- Write path only: POST /api/subscribe (rate-limited, honeypotted).
-- INSERT OR IGNORE on the unique email is quota-aware by design:
-- signups are rare (a handful per day at most), so the D1 free-tier
-- row-read cost is negligible; no read path ever serves the site.
CREATE TABLE IF NOT EXISTS followers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  source TEXT NOT NULL DEFAULT 'follow-page',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);