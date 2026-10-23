/**
 * Stage 2: reconcile locally extracted untrusted BOQ candidates with an
 * already validated Stage 1 review. This module NEVER authorizes printing,
 * publishing, bidding, pricing, or external API calls.
 *
 * Precondition: the caller MUST verify source bytes from disk against the
 * manifest digest. The Stage 2 offline CLI enforces this precondition.
 */
import {ensure, plain} from '../shared.mjs';

const SHA = /^[a-f0-9]{64}$/i;
const ID = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}$/;
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹';
const EN_DIGITS = '01234567890123456789';
function normalize(value) {
  return String(value ?? '').normalize('NFKC')
    .replace(/[٠-٩۰-۹]/g, digit => EN_DIGITS[AR_DIGITS.indexOf(digit)])
    .replace(/[أإآ]/g,'ا').replace(/ى/g,'ي')
    .replace(/\s+/g,' ').trim().toLocaleLowerCase('en');
}
function qty(value) {
  const s = normalize(value);
  ensure(/^\d{1,12}(?:\.\d{1,12})?$/.test(s), 'invalid_source_quantity');
  const [whole, dec=''] = s.split('.');
  return String(BigInt(whole)) + (dec.replace(/0+$/,'') ? '.' + dec.replace(/0+$/,'') : '');
}
const goodString = (x,max) => typeof x==='string' && x.length>0 && x.length<=max && !/[\x00-\x1f]/.test(x);

