# SUHAIL Plan P — Agent 03 / P5 (isolated module)

- `reviewPriceDistribution(candidates)` / `validateObservationMetadata(obs, asOf)` provide
  model-independent rule checks for duplicates, stale/missing metadata and >=2x / <= half-median outliers.
- `auditPricingDecision(decision, observationIndex, asOf, pricingItem)` independently compares
  selected observations, matching specs, duplicate sources and arithmetic for local electrical IQD quotes.
  Foreign landed-cost or construction calculations **cannot be marked approved by this local audit**;
  a separate trusted recalculation must be wired by the integrator.
- `createOwnerCorrectionService({load, appendIfVersion, authorize, verifySupportingEvidence, clock})`
  returns asynchronous `recordOwnerCorrection({boq_id, expected_version, event_id,
  reviewer_id, review_date, reason, correction})`.
- All four hooks must be server-trusted and tenant-scoped. `appendIfVersion` MUST provide atomic
  compare-and-append durability, reject repeats/concurrent updates, and store the complete append-only
  `before`/`after` event, reviewer, date and reason; `load` provides `{version, decision, events}`.
- `authorize` must check an actual server session/permissions (never simply trust client fields).
  `verifySupportingEvidence` must verify evidence identity and its provenance against trusted stored records.
  Human corrections remain **pending review**, never silently become `verified` or an approved bid.
- Test adapters store version events in memory only. **No D1 or other real persistent store is wired.**
  Database migration, route integration, reviewer authorization, and audit persistence are separate requests
  to the integration manager; the feature flag remains off until accepted.
