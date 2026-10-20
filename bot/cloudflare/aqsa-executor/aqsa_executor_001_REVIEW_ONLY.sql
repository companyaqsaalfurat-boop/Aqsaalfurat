-- REVIEW ONLY. DO NOT DEPLOY unless existing production queue schema has been reconciled.
-- All state is durable in D1/SQLite; names isolated to prevent collision.
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS aqex_requests (
 user_id TEXT NOT NULL, request_id TEXT NOT NULL, hash TEXT NOT NULL,
 at INTEGER NOT NULL, response_json TEXT, finished_at INTEGER,
 PRIMARY KEY(user_id,request_id)
);
CREATE TABLE IF NOT EXISTS aqex_sessions (
 user_id TEXT NOT NULL, conversation_id TEXT NOT NULL, data_json TEXT NOT NULL,
 expires_at INTEGER NOT NULL, PRIMARY KEY(user_id,conversation_id)
);
CREATE TABLE IF NOT EXISTS aqex_jobs (
 job_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, request_id TEXT NOT NULL,
 action TEXT NOT NULL, type TEXT NOT NULL, params_json TEXT NOT NULL, title TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('received','approval_required','queued','running','completed','failed','offline')),
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, lease_until INTEGER,
 lease_token TEXT, lease_device TEXT, attempts INTEGER NOT NULL DEFAULT 0,
 max_attempts INTEGER NOT NULL DEFAULT 2, ack_at INTEGER,
 result_json TEXT, error TEXT, uncertain INTEGER NOT NULL DEFAULT 0,
 approval_id TEXT, UNIQUE(user_id,request_id)
);
CREATE INDEX IF NOT EXISTS aqex_claim ON aqex_jobs(state,created_at);
CREATE INDEX IF NOT EXISTS aqex_lease_expiry ON aqex_jobs(state,lease_until);
CREATE INDEX IF NOT EXISTS aqex_request_reconcile ON aqex_requests(at) WHERE response_json IS NULL;
CREATE TABLE IF NOT EXISTS aqex_approvals (
 approval_id TEXT PRIMARY KEY, job_id TEXT NOT NULL UNIQUE REFERENCES aqex_jobs(job_id),
 user_id TEXT NOT NULL, action TEXT NOT NULL, summary TEXT NOT NULL,
 fingerprint TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('pending','approved','rejected')),
 expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL,
 decided_by TEXT, decided_at INTEGER, dispatch_enabled INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS aqex_audit (
 event_id INTEGER PRIMARY KEY AUTOINCREMENT, event_type TEXT NOT NULL,
 entity_id TEXT NOT NULL, actor_id TEXT, at INTEGER NOT NULL,
 code TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS aqex_devices (
 device_id TEXT PRIMARY KEY, last_seen INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS aqex_nonces (
 device_id TEXT NOT NULL, nonce TEXT NOT NULL, at INTEGER NOT NULL,
 PRIMARY KEY(device_id,nonce)
);
CREATE INDEX IF NOT EXISTS aqex_nonce_prune ON aqex_nonces(at);
CREATE TABLE IF NOT EXISTS aqex_budget (
 month TEXT PRIMARY KEY, limit_micros INTEGER NOT NULL CHECK(limit_micros>=0),
 reserved_micros INTEGER NOT NULL DEFAULT 0 CHECK(reserved_micros>=0)
);
CREATE TABLE IF NOT EXISTS aqex_usage (
 request_id TEXT PRIMARY KEY, month TEXT NOT NULL REFERENCES aqex_budget(month),
 estimate_micros INTEGER NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
 started INTEGER NOT NULL DEFAULT 0, calls INTEGER NOT NULL DEFAULT 0,
 input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
 charged_micros INTEGER NOT NULL DEFAULT 0, audio_seconds REAL NOT NULL DEFAULT 0, provider_error TEXT, created_at INTEGER NOT NULL
);
-- Trigger couples approval and state transition in one atomic SQLite statement.
CREATE TRIGGER IF NOT EXISTS aqex_approval_transition AFTER UPDATE OF state ON aqex_approvals
WHEN OLD.state='pending' AND NEW.state IN ('approved','rejected')
BEGIN
 UPDATE aqex_jobs SET state=CASE WHEN NEW.state='rejected' THEN 'failed' WHEN (SELECT type FROM aqex_jobs WHERE job_id=NEW.job_id)='record_decision' THEN 'completed' WHEN NEW.dispatch_enabled=0 THEN 'failed' ELSE 'queued' END,
    error=CASE WHEN NEW.state='rejected' THEN 'REJECTED' WHEN (SELECT type FROM aqex_jobs WHERE job_id=NEW.job_id)='record_decision' THEN NULL WHEN NEW.dispatch_enabled=0 THEN 'OPERATION_DISABLED' ELSE NULL END,
    result_json=CASE WHEN NEW.state='approved' AND (SELECT type FROM aqex_jobs WHERE job_id=NEW.job_id)='record_decision' THEN '{"management_approved":true,"no_external_submission":true}' ELSE NULL END,
    updated_at=NEW.decided_at
 WHERE job_id=NEW.job_id AND state='approval_required' AND approval_id=NEW.approval_id AND action=NEW.action;
 INSERT INTO aqex_audit(event_type,entity_id,actor_id,at,code)
 VALUES('approval_decided',NEW.approval_id,NEW.decided_by,NEW.decided_at,NEW.state);
END;
CREATE TRIGGER IF NOT EXISTS aqex_job_state_audit AFTER UPDATE OF state ON aqex_jobs
WHEN OLD.state != NEW.state
BEGIN
 INSERT INTO aqex_audit(event_type,entity_id,actor_id,at,code)
 VALUES('job_state',NEW.job_id,NEW.lease_device,NEW.updated_at,OLD.state||'->'||NEW.state);
END;

-- Atomic limit check/charge; uniqueness protects replay from double reservation.
CREATE TRIGGER IF NOT EXISTS aqex_budget_guard BEFORE INSERT ON aqex_usage
BEGIN
 SELECT CASE WHEN NOT EXISTS (
   SELECT 1 FROM aqex_budget WHERE month=NEW.month
     AND reserved_micros + NEW.estimate_micros <= limit_micros
 ) THEN RAISE(ABORT,'BUDGET_EXCEEDED') END;
END;
CREATE TRIGGER IF NOT EXISTS aqex_budget_charge AFTER INSERT ON aqex_usage
BEGIN
 UPDATE aqex_budget SET reserved_micros=reserved_micros+NEW.estimate_micros
 WHERE month=NEW.month;
END;
