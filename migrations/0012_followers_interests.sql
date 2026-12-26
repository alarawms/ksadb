-- 0012: followers.interests — comma-separated interest tags captured at
-- signup (data, features, publications, pipelines; "" = no preference,
-- send everything). DDL only: applies safely while the D1 read quota is
-- closed (no row reads), same as 0011.
ALTER TABLE followers ADD COLUMN interests TEXT NOT NULL DEFAULT '';