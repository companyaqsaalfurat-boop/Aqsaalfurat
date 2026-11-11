-- OBS (2026-11-11): hourly error counter for the owner health screen and the repeat-error Telegram alert.
-- REVIEW ONLY: never applied from a session. Harith applies it (staging first) before SUHAIL_OBS_ENABLED=1.
-- The code tolerates this table being absent (writes are swallowed; the health screen says the table is not added yet).
-- Rows hold no user content: only hour, route (path with ids masked), error code, count, last trace id.
CREATE TABLE IF NOT EXISTS suhail_obs_errors (
  hour          TEXT NOT NULL CHECK (length(hour) = 13),          -- UTC 'YYYY-MM-DDTHH'
  route         TEXT NOT NULL CHECK (length(route) BETWEEN 1 AND 120),
  code          TEXT NOT NULL CHECK (length(code) BETWEEN 1 AND 60),
  count         INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
  last_trace_id TEXT,
  alerted_at    INTEGER,                                          -- epoch ms; set once per (hour,route,code) when the alert was claimed
  PRIMARY KEY (hour, route, code)
);
CREATE INDEX IF NOT EXISTS suhail_obs_errors_hour ON suhail_obs_errors(hour);
