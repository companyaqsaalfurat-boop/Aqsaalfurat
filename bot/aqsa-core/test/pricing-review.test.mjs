import test from 'node:test';
import assert from 'node:assert/strict';
import {createOwnerCorrectionService} from '../src/pricing/review/history.mjs';
import {reviewPriceDistribution,auditPricingDecision,validateObservationMetadata}
  from '../src/pricing/review/rules.mjs';

const item={boq_id:'SYNTH-BOQ-1',class:'electrical',spec:'Synthetic spec',
  brand:'SYNTH',model:'A',size:'10 mm',unit:'piece',scope_type:'supply',governorate:'Kirkuk'};
const baseDecision={
  boq_id:'SYNTH-BOQ-1',selected_evidence_ids:['SYNTH-PRICE-1'],
  low_iqd:'100',point_iqd:'100',high_iqd:'100',confidence_level:'low_confidence',
  review_status:'requires_review',reason_codes:['single_source'],
};
function store() {
  const records=new Map([['SYNTH-BOQ-1',{
    version:0,decision:structuredClone(baseDecision),events:[],
  }]]);
  return {
    records,
    load:async ({boq_id})=>structuredClone(records.get(boq_id)),
    appendIfVersion:async ({boq_id,expected_version,entry,next_decision})=>{
      const r=records.get(boq_id);
      if(!r||r.version!==expected_version)return false;
      records.set(boq_id,{version:entry.version,decision:structuredClone(next_decision),
        events:[...r.events,structuredClone(entry)]});
      return true;
    },
  };
}
const request=(overrides={})=>({
  boq_id:'SYNTH-BOQ-1',expected_version:0,event_id:'evt-synthetic-1',
  reviewer_id:'owner001',review_date:'2026-11-05',
  reason:'Synthetic documented correction for regression test',
  correction:{low_iqd:'80',point_iqd:'90',high_iqd:'100',
    supporting_evidence_ids:['SYNTH-SOURCE-1']},
  ...overrides,
});
function make(s,auth=async()=>true,evidence=async()=>true) {
  return createOwnerCorrectionService({
    load:s.load,appendIfVersion:s.appendIfVersion,authorize:auth,verifySupportingEvidence:evidence,clock:()=>new Date('2026-11-10T10:00:00Z'),
  });
}
test('T12 owner correction creates new version, preserves immutable before/after and reason',async()=>{
  const s=store(); const correct=make(s);
  const r=await correct(request());
  assert.equal(r.version,1);
  assert.equal(r.decision.point_iqd,'90');
  assert.equal(r.decision.confidence_level,'low_confidence');
  assert.equal(r.decision.review_status,'requires_review');
  assert.equal(s.records.get('SYNTH-BOQ-1').events[0].before.point_iqd,'100');
  assert.equal(s.records.get('SYNTH-BOQ-1').events[0].after.point_iqd,'90');
  assert.equal(s.records.get('SYNTH-BOQ-1').events[0].review_date,'2026-11-05');
  assert.equal(s.records.get('SYNTH-BOQ-1').events[0].reason,
    'Synthetic documented correction for regression test');
  const revision=await correct(request({
    event_id:'evt-synthetic-2',expected_version:1,review_date:'2026-11-06',
    correction:{low_iqd:'75',point_iqd:'80',high_iqd:'90',
      supporting_evidence_ids:['SYNTH-SOURCE-2']},
  }));
  assert.equal(revision.version,2);
  assert.equal(s.records.get('SYNTH-BOQ-1').events.length,2);
  assert.equal(s.records.get('SYNTH-BOQ-1').events[0].after.point_iqd,'90');
});
test('P5 authorization is mandatory and rejection leaves history untouched',async()=>{
  const s=store(),correct=make(s,async()=>false);
  await assert.rejects(correct(request()),/price_review_permission_denied/);
  assert.equal(s.records.get('SYNTH-BOQ-1').version,0);
});
test('P5 evidence verification callback must accept correction',async()=>{
  const s=store(),correct=make(s,async()=>true,async()=>false);
  await assert.rejects(correct(request()),/correction_evidence_not_verified/);
  assert.equal(s.records.get('SYNTH-BOQ-1').events.length,0);
});
test('P5 stale versions, replayed events and conflicting atomic commit fail closed',async()=>{
  const s=store(),correct=make(s);
  await correct(request());
  await assert.rejects(correct(request()),/stale_review_version/);
  await assert.rejects(correct(request({expected_version:1})),/duplicate_correction_event/);
  const failure=createOwnerCorrectionService({
    load:s.load,appendIfVersion:async()=>false,authorize:async()=>true,
    verifySupportingEvidence:async()=>true,clock:()=>new Date('2026-11-10T10:00:00Z'),
  });
  await assert.rejects(failure(request({expected_version:1,event_id:'new-event'})),
    /review_version_conflict/);
});
test('P5 cannot silently accept partial price range, false money or missing evidence',async()=>{
  const s=store(),correct=make(s);
  for(const correction of [
    {low_iqd:'1',point_iqd:null,high_iqd:'3',supporting_evidence_ids:['X']},
    {low_iqd:'0',point_iqd:'2',high_iqd:'3',supporting_evidence_ids:['X']},
    {low_iqd:'4',point_iqd:'2',high_iqd:'3',supporting_evidence_ids:['X']},
    {low_iqd:'1',point_iqd:'2',high_iqd:'3',supporting_evidence_ids:[]},
    {low_iqd:'1',point_iqd:'2.5',high_iqd:'3',supporting_evidence_ids:['X']},
  ])await assert.rejects(correct(request({correction})));
  assert.equal(s.records.get('SYNTH-BOQ-1').version,0);
});
test('P5 correction date cannot go backwards',async()=>{
  const s=store(),correct=make(s);
  await correct(request());
  await assert.rejects(correct(request({expected_version:1,event_id:'new-event',
    review_date:'2026-11-01'})),/correction_date_out_of_order/);
});
test('T07 deterministic outlier median boundaries include equality',()=>{
  const candidates=[{id:'A',source_id:'a',version:1,value:100n},
    {id:'B',source_id:'b',version:1,value:100n},
    {id:'C',source_id:'c',version:1,value:200n}];
  const r=reviewPriceDistribution(candidates);
  assert.deepEqual(r.outlier_evidence_ids,['C']);
  const low=reviewPriceDistribution([{id:'A',source_id:'a',version:1,value:100n},
    {id:'B',source_id:'b',version:1,value:200n},
    {id:'C',source_id:'c',version:1,value:200n}]);
  assert.deepEqual(low.outlier_evidence_ids,['A']);
});
test('T11 dated, old and unverifiable sources never silently elevate trust',()=>{
  const check=validateObservationMetadata({
    id:'src',source_id:'owner',version:1,is_estimate:false,status:'verified',
    reviewed_at:'2025-01-02',observed_at:'2025-01-01',
  },'2026-11-05');
  assert.ok(check.reason_codes.includes('stale_observation'));
  assert.equal(check.stale,true);
  assert.equal(validateObservationMetadata({
    id:'x',source_id:'x',version:1,is_estimate:true,status:'verified',
    observed_at:'2026-11-01',reviewed_at:'2026-11-02',
  },'2026-11-05').source_usable,false);
});
test('P5 independent audit rejects automatic verified decisions and unsupported evidence',()=>{
  const decision={...baseDecision,confidence_level:'verified'};
  const idx={'SYNTH-PRICE-1':{
    id:'SYNTH-PRICE-1',source_id:'SYNTH-A',version:1,is_estimate:false,
    status:'verified',observed_at:'2026-11-01',reviewed_at:'2026-11-02',
    class:'electrical',spec:'Synthetic spec',brand:'SYNTH',model:'A',
    size:'10 mm',price_unit:'piece',scope_type:'supply',geography:'Kirkuk',
    currency:'IQD',amount:'100',
  }};
  const r=auditPricingDecision(decision,idx,'2026-11-05',item);
  assert.equal(r.valid,false);
  assert.ok(r.reason_codes.includes('automatic_verification_forbidden'));
  assert.equal(auditPricingDecision({...baseDecision,selected_evidence_ids:['NO-SUCH']},
    idx,'2026-11-05',item).valid,false);
});
test('P5 independent audit catches source mis-specification and misleading unit totals',()=>{
  const evidence={id:'SYNTH-PRICE-1',source_id:'S1',version:1,is_estimate:false,
    status:'verified',observed_at:'2026-11-01',reviewed_at:'2026-11-02',
    class:'electrical',spec:'Synthetic spec',brand:'SYNTH',model:'A',size:'10 mm',
    price_unit:'piece',scope_type:'supply',geography:'Kirkuk',currency:'IQD',amount:'100'};
  const index={'SYNTH-PRICE-1':evidence};
  assert.equal(auditPricingDecision(baseDecision,index,'2026-11-05',item).valid,true);
  const mismatched=auditPricingDecision(baseDecision,index,'2026-11-05',
    {...item,model:'UNRELATED'});
  assert.ok(mismatched.reason_codes.includes('technical_mismatch'));
  const spoofed=auditPricingDecision({...baseDecision,point_iqd:'999'},index,'2026-11-05',item);
  assert.ok(spoofed.reason_codes.includes('price_does_not_match_evidence'));
});
test('P5 future-dated owner corrections are blocked',async()=>{
  const s=store(),correct=make(s);
  await assert.rejects(correct(request({review_date:'2026-11-11'})),/future_owner_correction/);
});
