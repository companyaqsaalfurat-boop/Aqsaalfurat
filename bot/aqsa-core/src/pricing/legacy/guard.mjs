// Plan P0: legacy LMD ratios are NOT market evidence, even when numbers appear plausible.
import {BusinessError, plain} from '../../shared.mjs';

const LEGACY_MARKERS = new Set([
  'legacy_not_verified',
  'proportional_bid_total_allocation',
  'lmd_distribute',
  'lmd_reference_prices.json',
]);
export const LEGACY_PRICING_STATUS = 'legacy_not_verified';

export function assertNotLegacyMarketEvidence(record) {
  if (!plain(record)) throw new BusinessError('invalid_price_observation');
  const fields = [
    record.pricing_status, record.price_method, record.validation_status,
    record.source_kind, record.source_id, record.source,
    record.provenance?.validation_status, record.provenance?.source,
    ...(Array.isArray(record.condition_flags) ? record.condition_flags : []),
  ];
  for (const value of fields) {
    if (typeof value !== 'string') continue;
    const lower = value.toLowerCase();
    if (LEGACY_MARKERS.has(lower) ||
      lower.includes('lmd_reference_prices.json') ||
      lower.includes('lmd_tender.py') ||
      lower.includes('lmd::distribute')) {
      throw new BusinessError('legacy_price_not_market_evidence');
    }
  }
}

export function describeLegacyDistribution(items, amounts, targetTotal) {
  if (!Array.isArray(items) || !Array.isArray(amounts) || items.length !== amounts.length) {
    throw new BusinessError('invalid_legacy_distribution');
  }
  if (!Number.isSafeInteger(targetTotal) || targetTotal <= 0) {
    throw new BusinessError('invalid_legacy_target');
  }
  return {
    pricing_status: LEGACY_PRICING_STATUS,
    price_method: 'proportional_bid_total_allocation',
    market_price_eligible: false,
    target_total_iqd: String(targetTotal),
    lines: items.map((item, index) => ({
      item_id: item.id ?? null,
      price_unit_iqd: String(amounts[index]),
      pricing_status: LEGACY_PRICING_STATUS,
    })),
  };
}
