// Contract v1, independent of routing or persistence. All prices are observations, not tenders.
import {BusinessError, ensure, id, isoDate, plain, str} from '../../shared.mjs';
import {assertNotLegacyMarketEvidence} from '../legacy/guard.mjs';

// Records are backed by ordinary JSON objects: reject JS prototype property names as identifiers.
const FORBIDDEN_IDS = new Set(Object.getOwnPropertyNames(Object.prototype));
export function safeId(value, field) {
  id(value,field);
  ensure(!FORBIDDEN_IDS.has(value),'unsafe_identifier');
  return value;
}
export const TRUST = Object.freeze(['verified', 'estimate', 'synthetic']);
export const WORKFLOW = Object.freeze([
  'draft', 'insufficient_evidence', 'priced_pending_review', 'approved_for_internal_use',
]);
const CURRENCIES = new Set(['IQD', 'USD', 'EUR', 'TRY', 'GBP']);
const SOURCE_KINDS = new Set([
  'owner_note', 'supplier_quote', 'public_document', 'foreign_document', 'synthetic_fixture',
]);
const EVIDENCE_KINDS = new Set(['file', 'url', 'record', 'note', 'synthetic_fixture']);
const MATCHES = new Set(['exact', 'partial', 'unknown', 'mismatch']);
const PRICE_KINDS = new Set(['supply', 'execution', 'supply_and_install', 'labor', 'rental', 'other']);
const FLAGS = new Set([
  'historical', 'unavailable', 'foreign', 'needs_local_landed_cost', 'spec_incomplete',
  'unit_conversion_needed', 'location_uncertain', 'price_estimated', 'requires_review',
]);
const AMOUNT = /^(?:0|[1-9]\d{0,14})(?:\.\d{1,6})?$/;
const SOURCE_VERSION = /^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,79}$/;
const UNIT = /^[\p{L}\p{N}²³/%_. -]{1,48}$/u;
const IMMUTABLE = new Set(['id','version','notes','ingest_fingerprint','created_at','updated_at']);

