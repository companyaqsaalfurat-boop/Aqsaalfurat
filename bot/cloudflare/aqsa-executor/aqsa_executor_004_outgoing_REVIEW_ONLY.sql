-- REVIEW ONLY. Applies on top of aqsa_executor_001..003 (same isolated aqex_/aqsa_ names).
-- Card A: the outgoing-letter number counter. One authority for the numbers (replaces الشركات.json on Drive).
-- Never applied with `wrangler d1 execute --remote` without the owner's approval.
-- No default value anywhere: an unseeded counter refuses to hand out numbers (counter_not_seeded).
CREATE TABLE IF NOT EXISTS aqsa_outgoing_counter (
 company_id TEXT PRIMARY KEY,
 next_number INTEGER NOT NULL CHECK(next_number>=1),
 skipped_json TEXT NOT NULL DEFAULT '[]',
 updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS aqsa_outgoing_log (
 company_id TEXT NOT NULL,
 number INTEGER NOT NULL,
 subject TEXT NOT NULL DEFAULT '',
 entity TEXT NOT NULL DEFAULT '',
 tender_number TEXT NOT NULL DEFAULT '',
 reserved_by TEXT NOT NULL,
 ref TEXT NOT NULL DEFAULT '',
 reserved_at INTEGER NOT NULL,
 UNIQUE(company_id,number)
);
CREATE INDEX IF NOT EXISTS aqsa_outgoing_log_time ON aqsa_outgoing_log(company_id,reserved_at);
