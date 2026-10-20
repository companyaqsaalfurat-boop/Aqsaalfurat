-- DEV ONLY: local protocol exercise. Do not apply to a live binding implicitly.
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS live_jobs (
  id TEXT PRIMARY KEY,
  schema_version INTEGER NOT NULL CHECK (schema_version = 1),
  actor_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type = 'noop'),
  payload_json TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('queued','leased','running','completed','failed')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  lease_token TEXT,
  lease_until INTEGER,
  acknowledged_at INTEGER,
  result_json TEXT,
  error TEXT CHECK (error IS NULL OR error IN ('MOCK_FAILURE','LEASE_EXHAUSTED')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (actor_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS live_jobs_claim ON live_jobs (device_id, state, created_at);
CREATE TABLE IF NOT EXISTS live_job_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT NOT NULL REFERENCES live_jobs(id),
  kind TEXT NOT NULL CHECK (kind IN ('queued','leased','running','completed','failed')),
  attempt INTEGER NOT NULL CHECK (attempt BETWEEN 0 AND 3),
  at INTEGER NOT NULL,
  UNIQUE (job_id, kind, attempt)
);
