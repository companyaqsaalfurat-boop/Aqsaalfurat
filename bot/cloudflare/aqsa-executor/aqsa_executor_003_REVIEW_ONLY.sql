-- REVIEW ONLY. Applies on top of aqsa_executor_001/002 (same isolated aqex_/aqsa_ names).
-- Phase 2 tender cost ledger: one row per costed run (rules runs cost 0, so the per-entity average shows the saving).
-- Never applied with `wrangler d1 execute --remote` without the owner's approval. The AI budget tables are not touched.
CREATE TABLE IF NOT EXISTS aqsa_tender_costs (
 request_id TEXT PRIMARY KEY,
 month TEXT NOT NULL,
 tender_id TEXT NOT NULL,
 recipe_id TEXT,
 entity TEXT,
 tier TEXT NOT NULL CHECK(tier IN ('rules','haiku','sonnet')),
 task TEXT NOT NULL,
 model TEXT,
 input_tokens INTEGER NOT NULL DEFAULT 0,
 output_tokens INTEGER NOT NULL DEFAULT 0,
 cache_read_tokens INTEGER NOT NULL DEFAULT 0,
 cache_write_tokens INTEGER NOT NULL DEFAULT 0,
 estimated_cost_micros INTEGER NOT NULL CHECK(estimated_cost_micros>=0),
 batch INTEGER NOT NULL DEFAULT 0 CHECK(batch IN (0,1)),
 created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS aqsa_tender_costs_month ON aqsa_tender_costs(month,created_at);
CREATE INDEX IF NOT EXISTS aqsa_tender_costs_tender ON aqsa_tender_costs(tender_id);
CREATE INDEX IF NOT EXISTS aqsa_tender_costs_entity ON aqsa_tender_costs(entity,created_at);
