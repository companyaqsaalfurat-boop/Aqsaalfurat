import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, readFile, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createPriceLedger,createFileLedgerStore,createMemoryLedgerStore} from '../src/pricing/ledger/index.mjs';
import {assertNotLegacyMarketEvidence,describeLegacyDistribution} from '../src/pricing/legacy/guard.mjs';

const TODAY='2026-11-05';
const reviewer={id:'test_reviewer'};
const writer={id:'test_writer'};
const guest={id:'test_guest'};
const allow=(actor,operation)=>{
  if(actor.id===reviewer.id) return true;
  if(actor.id===writer.id) return operation!=='review_observation';
  return false;
};
const ledger=(store=createMemoryLedgerStore())=>createPriceLedger({
  store,authorize:allow,clock:()=>new Date(`${TODAY}T12:00:00Z`),
});
const source=(id='source_a',kind='owner_note')=>({
  id,title:'TEST ONLY: synthetic scenario reference',kind,
  evidence:{kind:kind==='synthetic_fixture'?'synthetic_fixture':'note',
    reference:'TEST_FIXTURE_RECORD_ONLY'},
});
const sample=(changes={})=>({
  id:'test_price_1',boq_id_or_catalog_id:'fixture_catalog_item',
  amount:'1000',currency:'IQD',price_unit:'pcs',
  source_id:'source_a',source_version:'2026-11-05.v1',
  price_kind:'supply',geography:'TEST_LOCATION',
  observed_at:'2026-11-04',reviewed_at:null,reviewed_by:null,
  specification:'TEST synthetic electrical item, size and model intentionally not real',
  specification_match:'unknown',
  condition_flags:['price_estimated'],is_estimate:true,validation_status:'estimate',
  status:'draft',evidence:{kind:'note',reference:'TEST_NOTE_NOT_MARKET'},
  note:'This value exists only for deterministic tests',
  ...changes,
});
async function registered(l=ledger(), record=source()) {
  await l.registerSource(writer,record);
  return l;
}
async function rejectsCode(promise,code) {
  await assert.rejects(promise,e=>e.code===code,code);
}

test('T01: target bid amount cannot influence a P unit observation',async()=>{
  const l=await registered();
  const totalA=100000, totalB=900000; // unrelated synthetic targets, not inputs to P1
  assert.notEqual(totalA,totalB);
  await l.addObservation(writer,sample());
  const before=await l.getObservation(writer,'test_price_1');
  const after=await l.getObservation(writer,'test_price_1');
  assert.equal(before.amount,after.amount);
  assert.equal(after.amount,'1000');
  await rejectsCode(l.addObservation(writer,sample({
    id:'other',source_version:'2026-11-05.v2',target_bid_total:totalB
  })),'invalid_observation_field');
  assert.equal((await l.searchObservations(writer)).length,1);
});

test('T02: owner note is not automatically a market quote or broadly matched',async()=>{
  const l=await registered();
  await l.addObservation(writer,sample({
    amount:'23000',boq_id_or_catalog_id:'transformer_lug_specific',
    note:'23,000 IQD is only a scoped owner observation, not a general market price',
  }));
  assert.equal((await l.searchObservations(writer,{boq_id_or_catalog_id:'another_item'})).length,0);
  assert.equal((await l.getObservation(writer,'test_price_1')).validation_status,'estimate');
  await rejectsCode(l.addObservation(writer,sample({
    id:'test_price_2',boq_id_or_catalog_id:'other_fixture',source_version:'2026-11-05.v2',
    amount:'142850',source_id:'lmd_reference_prices.json'
  })),'legacy_price_not_market_evidence');
  assertNotLegacyMarketEvidence({source_id:'source_a'});
});

test('T09: source/version/item is idempotent, conflicting price is rejected',async()=>{
  const l=await registered();
  const first=await l.addObservation(writer,sample());
  const second=await l.addObservation(writer,sample({id:'alternative_import_id'}));
  assert.equal(first.created,true);
  assert.equal(second.created,false);
  assert.equal(second.observation.id,'test_price_1');
  await rejectsCode(l.addObservation(writer,sample({
    id:'test_price_2',amount:'1001'
  })),'source_revision_conflict');
  assert.equal((await l.searchObservations(writer)).length,1);
  assert.equal((await l.getAudit(reviewer)).length,2);
});

