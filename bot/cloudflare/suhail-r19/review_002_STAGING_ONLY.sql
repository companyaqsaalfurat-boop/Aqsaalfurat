-- Additive staging migration. Keep the legacy pilot independent.
CREATE TABLE IF NOT EXISTS suhail_review_jobs (
 id TEXT PRIMARY KEY, company_id TEXT NOT NULL, request_id TEXT NOT NULL,
 revision INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL, body TEXT NOT NULL,
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 UNIQUE(company_id,request_id)
);
CREATE INDEX IF NOT EXISTS suhail_review_queue ON suhail_review_jobs(company_id,state,created_at);
