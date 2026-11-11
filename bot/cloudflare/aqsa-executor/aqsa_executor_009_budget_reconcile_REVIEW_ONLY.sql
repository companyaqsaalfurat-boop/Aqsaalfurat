-- REVIEW ONLY. Applies on top of aqsa_executor_001..008. Used only with SUHAIL_BUDGET_RECONCILE=1.
-- Why: aqex_budget.reserved_micros only ever grew by each call's WORST-CASE estimate (+25% margin, full output, nothing
-- cached), so the monthly cap blocked paid calls long before that money was really spent. With this column the store
-- replaces each successful call's estimate by its reported cost exactly once (reconciled_at). Failed calls keep the estimate.
-- Never applied with `wrangler d1 execute --remote` without the owner's approval. Rollback: flag off (column stays unused).
ALTER TABLE aqex_usage ADD COLUMN reconciled_at INTEGER;
