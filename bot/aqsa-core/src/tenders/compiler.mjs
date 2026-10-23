/**
 * SUHAIL Tender Compiler — deterministic, read-only review stage.
 *
 * Works on normalized AQSA Core records.  Does not read local files, call
 * models, reserve numbers, submit bids, print, or invoke the Windows agent.
 * File hashes in `verifiedDocuments` must come from the trusted CLI verifier,
 * never from an LLM or from an untrusted browser payload.
 */
import {ensure, plain, id, isoDate, provenance, uniq} from '../shared.mjs';
import {validateCompany, validateTender} from '../knowledge/records.mjs';
import {analyzeTender} from './engine.mjs';
import {estimateCost} from '../costing/engine.mjs';
import {decimal, format} from '../costing/decimal.mjs';

const SHA256 = /^[0-9a-f]{64}$/i;
const DOC_ID = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}$/;

function documentsGate(documents) {
  ensure(Array.isArray(documents) && documents.length <= 100, 'invalid_document_manifest');
  const ids = new Set();
  return documents.map(doc => {
    ensure(plain(doc), 'invalid_document_evidence');
    ensure(typeof doc.ref === 'string' && DOC_ID.test(doc.ref), 'invalid_document_ref');
    ensure(!ids.has(doc.ref), 'duplicate_document_ref');
    ids.add(doc.ref);
    ensure(typeof doc.sha256 === 'string' && SHA256.test(doc.sha256), 'invalid_document_sha256');
    ensure(doc.integrity_checked === true, 'document_integrity_not_checked');
    ensure(Number.isSafeInteger(doc.bytes) && doc.bytes > 0, 'invalid_document_size');
    // A file digest establishes integrity of bytes, not authenticity of their claims.
    return {ref:doc.ref, sha256:doc.sha256.toLowerCase(), bytes:doc.bytes,
      integrity:'sha256_verified_locally', authenticity:'not_established',
      field_page_mapping:'not_established'};
  });
}

export function compileTenderReview({tender,company,prices=[],costInputs={},asOf,verifiedDocuments=[]}) {
  validateTender(tender); validateCompany(company); isoDate(asOf);
  ensure(!tender.company_id || tender.company_id === company.id, 'company_scope_mismatch');
  ensure(Array.isArray(prices), 'invalid_prices');
  ensure(plain(costInputs), 'invalid_cost_inputs');
  provenance(tender.provenance); provenance(company.provenance);
  const files = documentsGate(verifiedDocuments);
  const study = analyzeTender(tender, company, asOf);
  const boq = tender.boq ?? [];
  ensure(Array.isArray(boq) && boq.length <= 5000, 'invalid_boq');
  const ids = new Set();
  for (const line of boq) {
    ensure(plain(line), 'invalid_boq_line');
    id(line.id, 'boq_id'); id(line.item_id, 'item_id');
    ensure(!ids.has(line.id), 'duplicate_boq_id');
    ids.add(line.id);
    ensure(typeof line.spec === 'string' && line.spec.trim().length > 0 && line.spec.length <= 400,
      'invalid_boq_spec');
    ensure(typeof line.unit === 'string' && line.unit.length <= 40, 'invalid_boq_unit');
    ensure(decimal(line.quantity,'quantity') > 0n, 'invalid_quantity');
  }
  const cost = boq.length ? estimateCost({tender,prices,inputs:costInputs,asOf}) : null;
  const priced = new Map((cost?.lines ?? []).map(x => [x.id,x]));
  const matchingPrices = new Map(prices.map(p => [p.id,p]));
  const rows = boq.map(line => {
    const calculated = priced.get(line.id);
    const selectedPrice = matchingPrices.get(calculated?.price_id);
    // Only prefill a unit price when unit AND currency match the BOQ.
    // For tonne->kg or FX, keep null rather than silently mislabel rates.
    const rateComparable = calculated?.status === 'priced' &&
      selectedPrice?.unit === line.unit && selectedPrice?.currency === 'IQD';
    const sourceStatus = selectedPrice?.provenance?.validation_status;
    return {
      boq_id:line.id, material_id:line.item_id, description:line.spec, unit:line.unit,
      quantity:format(decimal(line.quantity,'quantity')),
      unit_price_iqd:rateComparable ? selectedPrice.unit_price : null,
      calculated_line_total_iqd:calculated?.status === 'priced' ? calculated.line_total : null,
      selected_price_id:calculated?.price_id ?? null,
      price_source:calculated?.status === 'priced' ? calculated.source : null,
      price_validation_status:sourceStatus ?? null,
      review_needed:!rateComparable || sourceStatus !== 'verified',
      source_record:tender.provenance.source,
      document_page_ref:null, // never claim page-level extraction was done
    };
  });
  const missing = [
    ...study.documents.missing_mandatory.map(x => `mandatory_document:${x}`),
    ...(boq.length ? [] : ['boq']),
    ...(files.length ? [] : ['original_document_integrity']),
    ...(cost?.missing_inputs ?? []),
    ...(rows.some(x => x.document_page_ref === null) ? ['boq_page_level_evidence'] : []),
    ...study.study_checklist.filter(x => x.status === 'not_in_announcement').map(x => `condition:${x.code}`),
  ];
  const flags = uniq([
    ...study.flags.map(f => f.code),
    ...cost?.risk_flags?.map(f => f.code) ?? [],
    ...(files.length ? [] : ['source_documents_not_verified']),
    ...(tender.provenance.validation_status !== 'verified' ? ['tender_record_not_verified'] : []),
    ...(company.provenance.validation_status !== 'verified' ? ['company_record_not_verified'] : []),
  ]);
  return {
    schema_version:1, kind:'suhail_tender_compiler_review', tender_id:tender.id,
    company_id:company.id, as_of:asOf, title:tender.title, issuer:tender.issuer,
    deadline:tender.deadline, status:'draft_requires_human_review',
    study:{assessment:study.assessment,entry_decision:study.entry_decision,
      deadline_status:study.deadline_status, flags:study.flags,
      documents:study.documents, study_checklist:study.study_checklist,
      needs_interpretation:study.needs_interpretation},
    part_four:{kind:'boq_data_preview_not_official_document',rows,
      unit:'IQD',pricing_completeness:cost?.completeness ?? 'incomplete',
      estimated_bid_total:cost?.estimated_bid_total ?? null,
      pricing_breakdown:cost?.breakdown ?? null},
    verified_file_digests:files, missing_inputs:uniq(missing), risk_codes:flags,
    ai_escalation_candidates:study.needs_interpretation.map(r => ({
      reason:r.reason,source:r.source??null,requires_authorized_model_call:true
    })),
    factory_handoff:{
      status:'not_authorized', numbered:false, printed:false,
      official_number:null, output_file_created:false,
      requires_exact_company_key:true, requires_entity_recipe_match:true,
      requires_document_template_review:true,
      requires_server_side_approval:true
    },
    paid_model_calls:0, paid_model_tokens:0,
  };
}
