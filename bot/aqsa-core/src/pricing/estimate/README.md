# SUHAIL Plan P — Agent 03 / P4 (isolated module)

- Entry point: `priceEstimate({item, observations, fxRates, landedCosts, asOf})` in `engine.mjs`.
- Pure synchronous computation; **not mounted in application routes**, and not invoked while `SUHAIL_PRICE_ENGINE_ENABLED=0`.
- All monetary outputs are decimal **strings in IQD** or `null`, never floating-point currency or invented defaults.
- Maps Plan P `Pricing Item` (`class`, `spec`, `brand`, `model`, `size`, `unit`, `scope_type`, `governorate`, `boq_id`),
  `Price Observation` (`id`, `source_id`, `version`, `amount`, `currency`, `price_unit`, `price_kind`,
  `observed_at`, `reviewed_at`, `status`, `is_estimate`), and `Price Decision`.
- Observations must additionally include `class`, `spec`, `brand`, `model`, `size`, `scope_type` for exact technical match.
  Missing fields are not guessed. Scope/brand/model/size/unit mismatches are rejected, not converted.
- `asOf` is an explicit ISO date. Sources older than 180 days are stale and require review.
- A pricing decision is **never automatically `verified`**. Independent corroboration yields at most
  `corroborated_estimate`; status remains `priced_pending_review` or `requires_review`.
- Duplicate source/version IDs cannot influence the median twice. `outlier_review` flags >=2x or <= half of
  the matching-source median. Flagged prices remain visible for audit instead of being silently dropped.
- Electrical Iraqi quotes require documented geographic and unit matching.
  `commodity_indicator`, LMD legacy and synthetic data are not authoritative unit-rate evidence.
- Foreign costs: EXW quote (base price excludes added freight), four documented components
  (`freight`, `insurance`, `customs`, `inland_transport`) **per pricing unit**, sourced fresh
  verified FX for each foreign currency, and reviewed local calibration.
  Other trade terms, absent/contradictory FX, or missing components yield `null`.
  This prototype intentionally does not model CIF/FOB costs.
- Construction: sourced `installed_unit_rate` / `execution_unit_rate` with no added breakdown,
  or a full breakdown of exclusive `materials`, `labor`, `equipment`, `transport` IQD components.
  Every component has a source/date; exact non-overlapping inclusion roles are required.

**Integration boundary:** an authorized P2 source mapper must supply trusted items and observations.
The integration manager owns final app wiring, feature flag, multi-tenant ACL, D1 schema and migrations,
and independent second calculation for foreign/construction approvals. No prices or FX rates are bundled
as market facts. Tests are synthetic only.
