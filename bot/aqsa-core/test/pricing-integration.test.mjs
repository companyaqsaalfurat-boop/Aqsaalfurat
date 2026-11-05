import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPlanPInternalPreview} from '../src/pricing/integration/preview.mjs';

const day='2026-11-05';
const review=()=>({
  kind:'suhail_tender_compiler_evidence_review',schema_version:2,
  tender_id:'SYNTH-T-1',status:'draft_requires_human_review',
  part_four:{rows:[{boq_id:'SYNTH-B-1',description:'Synthetic approved test cable',
    unit:'قطعة',quantity:'10',document_page_ref:'SYNTH-FILE#page:3',
    source_match_status:'exact_candidate_needs_human_review'}]},
});
const observation=(id,source_id,amount)=>({
  id,source_id,version:1,boq_id_or_catalog_id:'SYNTH-B-1',
  amount,currency:'IQD',price_unit:'piece',
  price_kind:'supplier_quote',geography:'كركوك',
  spec:'Synthetic approved test cable',
  class:'electrical',scope_type:'supply',
  observed_at:'2026-11-01',reviewed_at:'2026-11-03',
  status:'verified',is_estimate:false,condition_flags:[],
});
function data(overrides={}){
  return {
    env:{SUHAIL_PRICE_ENGINE_ENABLED:'1'},review:review(),governorate:'كركوك',
    metadata_by_boq_id:{'SYNTH-B-1':{class:'electrical',scope_type:'supply'}},
    reviewed_boq_ids:['SYNTH-B-1'],
    approved_observations_by_boq:{'SYNTH-B-1':[
      observation('SYNTH-E-1','SYNTH-S1','100'),
      observation('SYNTH-E-2','SYNTH-S2','120')]},
    evidence:[{id:'SYNTH-E-1',source_id:'SYNTH-S1',observed_at:'2026-11-01',status:'verified'},
      {id:'SYNTH-E-2',source_id:'SYNTH-S2',observed_at:'2026-11-01',status:'verified'}],
    policy:{version:'SYNTH-POLICY',source_id:'SYNTH-OWNER-DOC',
      categories:[{id:'cost-explicitly-not-required',required:false}]},
    margin_assumption:{mode:'markup_on_cost',rate_percent:'20',authority_id:'SYNTH-OWNER'},
    as_of:day,version:'SYNTH-v1',...overrides,
  };
}
test('Plan P internal preview refuses disabled feature flag',async()=>{
  await assert.rejects(buildPlanPInternalPreview(data({env:{}})),/price_engine_disabled/);
});
test('Plan P links P2 -> P4 -> P5 -> P6 and remains synthetic without official submission',async()=>{
  const r=await buildPlanPInternalPreview(data());
  assert.equal(r.financial_result.total_point_iqd,'1100');
  assert.equal(r.financial_result.bid_scenarios[1].bid_iqd,'1320');
  assert.equal(r.financial_result.release_status,'insufficient_evidence');
  assert.equal(r.financial_result.synthetic,true);
  assert.equal(r.official_document_allowed,false);
  assert.equal(r.can_submit,false);
  assert.equal(r.independent_audits[0].valid,true);
});
test('Plan P P3 candidates remain unverified and are never used to generate price',async()=>{
  const r=await buildPlanPInternalPreview(data({
    approved_observations_by_boq:{},
    search_prices: async() => ({observations:[observation('CANDIDATE','SRC','999999')]}),
  }));
  assert.equal(r.candidate_summary[0].candidate_count,1);
  assert.equal(r.financial_result.total_point_iqd,null);
  assert.equal(r.financial_result.bid_scenarios[1].bid_iqd,null);
  assert.equal(r.independent_audits[0].valid,false);
  assert.ok(r.independent_audits[0].reason_codes.includes('no_priced_evidence'));
});
test('Plan P missing BOQ owner review prevents numeric financial totals',async()=>{
  const r=await buildPlanPInternalPreview(data({reviewed_boq_ids:[]}));
  assert.equal(r.financial_result.total_point_iqd,null);
  assert.ok(r.independent_audits[0].reason_codes.includes('boq_review_or_traceability_missing'));
});
test('Plan P P0 legacy allocation is rejected before estimating',async()=>{
  const x=data();
  x.approved_observations_by_boq['SYNTH-B-1'][0].pricing_status='legacy_not_verified';
  await assert.rejects(buildPlanPInternalPreview(x), /legacy/);
});
test('Plan P never lets missing source evidence produce a total',async()=>{
  const x=data({evidence:[]});
  await assert.rejects(buildPlanPInternalPreview(x),/unresolved_evidence_id/);
});
test('Plan P uses the BOQ quantity and does not accept a target bid for price calculation',async()=>{
  const a=await buildPlanPInternalPreview(data());
  const b=await buildPlanPInternalPreview(data({target_bid_iqd:'987654321'}));
  assert.equal(a.financial_result.total_point_iqd,b.financial_result.total_point_iqd);
});
