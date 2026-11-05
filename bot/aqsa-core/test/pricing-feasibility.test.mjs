import test from 'node:test';
import assert from 'node:assert/strict';
import {priceFeasibility,reviewForInternalUse,isPriceEngineEnabled,requirePFeature} from '../src/pricing/feasibility/engine.mjs';
import {runLocalBenchmark,rolloutDecision} from '../src/pricing/feasibility/benchmark.mjs';
import {buildPriceExport,buildFactoryGReviewPacket} from '../src/pricing/export/engine.mjs';
import {pricingViewModel} from '../../cloudflare/suhail-app/src/pricing-feasibility.mjs';

const copy=x=>structuredClone(x);
const evidence=(id,status='verified')=>({id,source_id:'SOURCE_'+id,observed_at:'2026-10-01',status});
function sample({synthetic=false,mode='margin_on_sale',rate='20'}={}){
  return {tender_id:'T-DEMO',version:'p6-v1',as_of:'2026-11-05',synthetic,
    evidence:[evidence('E1'),evidence('E2'),evidence('E3'),evidence('C1')],
    policy:{version:'planp-review-required',source_id:'test_only_policy',categories:[{id:'test_cost_category',required:true}]},
    margin_assumption:{mode,rate_percent:rate,authority_id:'TEST_POLICY'},
    lines:[
      {boq_id:'B1',original_description:'synthetic test item / لم يثبت السوق',unit:'m2',quantity:'2.5',
        class:'construction',evidence_page:3,governorate:'TestLocation',scope_type:'supply_only',spec:'test_spec_1',
        price_decision:{selected_evidence_ids:['E1'],confidence_level:'verified',price_unit:'m2',
          low_iqd:'100',point_iqd:'120',high_iqd:'150'}},
      {boq_id:'B2',original_description:'synthetic test electrical item',unit:'pcs',quantity:'10',
        class:'electrical',evidence_page:4,governorate:'TestLocation',scope_type:'supply_only',spec:'test_spec_2',
        price_decision:{selected_evidence_ids:['E2'],confidence_level:'verified',price_unit:'box',
          normalization:{from_unit:'pcs',to_unit:'box',factor:'0.1',evidence_id:'E3'},
          low_iqd:'800',point_iqd:'1000',high_iqd:'1200'}}
    ],
    extra_costs:[{id:'X1',category:'test_cost_category',low_iqd:'40',point_iqd:'50',high_iqd:'60',evidence_ids:['C1']}]
  };
}
const calculate=(options={})=>priceFeasibility(sample(options));
const approvalArgs=(overrides={})=>({actor_id:'USER_OWNER',role:'owner',server_authorized:true,
    action:'approve_internal',reason:'checked supporting records in test',at:'2026-11-05T10:00:00Z',
    expected_version:'p6-v1',...overrides});
