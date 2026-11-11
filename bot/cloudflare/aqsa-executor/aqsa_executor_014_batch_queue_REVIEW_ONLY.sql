-- BATCH-WIRE (2026-11-11): nightly Batch triage queue for public tender announcements.
-- REVIEW ONLY: never applied from a session. Harith applies it (staging first) before SUHAIL_BATCH_ENABLED=1.
-- The code tolerates these tables being absent: the button answers BATCH_NOT_READY («الميزة ما مفعّلة بعد»), never a 500,
-- and the cron tick does nothing. No automatic deletion of anything.

-- One row per (night, tender): the queue and, once collected, the verdict for that tender.
CREATE TABLE IF NOT EXISTS suhail_batch_queue (
  night_key    TEXT NOT NULL CHECK (length(night_key) BETWEEN 6 AND 48),
  tender_key   TEXT NOT NULL CHECK (length(tender_key) BETWEEN 1 AND 120),
  company_id   TEXT NOT NULL,
  meta         TEXT NOT NULL,                       -- JSON: public announcement fields only (what is sent to the provider)
  added_by     TEXT NOT NULL,
  added_at     INTEGER NOT NULL,
  status       TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','done','failed')),
  note         TEXT,                                -- e.g. 'budget' (not sent tonight), 'cache' (answered from the cache)
  verdict_json TEXT,                                -- {fit,needs_study,reason}, validated by the batch lane
  cost_micros  INTEGER NOT NULL DEFAULT 0,          -- this tender's share of the batch's settled cost
  updated_at   INTEGER NOT NULL,
  PRIMARY KEY (night_key, tender_key)
);
CREATE INDEX IF NOT EXISTS suhail_batch_queue_tender ON suhail_batch_queue(company_id, tender_key, added_at);
CREATE INDEX IF NOT EXISTS suhail_batch_queue_status ON suhail_batch_queue(company_id, status);

-- One row per night: the submit lock (INSERT OR IGNORE: only the first cron tick wins) and the batch being polled.
CREATE TABLE IF NOT EXISTS suhail_batch_runs (
  night_key    TEXT PRIMARY KEY CHECK (length(night_key) BETWEEN 6 AND 48),
  company_id   TEXT NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('submitting','submitted','done','skipped_budget','failed')),
  batch_id     TEXT,
  request_count INTEGER NOT NULL DEFAULT 0,
  cost_micros  INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL,
  last_poll_at INTEGER,
  updated_at   INTEGER NOT NULL
);