function fieldsOnly(data, keys, code) {
  for (const k of Object.keys(data)) {
    if (!keys.includes(k)) throw new BusinessError(code, {field:k});
  }
}
function optionalText(value, field, max=200) {
  if (value === undefined || value === null || value === '') return null;
  return str(value, field, max);
}
export function validateEvidence(raw) {
  ensure(plain(raw), 'evidence_required');
  fieldsOnly(raw, ['kind','reference','page','excerpt'], 'invalid_evidence_field');
  ensure(EVIDENCE_KINDS.has(raw.kind), 'invalid_evidence_kind');
  const reference = str(raw.reference, 'evidence_reference', 1000);
  const page = raw.page == null ? null : raw.page;
  ensure(page === null || (Number.isSafeInteger(page) && page >= 1), 'invalid_evidence_page');
  return {kind:raw.kind, reference, page, excerpt:optionalText(raw.excerpt, 'evidence_excerpt', 2000)};
}
export function validateSource(raw) {
  ensure(plain(raw), 'invalid_source');
  fieldsOnly(raw, ['id','title','kind','evidence','notes'], 'invalid_source_field');
  safeId(raw.id, 'source_id');
  ensure(SOURCE_KINDS.has(raw.kind), 'invalid_source_kind');
  const evidence=validateEvidence(raw.evidence);
  if (raw.kind === 'synthetic_fixture') {
    ensure(evidence.kind === 'synthetic_fixture', 'synthetic_source_must_be_labelled');
  } else {
    ensure(evidence.kind !== 'synthetic_fixture', 'synthetic_source_must_be_labelled');
  }
  return {id:raw.id,title:str(raw.title,'source_title',250),kind:raw.kind,evidence,
    notes:optionalText(raw.notes,'source_notes',2000)};
}
export const OBSERVATION_FIELDS = [
  'id','boq_id_or_catalog_id','amount','currency','price_unit','source_id','source_version',
  'price_kind','geography','observed_at','reviewed_at','reviewed_by','specification',
  'specification_match','condition_flags','is_estimate','validation_status','status',
  'evidence','note','brand','model','size',
];
export function validateObservation(raw, source, today) {
  ensure(plain(raw), 'invalid_price_observation');
  fieldsOnly(raw, OBSERVATION_FIELDS, 'invalid_observation_field');
  assertNotLegacyMarketEvidence(raw);
  safeId(raw.id,'observation_id');
  safeId(raw.boq_id_or_catalog_id, 'boq_or_catalog_id');
  safeId(raw.source_id,'source_id');
  ensure(source && source.id===raw.source_id,'unknown_source_id');
  const sourceVersion = str(raw.source_version,'source_version',80);
  ensure(SOURCE_VERSION.test(sourceVersion),'invalid_source_version');
  ensure(typeof raw.amount === 'string' && AMOUNT.test(raw.amount) &&
    /[1-9]/.test(raw.amount), 'invalid_price_amount');
  ensure(CURRENCIES.has(raw.currency),'unsupported_currency');
  ensure(typeof raw.price_unit==='string' && UNIT.test(raw.price_unit),'invalid_price_unit');
  ensure(PRICE_KINDS.has(raw.price_kind),'invalid_price_kind');
  const geography=str(raw.geography,'geography',160);
  isoDate(raw.observed_at,'observed_at');
  ensure(raw.observed_at<=today,'future_observation_date');
  ensure(MATCHES.has(raw.specification_match),'invalid_specification_match');
  ensure(TRUST.includes(raw.validation_status),'invalid_validation_status');
  const status = raw.status??'draft';
  ensure(WORKFLOW.includes(status) && status!=='approved_for_internal_use',
    'review_required_for_approval');
  ensure(Array.isArray(raw.condition_flags) && raw.condition_flags.length<=20 &&
    raw.condition_flags.every(f=>FLAGS.has(f)), 'invalid_condition_flags');
  const flags=[...new Set(raw.condition_flags)];
  const evidence=validateEvidence(raw.evidence);
  const isEstimate=raw.is_estimate;
  ensure(typeof isEstimate==='boolean','is_estimate_required');
  ensure(isEstimate===(raw.validation_status==='estimate'),'estimate_classification_mismatch');
  const reviewedAt=raw.reviewed_at??null, reviewedBy=raw.reviewed_by??null;
  if (raw.validation_status==='verified') {
    isoDate(reviewedAt,'reviewed_at');
    id(reviewedBy,'reviewed_by');
    ensure(reviewedAt>=raw.observed_at && reviewedAt<=today,'invalid_review_date');
    ensure(evidence.kind!=='synthetic_fixture' && evidence.kind!=='note' &&
      source.kind!=='synthetic_fixture', 'unverifiable_source');
  } else {
    ensure(reviewedAt===null && reviewedBy===null,'non_verified_has_review');
  }
  if(source.kind==='synthetic_fixture') {
    ensure(raw.validation_status==='synthetic' && evidence.kind==='synthetic_fixture',
      'synthetic_must_stay_synthetic');
  } else {
    ensure(raw.validation_status!=='synthetic' && evidence.kind!=='synthetic_fixture',
      'synthetic_must_stay_synthetic');
  }
  if(source.kind==='foreign_document') {
    ensure(flags.includes('foreign') && flags.includes('needs_local_landed_cost'),
      'foreign_price_requires_landed_cost_flags');
  }
  if(raw.validation_status==='synthetic') {
    ensure(status==='draft' || status==='insufficient_evidence','synthetic_cannot_be_priced');
  }
  return {
    id:raw.id, boq_id_or_catalog_id:raw.boq_id_or_catalog_id,
    amount:raw.amount,currency:raw.currency,price_unit:raw.price_unit,
    source_id:raw.source_id,source_version:sourceVersion,
    price_kind:raw.price_kind,geography,observed_at:raw.observed_at,
    reviewed_at:reviewedAt,reviewed_by:reviewedBy,
    specification:str(raw.specification,'specification',2000),
    brand:optionalText(raw.brand,'brand'),model:optionalText(raw.model,'model'),
    size:optionalText(raw.size,'size'),specification_match:raw.specification_match,
    condition_flags:flags, is_estimate:isEstimate,validation_status:raw.validation_status,
    status, evidence, note:optionalText(raw.note,'note',4000),
  };
}
export function validateRevisionPatch(patch) {
  ensure(plain(patch),'invalid_revision_patch');
  fieldsOnly(patch, OBSERVATION_FIELDS.filter(k=>!['id','boq_id_or_catalog_id','source_id',
    'source_version'].includes(k)), 'invalid_revision_field');
  for (const name of IMMUTABLE) ensure(!(name in patch),'immutable_observation_field');
  ensure(Object.keys(patch).length>0,'empty_revision_patch');
}
export function validateReason(reason) {
  return str(reason,'change_reason',1000);
}
