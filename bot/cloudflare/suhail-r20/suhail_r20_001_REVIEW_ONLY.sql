-- R20 pilot: staging only; review and back up the D1 database before running.
-- No raw source files, hidden LLM memories, external API keys or automatic approvals.
CREATE TABLE IF NOT EXISTS suhail_r20_procedures (
 company_id TEXT NOT NULL,
 procedure_id TEXT NOT NULL,
 title TEXT NOT NULL,
 summary TEXT NOT NULL,
 source_ref TEXT NOT NULL,
 source_sha256 TEXT NOT NULL,
 content_sha256 TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('pending','approved','retired')),
 created_by TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 approved_by TEXT,
 approved_at INTEGER,
 retired_by TEXT,
 retired_at INTEGER,
 PRIMARY KEY(company_id,procedure_id)
);
CREATE INDEX IF NOT EXISTS suhail_r20_procedures_search
 ON suhail_r20_procedures(company_id,status,created_at DESC);
