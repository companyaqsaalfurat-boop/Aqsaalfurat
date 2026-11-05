# Plan P P0 — historical LMD barrier

`guard.mjs` exposes:
- `LEGACY_PRICING_STATUS = 'legacy_not_verified'`
- `assertNotLegacyMarketEvidence(record)`; throws with code `legacy_price_not_market_evidence`
- `describeLegacyDistribution(items, amounts, targetTotal)`; marks every target-derived unit line unverified.

The historical Python `lmd_tender.distribute` remains available for legacy workflows. It returns a list subclass (`pricing_status`, `market_price_eligible=false`) so existing callers and tests keep working. `build` additionally stamps the commercial and Section Four DOCX drafts with the marker, and its returned JSON contains flagged `unit_price_observations`.

**Never** ingest its `unit_prices`, any copied numeric value from `lmd_reference_prices.json`, or generated document unit prices into the Plan P ledger as verified market evidence. The integrator must enforce this again at every shared API ingress and at export/review boundaries. No production routes or legacy prices JSON were changed by Agent 1.
