import test from 'node:test';
import assert from 'node:assert/strict';
import {createPricingSearch} from '../src/pricing/search/index.mjs';
import {createRecordPriceConnector} from '../src/pricing/search/adapters.mjs';

const t=new Date('2026-11-05T12:00:00.000Z');
const clock=()=>new Date(t);
const item={tender_id:'T-TEST',boq_id:'BOQ-1',unit:'piece',spec:'Transformer cap X',
  model:'M-42',brand:'B',size:'40mm',governorate:'كركوك',scope_type:'supply'};
function row(overrides={}) {
  return {id:'O-1',boq_id_or_catalog_id:'BOQ-1',amount:'100',
    currency:'IQD',price_unit:'قطعة',source_id:'SRC-1',price_kind:'supply',
    geography:'كركوك',observed_at:'2026-11-04T00:00:00.000Z',
    reviewed_at:null,version:'v1',spec:'Transformer cap X',
    model:'M-42',brand:'B',size:'40mm',...overrides};
}
const record=(rows,options={})=>createRecordPriceConnector({
  id:'SRC-1',records:rows,...options,
});
test('P3: authorized Iraqi connector is searched first; international is evidence only',async()=>{
  const calls=[];
  const iraq={...record([row()]),search:async x=>{calls.push('iraq');return {observations:[row()]};}};
  const foreign={...record([row({id:'O-2',source_id:'SRC-2',currency:'USD',
    geography:'abroad'})],{id:'SRC-2',region:'international'}),
    search:async x=>{calls.push('international');return {observations:[
      row({id:'O-2',source_id:'SRC-2',currency:'USD',geography:'abroad'})]};}};
  const r=await createPricingSearch({connectors:[foreign,iraq],clock})(item);
  assert.deepEqual(calls,['iraq','international']);
  assert.equal(r.observations.length,2);
  assert.equal(r.observations[0].status,'draft');
  assert.equal(r.observations[0].comparable_for_review,true);
  assert.ok(r.observations[1].condition_flags.includes('foreign_landing_unverified'));
  assert.equal(r.observations[1].comparable_for_review,false);
  assert.equal(r.real_market_verified,false);
  assert.equal(r.price_decision,null);
  assert.equal(r.live_network_connectors_queried,0);
});
test('T05: different model blocks exact specification comparison',async()=>{
  const r=await createPricingSearch({connectors:[record([row({model:'M-99'})])],clock})(item);
  assert.equal(r.observations[0].specification_match,'mismatch');
  assert.ok(r.observations[0].condition_flags.includes('different_model'));
  assert.equal(r.observations[0].comparable_for_review,false);
  assert.equal(r.evidence_status,'insufficient_evidence');
});
test('T09: same source/id/version deduplicates observations',async()=>{
  const r=await createPricingSearch({connectors:[record([row(),row()])],clock})(item);
  assert.equal(r.observations.length,1);
  assert.equal(r.sources[0].duplicate_records,1);
});
test('T11: old observation is flagged, never gains confidence automatically',async()=>{
  const r=await createPricingSearch({connectors:[record([row({
    observed_at:'2025-01-01T00:00:00.000Z',status:'approved_for_internal_use'})])],clock})(item);
  assert.equal(r.observations[0].status,'draft');
  assert.ok(r.observations[0].condition_flags.includes('source_old'));
  assert.equal(r.observations[0].comparable_for_review,false);
});
test('T17: unavailable source reports failure without fabricated price',async()=>{
  const c={...record([]),search:async()=>{throw new Error('network failed token=SECRET');}};
  const r=await createPricingSearch({connectors:[c],clock})(item);
  assert.equal(r.observations.length,0);
  assert.equal(r.sources[0].call_status,'source_unavailable');
  assert.equal(r.evidence_status,'insufficient_evidence');
  assert.doesNotMatch(JSON.stringify(r),/SECRET/);
});
test('T17: timeout aborts signal and reports timeout without leaked error',async()=>{
  let aborted=false;
  const c={...record([]),search:({signal})=>new Promise(resolve=>{
    signal.addEventListener('abort',()=>{aborted=true;resolve({observations:[]});});
  })};
  const r=await createPricingSearch({connectors:[c],clock,timeout_ms:15})(item);
  assert.equal(r.sources[0].call_status,'timeout');
  assert.equal(aborted,true);
});
test('T17: stale cache on failure remains flagged and dated; never current evidence',async()=>{
  let now=new Date(t),fail=false;
  const c={...record([]),search:async()=>{if(fail) throw new Error('offline');
    return {observations:[row()]};}};
  const lookup=createPricingSearch({connectors:[c],clock:()=>now,cache_ttl_ms:1000});
  assert.equal((await lookup(item)).sources[0].call_status,'queried');
  now=new Date(+t+1500);fail=true;
  const r=await lookup(item);
  assert.equal(r.sources[0].call_status,'source_unavailable_stale_cache');
  assert.equal(r.observations[0].observed_at,'2026-11-04T00:00:00.000Z');
  assert.ok(r.observations[0].condition_flags.includes('stale_cache'));
  assert.equal(r.observations[0].comparable_for_review,false);
});
test('P3: fresh cache avoids repeat call; distinct item spec cache-key differs',async()=>{
  let calls=0;
  const c={...record([]),search:async()=>{calls++;return {observations:[row()]};}};
  const lookup=createPricingSearch({connectors:[c],clock});
  await lookup(item);
  assert.equal((await lookup(item)).sources[0].call_status,'fresh_cache');
  await lookup({...item,spec:'different exact part'});
  assert.equal(calls,2);
});
test('P3: per-source limit prevents unlimited calls',async()=>{
  const c={...record([]),search:async()=>({observations:[row()]})};
  const lookup=createPricingSearch({connectors:[c],clock,per_source_limit:1,cache_ttl_ms:0});
  assert.equal((await lookup(item)).sources[0].call_status,'queried');
  assert.equal((await lookup(item)).sources[0].call_status,'rate_limited_stale_cache');
});
test('P3: paid/unpermitted source never queried even with cached data',async()=>{
  let calls=0;
  const c={...record([row()]),cost:'paid',search:async()=>{calls++;return {observations:[row()]};}};
  const r=await createPricingSearch({connectors:[c],clock})(item);
  assert.equal(calls,0);
  assert.equal(r.sources[0].call_status,'source_not_authorized');
  assert.equal(r.observations.length,0);
});
test('P3: synthetic fixtures cannot become market verified',async()=>{
  const r=await createPricingSearch({connectors:[record([row({status:'approved_for_internal_use'})],{
    synthetic:true})],clock})(item);
  assert.equal(r.observations[0].is_estimate,true);
  assert.equal(r.observations[0].status,'draft');
  assert.equal(r.observations[0].comparable_for_review,false);
  assert.ok(r.observations[0].condition_flags.includes('synthetic_fixture'));
  assert.equal(r.real_market_verified,false);
});
test('P3: unit mismatch and invalid amount do not create comparable evidence',async()=>{
  const r=await createPricingSearch({connectors:[record([
    row({id:'O-2',price_unit:'box'}),
    row({id:'O-3',amount:'-100'}),
    row({id:'O-4',source_id:'IMPOSTOR'}),
  ])],clock})(item);
  assert.equal(r.observations.length,1);
  assert.ok(r.observations[0].condition_flags.includes('unit_mismatch'));
  assert.equal(r.sources[0].rejected_records,2);
});
test('P3: missing spec in source is unknown, not exact',async()=>{
  const x=row();delete x.model;
  const r=await createPricingSearch({connectors:[record([x])],clock})(item);
  assert.equal(r.observations[0].specification_match,'unverified');
  assert.ok(r.observations[0].condition_flags.includes('spec_unconfirmed'));
  assert.equal(r.observations[0].comparable_for_review,false);
});

