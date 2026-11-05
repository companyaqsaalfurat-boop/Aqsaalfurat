/**
 * P2: BOQ -> Pricing Item normalization. This is NOT an OCR/parser.
 * Accepts only the existing SUHAIL tender compiler's review rows.
 * Lossless original text and provenance are retained; uncertain fields remain null.
 */
import {ensure, id, plain} from '../../shared.mjs';
import {decimal, format} from '../../costing/decimal.mjs';

const classes = new Set(['electrical', 'construction']);
const scopes = new Set(['supply', 'execution', 'supply_and_execution']);
const digits = '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹';
const ascii = '01234567890123456789';
const units = new Map([
  ['m2','m2'], ['m²','m2'], ['م2','m2'], ['م²','m2'], ['متر مربع','m2'],
  ['متر مربعاً','m2'], ['sqm','m2'],
  ['m3','m3'], ['m³','m3'], ['م3','m3'], ['م³','m3'], ['متر مكعب','m3'],
  ['m','m'], ['م','m'], ['متر','m'], ['cm','cm'], ['سم','cm'], ['سنتيمتر','cm'],
  ['kg','kg'], ['كغم','kg'], ['كغ','kg'], ['كيلوغرام','kg'],
  ['tonne','tonne'], ['طن','tonne'],
  ['piece','piece'], ['pc','piece'], ['pcs','piece'], ['قطعة','piece'], ['عدد','piece'],
  ['box','box'], ['علبة','box'], ['كارتون','box'],
  ['set','set'], ['طقم','set'], ['سيت','set'], ['مجموعة','set'],
  ['l','l'], ['لتر','l'],
]);
const clean = x => String(x).normalize('NFKC').replace(/\s+/gu, ' ').trim();
const normDigits = x => String(x).replace(/[٠-٩۰-۹]/gu, c => ascii[digits.indexOf(c)]);
const textOrNull = (v, max=400) => {
  if(v===null || v===undefined || v==='') return null;
  ensure(typeof v==='string' && v.length<=max && !/[\u0000-\u001f]/u.test(v), 'invalid_boq_metadata');
  return v.trim() || null;
};
/** Unrecognized source units are carried verbatim but never guessed. */
export function normalizeUnit(unit) {
  ensure(typeof unit==='string' && unit.length>0 && unit.length<=40, 'invalid_boq_unit');
  const original = clean(unit);
  return {original, normalized:units.get(normDigits(original).toLocaleLowerCase('en')) ?? null};
}
export function normalizeQuantity(quantity) {
  ensure(typeof quantity === 'string' || Number.isSafeInteger(quantity), 'invalid_quantity');
  const normalized=normDigits(quantity).trim();
  ensure(/^\d{1,18}(?:\.\d{1,9})?$/.test(normalized), 'invalid_quantity');
  const number=decimal(normalized,'quantity');
  ensure(number>0n, 'invalid_quantity');
  return format(number).replace(/0+$/u, '').replace(/\.$/u, '');
}
function sourceLocator(row) {
  const v=textOrNull(row.document_page_ref,200);
  return v;
}
function pageFrom(locator) {
  // Stage H uses locators for PDF and XLSX; only explicit page markers count as pages.
  const marker=locator?.match(/(?:^|[#/])page[:=](\d{1,6})(?:$|[;/#])/iu);
  return marker ? Number(marker[1]) || null : null;
}
/**
 * `review`: compiler Stage 1 or reconciled Stage 2 object, never raw OCR text.
 * Explicit metadata may be provided via per-BOQ record in `metadata_by_boq_id`.
 */
export function importPricingItems({review, governorate=null, scope_type=null, metadata_by_boq_id={}}) {
  ensure(plain(review) && [
    'suhail_tender_compiler_review','suhail_tender_compiler_evidence_review'
  ].includes(review.kind) && [1,2].includes(review.schema_version),
  'invalid_suhail_review');
  id(review.tender_id,'tender_id');
  ensure(plain(review.part_four) && Array.isArray(review.part_four.rows) &&
    review.part_four.rows.length<=5000,'invalid_boq_rows');
  ensure(plain(metadata_by_boq_id), 'invalid_boq_metadata');
  const gov=textOrNull(governorate,100);
  const scope=scope_type===null?null:scope_type;
  ensure(scope===null || scopes.has(scope), 'invalid_scope_type');
  const results=[], seen=new Set();
  for(const [index,row] of review.part_four.rows.entries()) {
    ensure(plain(row), 'invalid_boq_row');
    id(row.boq_id,'boq_id');
    ensure(!seen.has(row.boq_id), 'duplicate_boq_id'); seen.add(row.boq_id);
    ensure(typeof row.description==='string' && row.description.trim() &&
      row.description.length<=400,'invalid_boq_description');
    const rawUnit=normalizeUnit(row.unit);
    const meta=metadata_by_boq_id[row.boq_id]??{};
    ensure(plain(meta), 'invalid_boq_metadata');
    const classification=meta.class??null;
    ensure(classification===null || classes.has(classification), 'invalid_boq_class');
    const itemScope=meta.scope_type??scope;
    ensure(itemScope===null || scopes.has(itemScope), 'invalid_scope_type');
    const locator=sourceLocator(row);
    const page=pageFrom(locator);
    const issues=[];
    if (!rawUnit.normalized) issues.push('unknown_unit');
    if (!classification) issues.push('classification_missing');
    if (!gov) issues.push('governorate_missing');
    if (!itemScope) issues.push('scope_missing');
    if (!locator) issues.push('source_locator_missing');
    if (!page) issues.push('page_unconfirmed');
    if (row.source_match_status && row.source_match_status!=='exact_candidate_needs_human_review')
      issues.push('source_match_not_exact');
    if (row.source_match_status==='exact_candidate_needs_human_review')
      issues.push('source_requires_human_review');
    if (review.status!=='draft_requires_human_review')
      issues.push('review_status_unexpected');
    const item={
      boq_id:row.boq_id, tender_id:review.tender_id,
      original_description:row.description,
      normalized_description:clean(row.description),
      class:classification,
      spec:textOrNull(meta.spec)??row.description,
      brand:textOrNull(meta.brand,120), model:textOrNull(meta.model,120),
      size:textOrNull(meta.size,120),
      unit:rawUnit.normalized, quantity:normalizeQuantity(row.quantity),
      governorate:gov, scope_type:itemScope, evidence_page:page,
      source:{row_index:index, raw_unit:rawUnit.original, locator,
        file_sha256:row.source_file_sha256??null,
        source_record:row.source_record??null, material_id:row.material_id??null},
      needs_review:true, // Imported data is NEVER automatically approved for pricing.
      review_reasons:[...new Set(issues)],
    };
    results.push(item);
  }
  return {kind:'suhail_pricing_boq_import',status:'draft',tender_id:review.tender_id,
    items:results,requires_review:true,price_data_included:false};
}
