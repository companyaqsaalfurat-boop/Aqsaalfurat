import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileTenderEvidence} from '../bot/aqsa-core/src/tenders/source-evidence.mjs';
const sha='a'.repeat(64);
function fixture(candidates) {
 const review={schema_version:1,kind:'suhail_tender_compiler_review',
 status:'draft_requires_human_review',part_four:{rows:[
  {boq_id:'BOQ-1',material_id:'MAT-1',description:'كيبل',unit:'متر',quantity:'12.5'}]},
 missing_inputs:['boq_page_level_evidence'],
 verified_file_digests:[{ref:'DOC',sha256:sha,bytes:100,integrity:'sha256_verified_locally'}],
 factory_handoff:{status:'not_authorized'}};
 const evidence={schema_version:2,kind:'suhail_local_source_evidence',
 documents:[{ref:'DOC',sha256:sha,bytes:100,integrity_checked:true,format:'xlsx',
 warnings:[],boq_candidates:candidates.map((r,i)=>({ref:'DOC',
 locator:'sheet:row:'+i,item_code:'BOQ-'+(i+1),description:'كيبل',
 quantity:'12.5',unit:'متر',method:'structured_table_candidate',
 review_status:'unverified_extraction',...r}))}]};
 return {review,evidence};
}
test('AQ01 source BOQ-2 missing from internal review blocks word handoff',()=>{
 const out=reconcileTenderEvidence(fixture([{},{}]));
 assert.equal(out.source_reconciliation.matched_rows,1);
 assert.equal(out.source_reconciliation.source_rows,2);
 assert.equal(out.source_reconciliation.extra_rows,1);
 assert.equal(out.source_reconciliation.differences[0].reason,'source_row_not_in_stage1');
 assert.ok(out.missing_inputs.includes('boq_page_level_evidence'));
});
test('AQ02 exact source and contradictory duplicate must not silently pass',()=>{
 const x=fixture([{}, {item_code:'BOQ-1',quantity:'999'}]);
 const out=reconcileTenderEvidence(x);
 assert.equal(out.source_reconciliation.matched_rows,0);
 assert.equal(out.source_reconciliation.differences[0].reason,'document_boq_conflict');
 assert.equal(out.part_four.rows[0].document_page_ref,null);
});
test('unresolved OCR extraction warnings must block final doc',()=>{
 const x=fixture([{}]);x.evidence.documents[0].warnings=['requires_ocr'];
 const out=reconcileTenderEvidence(x);
 assert.ok(out.source_reconciliation.differences.some(x=>x.reason==='source_extraction_warnings_require_review'));
 assert.ok(out.missing_inputs.includes('boq_page_level_evidence'));
});