test('P3: identical evidence with different IDs in one source version is deduplicated',async()=>{
  const r=await createPricingSearch({connectors:[record([row(),row({id:'O-ALT'})])],clock})(item);
  assert.equal(r.observations.length,1);
  assert.equal(r.sources[0].duplicate_records,1);
});
test('P3: other governorate, scope or FX requires localization/review',async()=>{
  const r=await createPricingSearch({connectors:[record([
    row({id:'O-2',geography:'البصرة'}),
    row({id:'O-3',price_kind:'execution'}),
    row({id:'O-4',currency:'USD'}),
    row({id:'O-5',is_estimate:true}),
  ])],clock})(item);
  assert.equal(r.observations.length,4);
  for(const o of r.observations) assert.equal(o.comparable_for_review,false);
  assert.ok(r.observations[0].condition_flags.includes('geography_needs_localization'));
  assert.ok(r.observations[1].condition_flags.includes('scope_mismatch'));
  assert.ok(r.observations[2].condition_flags.includes('fx_required'));
});
test('T16: source secrets and extra fields are stripped from cache and results',async()=>{
  const cache=new Map(),lookup=createPricingSearch({connectors:[record([
    row({internal_api_token:'SHOULD_NOT_APPEAR',private_customer:'SHOULD_NOT_APPEAR'}),
  ])],clock,cache});
  const r=await lookup(item);
  assert.equal(JSON.stringify(r).includes('SHOULD_NOT_APPEAR'),false);
  assert.equal(JSON.stringify([...cache.values()]).includes('SHOULD_NOT_APPEAR'),false);
});

test('P3: conflicting values from same source/id/version block comparison, not silent overwrite',async()=>{
  const r=await createPricingSearch({connectors:[record([row(),row({amount:'110'})])],clock})(item);
  assert.equal(r.observations.length,1);
  assert.ok(r.observations[0].condition_flags.includes('conflicting_source_version'));
  assert.equal(r.observations[0].comparable_for_review,false);
  assert.equal(r.sources[0].conflicting_records,1);
});
