CREATE TABLE history_meta (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), app TEXT NOT NULL, version INTEGER NOT NULL);
CREATE TABLE estimates (id TEXT PRIMARY KEY, idempotency_key TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, status TEXT NOT NULL CHECK (status = 'draft'), request_json TEXT NOT NULL, report_json TEXT NOT NULL, request_sha256 TEXT NOT NULL, report_sha256 TEXT NOT NULL);
CREATE TRIGGER estimates_no_update BEFORE UPDATE ON estimates BEGIN SELECT RAISE(ABORT, 'immutable_draft'); END;
CREATE TRIGGER estimates_no_delete BEFORE DELETE ON estimates BEGIN SELECT RAISE(ABORT, 'immutable_draft'); END;
INSERT INTO history_meta VALUES (1, 'aqsa-live-local-draft-history', 1);