test('T13: all three costs, per-quantity and documented conversion, ordered',()=>{
  const r=calculate();
  assert.deepEqual(r.lines.map(x=>x.line_point_iqd),['300','1000']);
  assert.equal(r.lines[1].quantity_in_price_unit,'1.000000000');
  assert.deepEqual([r.total_low_iqd,r.total_point_iqd,r.total_high_iqd],['1090','1350','1635']);
  assert.deepEqual(r.bid_scenarios.map(x=>x.scenario),['optimistic','likely','conservative']);
  assert.deepEqual(r.bid_scenarios.map(x=>x.cost_iqd),['1090','1350','1635']);
  assert.equal(r.bid_scenarios[1].bid_iqd,'1688');
  assert.equal(r.bid_scenarios[1].profit_iqd,'338');
  assert.equal(r.can_submit,false);
});
test('T13: margin-on-sale and markup-on-cost are not interchangeable',()=>{
  const margin=calculate({mode:'margin_on_sale'}).bid_scenarios[1];
  const markup=calculate({mode:'markup_on_cost'}).bid_scenarios[1];
  assert.equal(margin.bid_iqd,'1688');
  assert.equal(markup.bid_iqd,'1620');
  assert.equal(markup.profit_iqd,'270');
  assert.equal(markup.actual_markup_on_cost_percent,'20.0000');
  assert.notEqual(margin.bid_iqd,markup.bid_iqd);
});
test('T14: influential BOQ line missing blocks ALL final totals and profits',()=>{
  const x=sample();x.lines[1].price_decision=null;
  const r=priceFeasibility(x);
  assert.equal(r.known_cost_iqd,'350');
  assert.equal(r.total_low_iqd,null);
  assert.equal(r.total_point_iqd,null);
  assert.equal(r.total_high_iqd,null);
  assert.equal(r.bid_scenarios[1].profit_iqd,null);
  assert.deepEqual(r.unknown_items,['B2']);
  assert.equal(r.release_status,'insufficient_evidence');
});
test('T14: optional-looking missing extra cost still blocks when policy says required',()=>{
  const x=sample();x.extra_costs=[];
  const r=priceFeasibility(x);
  assert.equal(r.total_point_iqd,null);
  assert.ok(r.risks.some(z=>z.code==='missing_required_cost_category'));
});
test('T14: missing explicit margin does not create default profit',()=>{
  const x=sample();delete x.margin_assumption;
  const r=priceFeasibility(x);
  assert.equal(r.bid_scenarios[1].bid_iqd,null);
  assert.ok(r.risks.some(z=>z.code==='margin_not_authorized'));
});
test('T14: missing source, low confidence or source pending review blocks sums',()=>{
  for(const variation of ['no-source','low','unreviewed']){
    const x=sample();
    if(variation==='no-source')x.lines[0].price_decision.selected_evidence_ids=[];
    if(variation==='low')x.lines[0].price_decision.confidence_level='low_confidence';
    if(variation==='unreviewed')x.evidence[0].status='requires_review';
    assert.equal(priceFeasibility(x).total_point_iqd,null,variation);
  }
});
test('T14: conversion without documented factor or evidence cannot price',()=>{
  const x=sample();delete x.lines[1].price_decision.normalization;
  const r=priceFeasibility(x);
  assert.equal(r.total_point_iqd,null);
  assert.ok(r.risks.some(z=>z.code==='unit_conversion_not_evidenced'));
});
test('T14: no arbitrary cost categories or duplicate expenses / overlapping work',()=>{
  const x=sample();x.extra_costs[0].category='made_up_in_code';
  assert.throws(()=>priceFeasibility(x),/unauthorized_cost_category/);
  const y=sample();y.extra_costs.push({...y.extra_costs[0],id:'X2'});
  assert.throws(()=>priceFeasibility(y),/duplicate_extra_cost_category/);
  const z=sample();z.extra_costs[0].included_in_boq=true;
  assert.equal(priceFeasibility(z).total_point_iqd,null);
});
test('invalid negative money, wrong ranges, bad quantity and FX-free IQD input rejected',()=>{
  for(const mutation of [
    x=>{x.lines[0].quantity='0';},
    x=>{x.lines[0].price_decision.low_iqd='200';},
    x=>{x.extra_costs[0].point_iqd='-1';},
    x=>{x.lines[0].price_decision.point_iqd=0.1;}
  ]){
    const x=sample();mutation(x);assert.throws(()=>priceFeasibility(x));
  }
});
test('T15: unauthorized review and stale version fail closed',()=>{
  const r=calculate();
  for(const options of [{role:'viewer'},{server_authorized:false},{expected_version:'p6-v0'},
    {reason:''},{action:'approve_official'}]){
    assert.throws(()=>reviewForInternalUse(r,approvalArgs(options)));
  }
  assert.equal(r.release_status,'priced_pending_review');
});
test('T15: internal approval preserves immutable source and audit history, NEVER official submission',()=>{
  const r=calculate();
  const updated=reviewForInternalUse(r,approvalArgs());
  assert.equal(updated.release_status,'approved_for_internal_use');
  assert.equal(updated.can_submit,false);
  assert.equal(updated.official_document_allowed,false);
  assert.equal(r.release_status,'priced_pending_review');
  assert.equal(updated.review_history.length,1);
  const returned=reviewForInternalUse(updated,approvalArgs({action:'return_to_draft',reason:'new evidence pending'}));
  assert.equal(returned.release_status,'draft');
  assert.equal(returned.review_history.length,2);
});
test('T15: synthetic evidence can be arithmetic preview but NEVER approved',()=>{
  const x=sample({synthetic:true});
  x.evidence[0].status='synthetic';
  const r=priceFeasibility(x);
  assert.equal(r.total_point_iqd,'1350');
  assert.equal(r.bid_scenarios[1].status,'synthetic_preview');
  assert.equal(r.release_status,'insufficient_evidence');
  assert.throws(()=>reviewForInternalUse(r,approvalArgs()),/approval_blocked_incomplete_evidence/);
});
test('T18: pricing flag is disabled by default and only exact string 1 opts in',()=>{
  assert.equal(isPriceEngineEnabled(),false);
  assert.equal(isPriceEngineEnabled({SUHAIL_PRICE_ENGINE_ENABLED:0}),false);
  assert.equal(isPriceEngineEnabled({SUHAIL_PRICE_ENGINE_ENABLED:'true'}),false);
  assert.equal(isPriceEngineEnabled({SUHAIL_PRICE_ENGINE_ENABLED:'1'}),true);
  assert.throws(()=>requirePFeature({SUHAIL_PRICE_ENGINE_ENABLED:'0'}),/price_engine_disabled/);
  assert.equal(rolloutDecision({SUHAIL_PRICE_ENGINE_ENABLED:'0'},{}).status,'disabled');
  assert.equal(rolloutDecision({SUHAIL_PRICE_ENGINE_ENABLED:'1'},{}).status,'blocked');
});
test('T20: preview CSV has version and status, guarded against formulas',()=>{
  const x=sample();x.lines[0].original_description='=2+3 embedded attacker content';
  const r=priceFeasibility(x),files=buildPriceExport(r);
  assert.equal(files.version,'p6-v1');
  assert.match(files.csv.content,/p6-v1/);
  assert.match(files.csv.content,/'=2\+3 embedded attacker content/);
  assert.match(files.csv.content,/نسخة داخلية للمراجعة فقط/);
  assert.equal(files.internal_only,true);
  assert.equal(files.xlsx.bytes[0],0x50);
  assert.equal(files.xlsx.bytes[1],0x4b);
});
test('T20: factory G handoff requires owner+checker+approved same version',async()=>{
  const r=calculate(),checker={passed:true,pricing_version:r.version,checker_id:'AUDITOR_1'};
  assert.throws(()=>buildPriceExport({...r,official_document_allowed:true}),/official_document_boundary_required/);
  await assert.rejects(buildFactoryGReviewPacket(r,{
    actor_id:'OWNER',role:'owner',server_authorized:true,checker_result:checker,expected_version:r.version
  }),/not_approved_for_internal_use/);
  const approved=reviewForInternalUse(r,approvalArgs());
  await assert.rejects(buildFactoryGReviewPacket(approved,{
    actor_id:'OWNER',role:'owner',server_authorized:false,checker_result:checker,expected_version:r.version
  }),/owner_authorization_required/);
  await assert.rejects(buildFactoryGReviewPacket(approved,{
    actor_id:'OWNER',role:'owner',server_authorized:true,
    checker_result:{...checker,pricing_version:'old'},expected_version:r.version
  }),/auditor_approval_required/);
  const packet=await buildFactoryGReviewPacket(approved,{
    actor_id:'OWNER',role:'owner',server_authorized:true,checker_result:checker,expected_version:r.version});
  assert.equal(packet.not_official_bid,true);
  assert.match(packet.pricing_snapshot_sha256,/^[a-f0-9]{64}$/);
  assert.equal(packet.pricing_version,'p6-v1');
});
test('P7: local anonymized synthetic sample benchmarking measures error but does not claim market accuracy',()=>{
  const x=sample({synthetic:true});
  const report=runLocalBenchmark([
    {case_id:'CASE_001',anonymized:true,input:x,expected_cost_iqd:'1250'},
    {case_id:'CASE_002',anonymized:true,input:{...sample({synthetic:true}),lines:sample().lines.slice(0,1)}}
  ],{as_of:'2026-11-05'});
  assert.equal(report.samples,2);
  assert.equal(report.sample_counts.measured,1);
  assert.equal(report.mean_absolute_percentage_error,'8.0000');
  assert.equal(report.production_ready,false);
  assert.equal(report.market_accuracy_verified,false);
  assert.equal(report.results[1].completeness,'calculated_preview');
  assert.throws(()=>runLocalBenchmark([{case_id:'X',anonymized:false,input:x}],{as_of:x.as_of}),/benchmark_anonymization_required/);
  assert.throws(()=>runLocalBenchmark([{case_id:'X',anonymized:true,company_name:'PRIVATE',input:x}],{as_of:x.as_of}),/benchmark_sensitive_field_rejected/);
});
test('UI view model never grants submit and uses explicit completeness',()=>{
  const v=pricingViewModel(calculate());
  assert.equal(v.can_submit,false);
  assert.equal(v.can_review,true);
  const x=sample();delete x.lines[0].price_decision;
  assert.match(pricingViewModel(priceFeasibility(x)).completeness,/غير مكتمل/);
});
