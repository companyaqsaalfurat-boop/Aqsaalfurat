-- REVIEW ONLY. Applies on top of aqsa_executor_001..006 (isolated names; no existing table is altered).
-- Exact AI result cache for the document lane (suhail-brain/result-cache.mjs). Used only when
-- SUHAIL_AI_RESULT_CACHE=1; without this table every lookup is a miss and the lane behaves as before.
-- Never applied with `wrangler d1 execute --remote` without the owner's approval. Rollback: DROP TABLE (no other table depends on it).
CREATE TABLE IF NOT EXISTS suhail_ai_result_cache (
 cache_key TEXT PRIMARY KEY,                 -- sha256(company, task, model, prompt version, source sha256, recipe, fields)
 company_id TEXT NOT NULL,                   -- every read filters by company: no cross-company answers
 task TEXT NOT NULL,
 model TEXT NOT NULL,
 source_sha256 TEXT NOT NULL CHECK(length(source_sha256)=64),
 prompt_version TEXT NOT NULL CHECK(length(prompt_version)=64),
 result_json TEXT NOT NULL CHECK(length(result_json)<=500000),  -- validated output only, never the PDF
 cost_micros INTEGER NOT NULL DEFAULT 0 CHECK(cost_micros>=0), -- what the original paid call cost
 hits INTEGER NOT NULL DEFAULT 0 CHECK(hits>=0),
 created_at INTEGER NOT NULL,
 last_hit_at INTEGER,
 expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS suhail_ai_result_cache_source ON suhail_ai_result_cache(source_sha256);
CREATE INDEX IF NOT EXISTS suhail_ai_result_cache_company ON suhail_ai_result_cache(company_id,expires_at);
