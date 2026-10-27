import test from 'node:test';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {readFileSync, mkdtempSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {compileTenderReview} from '../bot/aqsa-core/src/tenders/compiler.mjs';

const f=JSON.parse(readFileSync(new URL('../bot/aqsa-core/fixtures/synthetic-data.json',import.meta.url)));
const base=()=>({
  tender:structuredClone(f.tenders[0]),company:structuredClone(f.companies[0]),
  prices:structuredClone(f.prices),costInputs:structuredClone(f.cost_inputs[0]),asOf:'2026-10-20'
});

test('compiler creates deterministic BOQ review without models, official numbers or printing',()=>{
  const r=compileTenderReview(base());
  assert.equal(r.paid_model_calls,0);
  assert.equal(r.paid_model_tokens,0);
  assert.equal(r.part_four.rows.length,2);
  assert.equal(r.part_four.rows[0].unit_price_iqd,'32000.25');
  assert.equal(r.part_four.rows[0].calculated_line_total_iqd,'400003');
  assert.equal(r.part_four.estimated_bid_total,'1716003');
  assert.equal(r.factory_handoff.official_number,null);
  assert.equal(r.factory_handoff.printed,false);
  assert.equal(r.factory_handoff.status,'not_authorized');
  assert.ok(r.missing_inputs.includes('original_document_integrity'));
  assert.ok(r.study.needs_interpretation.length>0);
  assert.deepEqual(r,compileTenderReview(base()),'deterministic output');
});
test('missing price stays missing, never becomes zero',()=>{
  const x=base(); delete x.costInputs.selected_price_ids['BOQ-2'];
  const r=compileTenderReview(x);
  assert.equal(r.part_four.estimated_bid_total,null);
  assert.equal(r.part_four.rows[1].unit_price_iqd,null);
  assert.ok(r.missing_inputs.includes('selected_price:BOQ-2'));
});
test('BOQ with incompatible price unit does not mislabel unit price',()=>{
  const x=base(); x.costInputs.selected_price_ids['BOQ-1']='PRICE-2';
  x.costInputs.exchange_rates=[{from:'USD',to:'IQD',rate:'1300',as_of:'2026-10-20',
    provenance:f.tenders[0].provenance}];
  const r=compileTenderReview(x);
  assert.equal(r.part_four.rows[0].unit_price_iqd,null);
  assert.equal(r.part_four.rows[0].review_needed,true);
});
test('refuses company crossover and duplicated BOQ rows',()=>{
  const x=base(); x.company=f.companies[1];
  assert.throws(()=>compileTenderReview(x),/company_scope_mismatch/);
  const y=base(); y.tender.boq.push({...y.tender.boq[0]});
  assert.throws(()=>compileTenderReview(y),/duplicate_boq_id/);
});
test('cannot forge verified file digest via direct untrusted declaration',()=>{
  const x=base();
  x.verifiedDocuments=[{ref:'D1',sha256:'0'.repeat(64),bytes:40,integrity_checked:false}];
  assert.throws(()=>compileTenderReview(x),/document_integrity_not_checked/);
});
test('CLI hashes local files, rejects mismatch, does not overwrite output',()=>{
  const folder=mkdtempSync(path.join(tmpdir(),'suhail-compiler-'));
  try {
    const bytes=Buffer.from('SYNTHETIC TEST DOC — NOT REAL PROCUREMENT','utf8');
    writeFileSync(path.join(folder,'doc.txt'),bytes);
    const sha256=createHash('sha256').update(bytes).digest('hex');
    const x=base();
    const payload={...x,as_of:x.asOf,cost_inputs:x.costInputs,
      source_files:[{ref:'TEST-DOC',path:'doc.txt',expected_sha256:sha256}]};
    delete payload.asOf;delete payload.costInputs;
    writeFileSync(path.join(folder,'input.json'),JSON.stringify(payload));
    const call=()=>spawnSync(process.execPath,['scripts/suhail_tender_compile.mjs',
      '--input',path.join(folder,'input.json'),'--output',path.join(folder,'review.json')],
      {cwd:fileURLToPath(new URL('..',import.meta.url)),encoding:'utf8'});
    const ok=call();
    assert.equal(ok.status,0,ok.stderr);
    const output=JSON.parse(readFileSync(path.join(folder,'review.json')));
    assert.equal(output.verified_file_digests[0].sha256,sha256);
    assert.equal(output.verified_file_digests[0].authenticity,'not_established');
    assert.equal(output.factory_handoff.output_file_created,false);
    assert.equal(call().status,1,'must not overwrite review');
    payload.source_files[0].expected_sha256='f'.repeat(64);
    writeFileSync(path.join(folder,'input.json'),JSON.stringify(payload));
    rmSync(path.join(folder,'review.json'));
    const mismatch=call();
    assert.equal(mismatch.status,1);
    assert.match(mismatch.stderr,/document_digest_mismatch/);
  } finally {rmSync(folder,{force:true,recursive:true});}
});
test('malicious source path outside input folder rejected',()=>{
  const folder=mkdtempSync(path.join(tmpdir(),'suhail-compiler-'));
  try {
    const x=base(),payload={...x,as_of:x.asOf,cost_inputs:x.costInputs,
      source_files:[{ref:'ESCAPE',path:'../private.txt'}]};
    writeFileSync(path.join(folder,'input.json'),JSON.stringify(payload));
    const r=spawnSync(process.execPath,['scripts/suhail_tender_compile.mjs','--input',
      path.join(folder,'input.json'),'--output',path.join(folder,'review.json')],
      {cwd:fileURLToPath(new URL('..',import.meta.url)),encoding:'utf8'});
    assert.equal(r.status,1);assert.match(r.stderr,/invalid_source_ref_or_path/);
  } finally {rmSync(folder,{force:true,recursive:true});}
});
