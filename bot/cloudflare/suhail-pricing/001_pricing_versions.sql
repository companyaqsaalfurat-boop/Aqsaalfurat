-- Apply to isolated staging first. No modifications to existing business tables.
CREATE TABLE IF NOT EXISTS suhail_pricing_versions (
 company_id TEXT NOT NULL,
 tender_id TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision > 0),
 pricing_version TEXT NOT NULL,
 parent_version TEXT,
 input_json TEXT NOT NULL CHECK(json_valid(input_json)),
 result_json TEXT NOT NULL CHECK(json_valid(result_json)),
 actor_id TEXT NOT NULL,
 action TEXT NOT NULL,
 reason TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL,
 PRIMARY KEY(company_id,tender_id,revision),
 UNIQUE(company_id,tender_id,pricing_version)
);
CREATE INDEX IF NOT EXISTS suhail_pricing_company_recent
 ON suhail_pricing_versions(company_id,created_at DESC);
