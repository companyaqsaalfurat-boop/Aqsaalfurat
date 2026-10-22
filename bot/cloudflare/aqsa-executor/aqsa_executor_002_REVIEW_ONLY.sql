-- REVIEW ONLY. Applies on top of aqsa_executor_001_REVIEW_ONLY.sql (same isolated aqex_/aqsa_ names).
-- Verified with `wrangler d1 execute --local` (see docs/aqsa-parallel/COMPLETION_REPORT_AR.md); never --remote
-- without the owner's approval. The legacy KV queue is not touched by any statement here.

-- Late device results may reconcile an uncertain job (same lease token proves it was the lease holder).
ALTER TABLE aqex_jobs ADD COLUMN reconciled_at INTEGER;

-- Server-side session rows: logout/revocation, idle and absolute expiry, PIN rotation invalidates.
CREATE TABLE IF NOT EXISTS aqsa_live_sessions (
 sid TEXT PRIMARY KEY,
 user_id TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('owner','director')),
 company_id TEXT NOT NULL,
 secret_fp TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 last_seen INTEGER NOT NULL,
 revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS aqsa_live_sessions_user ON aqsa_live_sessions(user_id,created_at);

-- Failed-login windows. D1 runs writes one at a time on the primary, so the UPSERT ... RETURNING
-- below is a real atomic counter (the older KV counter is not).
CREATE TABLE IF NOT EXISTS aqsa_login_attempts (
 bucket TEXT PRIMARY KEY,
 window_start INTEGER NOT NULL,
 failures INTEGER NOT NULL
);

-- One assistant turn at a time per conversation (selection and analysis cannot interleave).
CREATE TABLE IF NOT EXISTS aqex_conversation_locks (
 user_id TEXT NOT NULL,
 conversation_id TEXT NOT NULL,
 request_id TEXT NOT NULL,
 expires_at INTEGER NOT NULL,
 PRIMARY KEY(user_id,conversation_id)
);

-- Management decisions copied from the existing /office/decide route, bound to their exact context.
CREATE TABLE IF NOT EXISTS aqsa_decisions (
 decision_id TEXT PRIMARY KEY,
 tender_id TEXT NOT NULL,
 company_id TEXT NOT NULL,
 purpose TEXT NOT NULL CHECK(purpose IN ('prepare_package')),
 decision TEXT NOT NULL CHECK(decision IN ('enter','skip')),
 tender_version TEXT NOT NULL,
 analysis_ref TEXT,
 analysis_hash TEXT,
 binding_hash TEXT NOT NULL,
 decided_by TEXT NOT NULL CHECK(decided_by IN ('manager')),
 decided_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS aqsa_decisions_lookup ON aqsa_decisions(tender_id,company_id,purpose,decided_at);