export function reconcileTenderEvidence({review, evidence}) {
  ensure(plain(review) && review.kind==='suhail_tender_compiler_review' &&
    review.schema_version===1 && review.status==='draft_requires_human_review',
    'invalid_stage1_review');
  ensure(plain(review.part_four) && Array.isArray(review.part_four.rows) &&
    review.part_four.rows.length<=5000,'invalid_stage1_rows');
  ensure(Array.isArray(review.verified_file_digests),'invalid_stage1_file_proofs');
  ensure(plain(evidence) && evidence.kind==='suhail_local_source_evidence' &&
    evidence.schema_version===2 && Array.isArray(evidence.documents) &&
    evidence.documents.length<=20, 'invalid_evidence_manifest');

  const trusted = new Map();
  for (const file of review.verified_file_digests) {
    ensure(plain(file) && ID.test(file.ref) && SHA.test(file.sha256) &&
      Number.isSafeInteger(file.bytes) && file.bytes>0 &&
      file.integrity==='sha256_verified_locally','unverified_stage1_file');
    ensure(!trusted.has(file.ref),'duplicate_stage1_file');
    trusted.set(file.ref,file);
  }
  const sources=[], refs=new Set(), allCandidates=[];
  for (const doc of evidence.documents) {
    ensure(plain(doc) && ID.test(doc.ref) && SHA.test(doc.sha256) &&
      Number.isSafeInteger(doc.bytes) && doc.bytes>0 &&
      doc.integrity_checked===true && !refs.has(doc.ref),
      'invalid_extracted_document');
    refs.add(doc.ref);
    const original = trusted.get(doc.ref);
    ensure(original && original.sha256===doc.sha256.toLowerCase() &&
      original.bytes===doc.bytes, 'extracted_document_hash_mismatch');
    ensure(['xlsx','docx','pdf'].includes(doc.format) &&
      Array.isArray(doc.boq_candidates) && doc.boq_candidates.length<=1500 &&
      Array.isArray(doc.warnings) && doc.warnings.length<=100,
      'invalid_extraction_fields');
    for (const candidate of doc.boq_candidates) {
      ensure(plain(candidate) && candidate.ref===doc.ref &&
        candidate.method==='structured_table_candidate' &&
        candidate.review_status==='unverified_extraction' &&
        goodString(candidate.locator,200) && goodString(candidate.description,400) &&
        goodString(candidate.unit,40) &&
        (candidate.item_code===null || goodString(candidate.item_code,120)),
      'invalid_boq_candidate');
      const canonicalQty = qty(candidate.quantity);
      allCandidates.push({
        ref:doc.ref, locator:candidate.locator, item_code:candidate.item_code,
        description:normalize(candidate.description),
        unit:normalize(candidate.unit), quantity:canonicalQty,
        sha256:doc.sha256.toLowerCase(),
      });
      ensure(allCandidates.length<=5000,'too_many_candidates');
    }
    sources.push({ref:doc.ref,sha256:doc.sha256.toLowerCase(),bytes:doc.bytes,
      format:doc.format,candidates:doc.boq_candidates.length,
      warnings:doc.warnings, authenticity:'not_established'});
  }
  const results=[], errors=[], claimed=new Set();
  // Bidirectional reconciliation: every extracted BOQ candidate must be classified.
  // Any competing record (even one that differs in quantity) blocks the draft.
  for(const row of review.part_four.rows) {
    ensure(plain(row) && goodString(row.boq_id,120) &&
      goodString(row.description,400) && goodString(row.unit,40),
      'invalid_stage1_row');
    const wantedDescription=normalize(row.description);
    const wantedUnit=normalize(row.unit);
    const wantedQty=qty(row.quantity);
    const candidateIndices=[];
    for(let i=0;i<allCandidates.length;i++){
      const c=allCandidates[i];
      const code=c.item_code && (normalize(c.item_code)===normalize(row.boq_id) ||
        normalize(c.item_code)===normalize(row.material_id));
      const unlabeled=!c.item_code && c.description===wantedDescription;
      if(code || unlabeled) candidateIndices.push(i);
    }
    const linked=candidateIndices.map(i=>allCandidates[i]);
    for(const i of candidateIndices) claimed.add(i);
    const exact=linked.filter(c=>c.description===wantedDescription &&
      c.unit===wantedUnit && c.quantity===wantedQty);
    const unique=linked.length===1 && exact.length===1;
    const conflict=linked.length>0 && exact.length!==linked.length;
    const reason=conflict?'document_boq_conflict':
      linked.length>1?'ambiguous_document_boq_row':'missing_document_boq_match';
    if(!unique) errors.push({boq_id:row.boq_id,reason,
      source_refs:linked.map(c=>`${c.ref}#${c.locator}`)});
    const match=unique?exact[0]:null;
    results.push({
      ...row,document_page_ref:match?`${match.ref}#${match.locator}`:null,
      source_file_sha256:match?match.sha256:null,
      source_match_status:match?'exact_candidate_needs_human_review':
        conflict?'conflict_needs_human_review':
        linked.length>1?'ambiguous_needs_human_review':'missing_needs_human_review',
      review_needed:true,
    });
  }
  for(let i=0;i<allCandidates.length;i++){
    if(!claimed.has(i)){
      const c=allCandidates[i];
      errors.push({boq_id:c.item_code||null,reason:'source_row_not_in_stage1',
        source_ref:`${c.ref}#${c.locator}`});
    }
  }
  for(const source of sources){
    if(source.warnings.length) errors.push({
      reason:'source_extraction_warnings_require_review',source_ref:source.ref,
      warning_count:source.warnings.length});
  }
  // Only source-documented EXACT matches are inserted. Never change numbers,
  // approvals, pricing, document output, or the original untrusted status.
  const originalMissing=(review.missing_inputs??[]).filter(x=>x!=='boq_page_level_evidence');
  const missing=errors.length ?
    [...new Set([...originalMissing,'boq_page_level_evidence'])] : originalMissing;
  return {
    ...review, schema_version:2, kind:'suhail_tender_compiler_evidence_review',
    status:'draft_requires_human_review',
    part_four:{...review.part_four,rows:results,
      source_matching:'exact_candidates_only_unverified'},
    missing_inputs:missing,
    source_evidence:sources,
    source_reconciliation: {
      matched_rows:results.filter(x=>x.document_page_ref).length,
      total_rows:results.length,
      source_rows:allCandidates.length,
      mapped_rows:claimed.size,
      extra_rows:allCandidates.length-claimed.size,
      missing_rows:results.filter(x=>!x.document_page_ref).length,
      differences:errors,
      source_authenticity:'not_established',
      needs_human_review:true,
    },
    factory_handoff:{...review.factory_handoff,status:'not_authorized',
      numbered:false,printed:false,official_number:null,output_file_created:false},
    paid_model_calls:0,paid_model_tokens:0,
  };
}