test('T12: revisions require reason, preserve history and append notes',async()=>{
  const l=await registered();
  await l.addObservation(writer,sample());
  await rejectsCode(l.reviseObservation(writer,'test_price_1',{amount:'2000'},
    {expectedVersion:1}),'invalid_change_reason');
  const edited=await l.reviseObservation(writer,'test_price_1',{amount:'2000',note:'Rechecked by owner'},
    {expectedVersion:1,reason:'Edited source observation with explicit reason'});
  assert.equal(edited.version,2);
  assert.equal(edited.status,'draft');
  assert.equal(edited.notes.length,2);
  const history=await l.getHistory(writer,'test_price_1');
  assert.deepEqual(history.map(v=>v.amount),['1000','2000']);
  assert.equal(history[0].notes.length,1);
  assert.equal(history[1].notes.length,2);
  await rejectsCode(l.reviseObservation(writer,'test_price_1',{amount:'3000'},
    {expectedVersion:1,reason:'stale update'}),'observation_version_conflict');
  const audit=await l.getAudit(reviewer);
  assert.equal(audit.at(-1).action,'observation_revised');
  assert.equal(audit.at(-1).reason,'Edited source observation with explicit reason');
  assert.match(audit.at(-1).hash,/^[a-f0-9]{64}$/);
});

test('T15: default deny and reviewer-only verification/approval',async()=>{
  const locked=createPriceLedger();
  await rejectsCode(locked.registerSource(writer,source()),'ledger_access_denied');
  const l=await registered();
  await rejectsCode(l.registerSource(guest,source('source_b')),'ledger_access_denied');
  await rejectsCode(l.getObservation(guest,'test_price_1'),'ledger_access_denied');
  await rejectsCode(l.addObservation(writer,sample({
    validation_status:'verified',is_estimate:false,reviewed_at:TODAY,
    reviewed_by:writer.id,evidence:{kind:'record',reference:'TEST_SCENARIO'}
  })),'ledger_access_denied');
  const testReviewRecord=sample({
    validation_status:'verified',is_estimate:false,reviewed_at:TODAY,
    reviewed_by:reviewer.id,specification_match:'exact',condition_flags:[],
    evidence:{kind:'record',reference:'TEST_REVIEW_BRANCH_ONLY'},
  });
  await l.addObservation(reviewer,testReviewRecord);
  await rejectsCode(l.approveForInternalUse(writer,'test_price_1',
    {expectedVersion:1,reason:'not authorized'}),'ledger_access_denied');
  const approved=await l.approveForInternalUse(reviewer,'test_price_1',
    {expectedVersion:1,reason:'TEST branch: internal use only'});
  assert.equal(approved.status,'approved_for_internal_use');
  await rejectsCode(l.approveForInternalUse(reviewer,'test_price_1',
    {expectedVersion:2,reason:'reapproval'}),'evidence_not_approvable');
  const changed=await l.reviseObservation(reviewer,'test_price_1',{note:'Reviewer revision'},
    {expectedVersion:2,reason:'Versioned update'});
  assert.equal(changed.status,'draft'); // editing revokes approval
});

test('JSON prototype identifiers are blocked on write and read',async()=>{
  const l=await registered();
  await rejectsCode(l.registerSource(writer,source('constructor')),'unsafe_identifier');
  await rejectsCode(l.addObservation(writer,sample({id:'toString'})),'unsafe_identifier');
  await rejectsCode(l.getObservation(writer,'constructor'),'unsafe_identifier');
  await rejectsCode(l.getSource(writer,'toString'),'unsafe_identifier');
});

