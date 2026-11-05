// Plan P local-only read-only integration preview, not a production route.
// No network connectors, tenant ACL, or market-price approval are constructed here.
// Search suggestions never become vetted price evidence automatically.
import {ensure, plain, id, isoDate} from '../../shared.mjs';
import {importPricingItems} from '../boq/index.mjs';
import {assertNotLegacyMarketEvidence} from '../legacy/guard.mjs';
import {priceEstimate} from '../estimate/engine.mjs';
import {auditPricingDecision} from '../review/rules.mjs';
import {priceFeasibility, requirePFeature} from '../feasibility/engine.mjs';

/**
 * Assemble a strictly synthetic, offline preview across P0/P2/P3/P4/P5/P6.
 * `reviewed_boq_ids` is a preview selector, NOT a claim of real authorization.
 * Real operation must use a server-side authenticated review record and tenant-
 * scoped verified ledger, with a dedicated integration, ACL and persistent audit.
 */
export async function buildPlanPInternalPreview({
  env = {}, review, governorate, metadata_by_boq_id = {},
  reviewed_boq_ids = [], approved_observations_by_boq = {},
  search_prices = null, evidence = [], extra_costs = [],
  policy, margin_assumption = null, as_of, version,
} = {}) {
  requirePFeature(env);
  isoDate(as_of, 'as_of');
  id(version, 'pricing_version');
  ensure(Array.isArray(reviewed_boq_ids) && reviewed_boq_ids.every(x => typeof x === 'string'),
    'invalid_reviewed_boq_ids');
  ensure(plain(approved_observations_by_boq), 'invalid_observations_by_boq');
  ensure(search_prices === null || typeof search_prices === 'function', 'invalid_search_adapter');
  ensure(Array.isArray(evidence), 'invalid_evidence');
  const imported = importPricingItems({review, governorate, metadata_by_boq_id});
  const reviewed = new Set(reviewed_boq_ids);
  const lines = [];
  const candidate_summary = [];
  const independent_audits = [];
  for (const item of imported.items) {
    const supplied = approved_observations_by_boq[item.boq_id] ?? [];
    ensure(Array.isArray(supplied), 'invalid_item_observations');
    // Never launder legacy target-bid allocations into the pricing subsystem.
    for (const observation of supplied) assertNotLegacyMarketEvidence(observation);
    const candidates = search_prices && item.unit && item.spec
      ? await search_prices(item) : null;
    // P3's draft results are evidence suggestions only, NEVER price-estimate inputs.
    candidate_summary.push({boq_id: item.boq_id,
      candidate_count: Array.isArray(candidates?.observations) ? candidates.observations.length : 0,
      search_status: candidates === null ? 'not_searched' : 'draft_candidates_only'});

    let decision = null;
    if (reviewed.has(item.boq_id) && item.class && item.unit &&
        item.scope_type && item.governorate && item.evidence_page) {
      const estimated = priceEstimate({item, observations: supplied, asOf: as_of});
      const obsById = Object.fromEntries(supplied.map(o => [o.id, o]));
      const audit = auditPricingDecision(estimated, obsById, as_of, item);
      // An audit with zero selected observations can be arithmetically vacuous;
      // it must never be reported to the user as successful price validation.
      const hasPricedEvidence = estimated.point_iqd !== null &&
        estimated.selected_evidence_ids.length > 0;
      const valid = audit.valid && hasPricedEvidence;
      independent_audits.push({boq_id: item.boq_id, valid,
        reason_codes: valid ? audit.reason_codes :
          [...new Set([...audit.reason_codes,
            ...(hasPricedEvidence ? [] : ['no_priced_evidence'])])]});
      if (valid)
        decision = {...estimated, price_unit: item.unit};
    } else {
      independent_audits.push({boq_id: item.boq_id, valid: false,
        reason_codes: ['boq_review_or_traceability_missing']});
    }
    // Exclude the potentially untrusted "source" field from the financial contract.
    const {source: _source, review_reasons: _review, needs_review: _flag, ...line} = item;
    lines.push({...line, price_decision: decision});
  }
  // This bridge is deliberately a synthetic preview regardless of input claims.
  // Do not pass a user-chosen synthetic:false through to the financial engine.
  const syntheticEvidence = evidence.map(e => ({...e, status:'synthetic'}));
  const result = priceFeasibility({
    tender_id: imported.tender_id, version, as_of, lines, evidence: syntheticEvidence,
    extra_costs, policy, margin_assumption, synthetic: true,
  });
  return {kind:'suhail_plan_p_local_preview',status:'synthetic_only',
    imported_boq: {tender_id: imported.tender_id, item_count: imported.items.length},
    candidate_summary, independent_audits,
    financial_result: result,
    can_submit:false, official_document_allowed:false};
}
