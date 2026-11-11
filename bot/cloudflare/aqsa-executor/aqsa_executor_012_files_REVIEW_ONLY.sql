-- STORE-R2 (2026-11-11): registry of tender files stored in R2 (bucket binding SUHAIL_FILES_BUCKET).
-- REVIEW ONLY: never applied from a session. Harith applies it (staging first) before SUHAIL_FILES_R2_ENABLED=1.
-- The R2 pointer object ids/<id> stays the source of truth for reads; this table is the listing/retention view.
-- The code tolerates this table being absent (registration is best effort and logs SUHAIL_FILES_D1_REGISTER_FAILED).
--
-- Retention: 'keep' by default. Nothing in the code deletes a row or an R2 object.
-- Deleting is Harith's manual decision: it requires dropping the guard trigger below on purpose.

CREATE TABLE IF NOT EXISTS suhail_files (
  id               TEXT PRIMARY KEY CHECK (id GLOB 'f[a-z0-9]*' AND length(id) BETWEEN 9 AND 25),
  sha256           TEXT NOT NULL CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
  name             TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  size             INTEGER NOT NULL CHECK (size > 0 AND size <= 157286400),
  mime             TEXT,
  uploader         TEXT NOT NULL,
  company_id       TEXT,
  tender_id        TEXT,
  created_at       INTEGER NOT NULL,
  retention        TEXT NOT NULL DEFAULT 'keep' CHECK (retention IN ('keep','review')),
  retention_until  INTEGER,
  retention_set_by TEXT
);

CREATE INDEX IF NOT EXISTS suhail_files_sha ON suhail_files(sha256);
CREATE INDEX IF NOT EXISTS suhail_files_company_created ON suhail_files(company_id, created_at);
CREATE INDEX IF NOT EXISTS suhail_files_tender ON suhail_files(tender_id);

-- Guard: no automatic deletion of any asset record.
CREATE TRIGGER IF NOT EXISTS suhail_files_no_delete
BEFORE DELETE ON suhail_files
BEGIN
  SELECT RAISE(ABORT, 'SUHAIL_FILES_DELETE_REQUIRES_HARITH');
END;

-- Guard: identity of a stored file never changes after registration.
CREATE TRIGGER IF NOT EXISTS suhail_files_immutable
BEFORE UPDATE OF id, sha256, size, created_at ON suhail_files
BEGIN
  SELECT RAISE(ABORT, 'SUHAIL_FILES_IMMUTABLE');
END;
