-- REVIEW ONLY. Applies on top of aqsa_executor_001..009. «أكد برمزك» (aqsa-integration/session.mjs stepUpSession).
-- Used only with AQSA_STEP_UP_ENABLED=1. A fresh PIN on a live session unlocks sensitive admin actions for 5 minutes.
-- Never applied with `wrangler d1 execute --remote` without the owner's approval. Rollback: flag off (column stays unused).
ALTER TABLE aqsa_live_sessions ADD COLUMN step_up_at INTEGER;