test('verification cannot be smuggled through synthetic fixtures or weak evidence',async()=>{
  const l=await registered();
  await rejectsCode(l.addObservation(reviewer,sample({
    validation_status:'verified',is_estimate:false,reviewed_at:TODAY,
    reviewed_by:reviewer.id
  })),'unverifiable_source');
  await l.registerSource(writer,source('synth','synthetic_fixture'));
  await rejectsCode(l.addObservation(reviewer,sample({
    id:'synthetic_verified',source_id:'synth',source_version:'v1',
    validation_status:'verified',is_estimate:false,reviewed_at:TODAY,reviewed_by:reviewer.id,
    evidence:{kind:'record',reference:'NOT_REAL'}
  })),'unverifiable_source');
  const synthetic=sample({
    id:'test_synthetic',source_id:'synth',source_version:'v1',
    validation_status:'synthetic',is_estimate:false,evidence:{kind:'synthetic_fixture',reference:'TEST_ONLY'},
  });
  const result=await l.addObservation(writer,synthetic);
  assert.equal(result.observation.validation_status,'synthetic');
  await rejectsCode(l.approveForInternalUse(reviewer,'test_synthetic',
    {expectedVersion:1,reason:'never approved'}),'evidence_not_approvable');
});

test('foreign observations require landed-cost flags and cannot be auto-approved',async()=>{
  const l=await registered();
  await l.registerSource(writer,{id:'foreign_source',kind:'foreign_document',
    title:'TEST ONLY foreign case',evidence:{kind:'url',reference:'https://example.invalid/test-only'}});
  const foreign=sample({
    id:'foreign_item',source_id:'foreign_source',source_version:'v1',
    geography:'OTHER_COUNTRY',currency:'USD',
    condition_flags:['foreign','needs_local_landed_cost'],
  });
  await rejectsCode(l.addObservation(writer,{...foreign,condition_flags:[]}),
    'foreign_price_requires_landed_cost_flags');
  const result=await l.addObservation(writer,foreign);
  assert.deepEqual(result.observation.condition_flags,['foreign','needs_local_landed_cost']);
  assert.equal(result.observation.currency,'USD'); // no silent conversion to IQD
});

test('P0: legacy distribution is explicitly marked and rejected as market evidence',()=>{
  const result=describeLegacyDistribution([{id:'fixture_line'}],[777],777);
  assert.equal(result.pricing_status,'legacy_not_verified');
  assert.equal(result.market_price_eligible,false);
  assert.equal(result.lines[0].pricing_status,'legacy_not_verified');
  assert.throws(()=>assertNotLegacyMarketEvidence(result),e=>e.code==='legacy_price_not_market_evidence');
  assert.throws(()=>assertNotLegacyMarketEvidence({source:'bot/laptop/factory/lmd_tender.py'}),
    e=>e.code==='legacy_price_not_market_evidence');
});

test('P1: atomic local file persistence, reload search, audit and corruption detection',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'suhail-plan-p-ledger-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const filename=join(dir,'price-ledger.json');
  const l=await registered(ledger(createFileLedgerStore(filename)));
  await l.addObservation(writer,sample());
  await l.reviseObservation(writer,'test_price_1',{note:'Second note'},
    {expectedVersion:1,reason:'tested file persistence'});
  const raw=JSON.parse(await readFile(filename,'utf8'));
  assert.equal(raw.revision,3);
  const reloaded=ledger(createFileLedgerStore(filename));
  assert.equal((await reloaded.searchObservations(writer,{text:'electrical'})).length,1);
  assert.equal((await reloaded.getHistory(writer,'test_price_1')).length,2);
  assert.equal((await reloaded.getAudit(reviewer)).length,3);
  const another=ledger(createFileLedgerStore(filename));
  await reloaded.reviseObservation(writer,'test_price_1',{amount:'1010'},
    {expectedVersion:2,reason:'one writer'});
  await rejectsCode(another.reviseObservation(writer,'test_price_1',{amount:'1050'},
    {expectedVersion:2,reason:'stale writer'}),'observation_version_conflict');
  raw.observations.test_price_1[0].amount='999999'; // tampering cannot silently pass integrity check
  await writeFile(filename,JSON.stringify(raw),'utf8');
  await rejectsCode(reloaded.getObservation(writer,'test_price_1'),'ledger_storage_corrupt');
});
