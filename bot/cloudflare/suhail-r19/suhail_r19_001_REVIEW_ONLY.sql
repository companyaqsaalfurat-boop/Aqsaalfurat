-- R19 isolated staging/pilot migration. DO NOT apply to remote production without explicit approval.
CREATE TABLE IF NOT EXISTS suhail_r19_jobs (
 job_id TEXT PRIMARY KEY,
 request_id TEXT NOT NULL,
 user_id TEXT NOT NULL,
 company_id TEXT NOT NULL,
 recipient TEXT NOT NULL,
 subject TEXT NOT NULL,
 body TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('queued','review_leased','review_ready','print_authorized','printer_leased','printer_staged','review_failed','staging_failed','review_uncertain','printer_uncertain')),
 artifact_sha TEXT,
 artifact_size INTEGER,
 object_key TEXT,
 lease_hash TEXT,
 lease_device TEXT,
 lease_until INTEGER,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 approved_at INTEGER,
 error TEXT,
 UNIQUE(user_id,request_id)
);
CREATE INDEX IF NOT EXISTS suhail_r19_queue_idx ON suhail_r19_jobs(state,created_at,job_id);
CREATE TABLE IF NOT EXISTS suhail_r19_nonces (
 device_id TEXT NOT NULL,
 nonce TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 PRIMARY KEY(device_id,nonce)
);
CREATE INDEX IF NOT EXISTS suhail_r19_nonces_age ON suhail_r19_nonces(created_at);
