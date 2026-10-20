-- AQSA LIVE development-only approval + noop outbox schema.
-- NEVER run against remote D1 before reviewing existing migrations and owner approval.
-- Namespace prefix avoids clashing with legacy KV queue / existing job tables.
CREATE TABLE IF NOT EXISTS aqsa_sec_approvals (
  approval_id TEXT PRIMARY KEY,
  request_key TEXT NOT NULL UNIQUE,
  action TEXT NOT NULL CHECK (action IN (
    'mock_noop','finalize_document','print_document','approve_tender_entry',
    'send_communication','update_company_record'
  )),
  target_ref TEXT NOT NULL,
  payload_sha256 TEXT NOT NULL CHECK(length(payload_sha256)=64),
  requested_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','revoked')),
  approved_by TEXT,
  approved_at INTEGER,
  rejected_by TEXT,
  rejected_at INTEGER,
  revoked_by TEXT,
  revoked_at INTEGER,
  CHECK(expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS idx_aqsa_sec_approvals_pending
  ON aqsa_sec_approvals (status, expires_at);
CREATE TABLE IF NOT EXISTS aqsa_sec_noop_outbox (
  job_id TEXT PRIMARY KEY,
  approval_id TEXT NOT NULL UNIQUE REFERENCES aqsa_sec_approvals(approval_id),
  dispatch_key TEXT NOT NULL UNIQUE,
  requested_by TEXT NOT NULL,
  target_ref TEXT NOT NULL,
  payload_sha256 TEXT NOT NULL CHECK(length(payload_sha256)=64),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','leased','done','failed')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  attempt INTEGER NOT NULL DEFAULT 0 CHECK (attempt >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 5),
  agent_ref TEXT,
  lease_token TEXT,
  lease_until INTEGER,
  completed_at INTEGER,
  result_code TEXT CHECK (result_code IN ('noop_ok','noop_failed','retry_exhausted','approval_expired')),
  CHECK (
    (status = 'leased' AND lease_token IS NOT NULL AND lease_until IS NOT NULL)
    OR (status != 'leased' AND lease_token IS NULL AND lease_until IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_aqsa_sec_noop_pending
  ON aqsa_sec_noop_outbox (status, lease_until, created_at);

CREATE TABLE IF NOT EXISTS aqsa_sec_audit (
  event_id TEXT PRIMARY KEY,
  subject_type TEXT NOT NULL CHECK (subject_type IN ('approval','noop_job')),
  subject_id TEXT NOT NULL,
  event TEXT NOT NULL,
  actor_ref TEXT NOT NULL,
  occurred_at INTEGER NOT NULL,
  -- No transcripts, content, raw job payloads, tokens, or secrets in audit.
  note_code TEXT NOT NULL DEFAULT 'ok'
);
CREATE INDEX IF NOT EXISTS idx_aqsa_sec_audit_subject
  ON aqsa_sec_audit(subject_type,subject_id,occurred_at);

-- Triggers put audit events in the same SQLite transaction as each state change.
CREATE TRIGGER IF NOT EXISTS aqsa_sec_approvals_insert_audit
AFTER INSERT ON aqsa_sec_approvals
BEGIN
  INSERT INTO aqsa_sec_audit(event_id,subject_type,subject_id,event,actor_ref,occurred_at)
  VALUES (lower(hex(randomblob(16))),'approval',NEW.approval_id,'requested',NEW.requested_by,NEW.created_at);
END;

CREATE TRIGGER IF NOT EXISTS aqsa_sec_approvals_update_audit
AFTER UPDATE OF status ON aqsa_sec_approvals
WHEN OLD.status <> NEW.status
BEGIN
  INSERT INTO aqsa_sec_audit(event_id,subject_type,subject_id,event,actor_ref,occurred_at)
  VALUES (lower(hex(randomblob(16))),'approval',NEW.approval_id,NEW.status,
    CASE NEW.status
      WHEN 'approved' THEN NEW.approved_by
      WHEN 'rejected' THEN NEW.rejected_by
      WHEN 'revoked' THEN NEW.revoked_by ELSE NEW.requested_by END,
    CASE NEW.status
      WHEN 'approved' THEN NEW.approved_at
      WHEN 'rejected' THEN NEW.rejected_at
      WHEN 'revoked' THEN NEW.revoked_at ELSE NEW.created_at END);
END;

CREATE TRIGGER IF NOT EXISTS aqsa_sec_noop_insert_audit
AFTER INSERT ON aqsa_sec_noop_outbox
BEGIN
  INSERT INTO aqsa_sec_audit(event_id,subject_type,subject_id,event,actor_ref,occurred_at)
  VALUES (lower(hex(randomblob(16))),'noop_job',NEW.job_id,'queued',NEW.requested_by,NEW.created_at);
END;

CREATE TRIGGER IF NOT EXISTS aqsa_sec_noop_update_audit
AFTER UPDATE OF status,attempt ON aqsa_sec_noop_outbox
WHEN OLD.status <> NEW.status OR OLD.attempt <> NEW.attempt
BEGIN
  INSERT INTO aqsa_sec_audit(event_id,subject_type,subject_id,event,actor_ref,occurred_at,note_code)
  VALUES (lower(hex(randomblob(16))),'noop_job',NEW.job_id,
    CASE WHEN OLD.status = NEW.status THEN 'leased_retry' ELSE NEW.status END,
    COALESCE(NEW.agent_ref,'aqsa_backend'),NEW.updated_at,
    COALESCE(NEW.result_code,'ok'));
END;


-- Development-only usage reservation gate, no paid provider connected.
-- Budget periods must be provisioned only by reviewed authenticated configuration.
CREATE TABLE IF NOT EXISTS aqsa_sec_usage_periods (
  period TEXT PRIMARY KEY CHECK (length(period)=7),
  cap_micro_usd INTEGER NOT NULL CHECK (cap_micro_usd BETWEEN 1000000 AND 40000000),
  buffer_micro_usd INTEGER NOT NULL CHECK (buffer_micro_usd >= 0 AND buffer_micro_usd < cap_micro_usd)
);
CREATE TABLE IF NOT EXISTS aqsa_sec_usage_reservations (
  reservation_id TEXT PRIMARY KEY,
  request_key TEXT NOT NULL UNIQUE,
  period TEXT NOT NULL REFERENCES aqsa_sec_usage_periods(period),
  forecast_micro_usd INTEGER NOT NULL CHECK (forecast_micro_usd > 0),
  reported_micro_usd INTEGER CHECK (reported_micro_usd BETWEEN 0 AND 1000000000000),
  state TEXT NOT NULL CHECK (state IN ('reserved','started','reported','aborted')),
  created_at INTEGER NOT NULL,
  CHECK ((state='reported' AND reported_micro_usd IS NOT NULL)
    OR (state!='reported' AND reported_micro_usd IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_aqsa_sec_usage_period
  ON aqsa_sec_usage_reservations (period,state);
