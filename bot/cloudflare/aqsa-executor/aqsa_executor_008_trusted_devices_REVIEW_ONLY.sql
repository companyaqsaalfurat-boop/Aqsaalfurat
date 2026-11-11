-- REVIEW ONLY. Applies on top of aqsa_executor_001..007. «تذكر هذا الجهاز» (aqsa-integration/trusted-devices.mjs).
-- Used only when AQSA_TRUSTED_DEVICES_ENABLED=1. Never applied with `wrangler d1 execute --remote` without the owner's approval.
-- Only token HASHES are stored (sha256); the token itself lives in an HttpOnly cookie scoped to /api/aqsa/v1/session.
-- Rollback: set AQSA_TRUSTED_DEVICES_ENABLED=0 (devices stop working at once); the table and column may stay unused.

-- Which trusted device minted a live session, so revoking the device ends its sessions in the same transaction.
ALTER TABLE aqsa_live_sessions ADD COLUMN device_id TEXT;
CREATE INDEX IF NOT EXISTS aqsa_live_sessions_device ON aqsa_live_sessions(device_id);

CREATE TABLE IF NOT EXISTS aqsa_trusted_devices (
 device_id TEXT PRIMARY KEY CHECK(device_id GLOB 'dev_*'),
 user_id TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('owner','director')),
 company_id TEXT NOT NULL,
 secret_fp TEXT NOT NULL,                 -- PIN fingerprint at enrolment: a PIN change logs this device out
 label TEXT NOT NULL CHECK(length(label)<=60),   -- «iPhone · Safari»; the full user agent is not stored
 token_hash TEXT NOT NULL CHECK(length(token_hash)=64),
 prev_token_hash TEXT,                    -- the token rotated out last; presenting it again = theft => revoke
 rotated_at INTEGER,
 created_at INTEGER NOT NULL,
 last_used_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,             -- sliding idle expiry, capped by the absolute lifetime in code
 revoked_at INTEGER,
 revoked_reason TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS aqsa_trusted_devices_token ON aqsa_trusted_devices(token_hash);
CREATE INDEX IF NOT EXISTS aqsa_trusted_devices_user ON aqsa_trusted_devices(user_id,last_used_at);
-- The owner's audit screen pages backwards by event_id; the primary key already serves that.
