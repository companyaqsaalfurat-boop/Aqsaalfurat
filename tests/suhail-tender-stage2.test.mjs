import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileTenderEvidence} from '../bot/aqsa-core/src/tenders/source-evidence.mjs';
import {compileTenderReview} from '../bot/aqsa-core/src/tenders/compiler.mjs';
import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';

const hash='a'.repeat(64);
function input(candidates=[], opts={}) {
  const row={boq_id:'BOQ-1',material_id:'MAT-1',
    description:'سلك نحاس 10 ملم',quantity:'12.500',unit:'kg',
    unit_price_iqd:null,document_page_ref:null,review_needed:true};
  const review={schema_version:1,kind:'suhail_tender_compiler_review',
    status:'draft_requires_human_review',company_id:'CO',tender_id:'TEN',
    part_four:{rows:[row]},missing_inputs:['boq_page_level_evidence'],
    verified_file_digests:[{ref:'DOC-01',sha256:hash,bytes:100,integrity:'sha256_verified_locally'}],
    factory_handoff:{status:'not_authorized',printed:false,numbered:false}};
  const evidence={schema_version:2,kind:'suhail_local_source_evidence',
    documents:[{ref:'DOC-01',sha256:opts.sha??hash,bytes:100,integrity_checked:true,
      format:'xlsx',boq_candidates:candidates,warnings:[]}]};
  return {review,evidence};
}
function candidate(override={}) {
  return {ref:'DOC-01',locator:'xlsx:sheet:مواد:row:3',item_code:'BOQ-1',
    description:'سلك نحاس 10 ملم',quantity:'12.5',unit:'kg',
    method:'structured_table_candidate',review_status:'unverified_extraction',...override};
}
test('exact row carries SHA-bound location but remains unapproved',()=>{
  const out=reconcileTenderEvidence(input([candidate()]));
  assert.equal(out.source_reconciliation.matched_rows,1);
  assert.equal(out.part_four.rows[0].document_page_ref,'DOC-01#xlsx:sheet:مواد:row:3');
  assert.equal(out.part_four.rows[0].source_match_status,'exact_candidate_needs_human_review');
  assert.equal(out.part_four.rows[0].unit_price_iqd,null);
  assert.equal(out.factory_handoff.status,'not_authorized');
  assert.equal(out.factory_handoff.printed,false);
  assert.equal(out.status,'draft_requires_human_review');
  assert.equal(out.paid_model_tokens,0);
});
test('changed quantity or unit never gets a source reference',()=>{
  for(const change of [{quantity:'13'},{unit:'tonne'},{description:'غير مطابق'}]){
    const out=reconcileTenderEvidence(input([candidate(change)]));
    assert.equal(out.part_four.rows[0].document_page_ref,null);
    assert.equal(out.source_reconciliation.differences[0].reason,'document_boq_conflict');
  }
});
test('duplicate matching candidate produces ambiguity instead of auto-selecting',()=>{
  const out=reconcileTenderEvidence(input([candidate(),candidate({locator:'xlsx:sheet:مواد:row:9'})]));
  assert.equal(out.source_reconciliation.matched_rows,0);
  assert.equal(out.source_reconciliation.differences[0].reason,'ambiguous_document_boq_row');
});
test('ref, digest, document size and schema are mandatory',()=>{
  assert.throws(()=>reconcileTenderEvidence(input([candidate()],{sha:'b'.repeat(64)})),/extracted_document_hash_mismatch/);
  const x=input([candidate()]); x.evidence.documents[0].bytes=101;
  assert.throws(()=>reconcileTenderEvidence(x),/extracted_document_hash_mismatch/);
  const y=input([candidate()]);y.evidence.documents[0].boq_candidates[0].method='llm';
  assert.throws(()=>reconcileTenderEvidence(y),/invalid_boq_candidate/);
});
test('unlabeled source rows must match exact text, unit and quantity',()=>{
  const out=reconcileTenderEvidence(input([candidate({item_code:null})]));
  assert.equal(out.source_reconciliation.matched_rows,1);
  const changed=reconcileTenderEvidence(input([candidate({item_code:null,description:'نحاس مختلف'})]));
  assert.equal(changed.source_reconciliation.matched_rows,0);
});
test('no document match retains missing evidence warning',()=>{
  const out=reconcileTenderEvidence(input([]));
  assert.deepEqual(out.missing_inputs,['boq_page_level_evidence']);
  assert.equal(out.source_reconciliation.needs_human_review,true);
});

test('offline binder rejects changed source bytes and edited Stage 1 review',async()=>{
  const folder=await mkdtemp(path.join(tmpdir(),'suhail-evidence-'));
  try {
    const data=JSON.parse(await readFile(
      new URL('../examples/suhail_tender_compiler_DEMO_ONLY.json',import.meta.url),'utf8'));
    const file=path.join(folder,'source.xlsx'), bytes=Buffer.from('synthetic only data');
    await writeFile(file,bytes);
    const digest=createHash('sha256').update(bytes).digest('hex');
    data.source_files=[{ref:'DOC-01',path:'source.xlsx'}];
    const verified=[{ref:'DOC-01',sha256:digest,bytes:bytes.length,integrity_checked:true}];
    const review=compileTenderReview({tender:data.tender,company:data.company,
      prices:data.prices,costInputs:data.cost_inputs,asOf:data.as_of,
      verifiedDocuments:verified});
    const evidence={schema_version:2,kind:'suhail_local_source_evidence',
      documents:[{ref:'DOC-01',sha256:digest,bytes:bytes.length,
        integrity_checked:true,format:'xlsx',boq_candidates:[],warnings:[]}]};
    const input=path.join(folder,'input.json'),rv=path.join(folder,'review.json'),
      ev=path.join(folder,'evidence.json'),out=path.join(folder,'bound.json');
    await writeFile(input,JSON.stringify(data));
    await writeFile(rv,JSON.stringify(review));
    await writeFile(ev,JSON.stringify(evidence));
    const runBind=(dest)=>spawnSync(process.execPath,[
      'scripts/suhail_tender_bind_evidence.mjs',
      '--input',input,'--review',rv,'--evidence',ev,'--output',dest
    ],{cwd:new URL('../',import.meta.url),encoding:'utf8'});
    assert.equal(runBind(out).status,0);
    await writeFile(file,Buffer.from('different source'));
    assert.match(runBind(path.join(folder,'a.json')).stderr,/file_proof_mismatch/);
    await writeFile(file,bytes);
    review.part_four.rows[0].quantity='99.000000000';
    await writeFile(rv,JSON.stringify(review));
    assert.match(runBind(path.join(folder,'b.json')).stderr,/stage1_review_changed_since_compilation/);
  } finally {await rm(folder,{recursive:true,force:true});}
});
