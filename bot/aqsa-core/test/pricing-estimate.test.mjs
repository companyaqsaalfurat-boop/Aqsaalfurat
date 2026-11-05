import test from 'node:test';
import assert from 'node:assert/strict';
import {priceEstimate} from '../src/pricing/estimate/engine.mjs';
import {matchTechnical} from '../src/pricing/estimate/match.mjs';

const baseDate='2026-11-05';
const item=()=>({
  boq_id:'SYNTH-BOQ-1',tender_id:'SYNTH-TENDER',original_description:'Synthetic product',
  class:'electrical',spec:'مادة كهربائية تجريبية ABC',brand:'DEMO',model:'A-1',
  size:'10 mm',unit:'piece',governorate:'Kirkuk',scope_type:'supply',
  quantity:'1',evidence_page:1,
});
const obs=(changes={})=>({
  id:'SYNTH-P1',boq_id_or_catalog_id:'SYNTH-BOQ-1',source_id:'SYNTH-S1',
  version:1,amount:'100',currency:'IQD',price_unit:'piece',price_kind:'supplier_quote',
  geography:'Kirkuk',observed_at:'2026-10-30',reviewed_at:'2026-11-01',
  status:'verified',is_estimate:false,
  class:'electrical',spec:'مادة كهربائية تجريبية ABC',brand:'DEMO',model:'A-1',
  size:'10 mm',scope_type:'supply',condition_flags:[],...changes,
});
const price=(observations=[],args={})=>priceEstimate({item:item(),observations,asOf:baseDate,...args});

test('T01 target bid must never change unit estimate',()=>{
  const a=price([obs()],{bid_target_iqd:'1000'});
  const b=price([obs()],{bid_target_iqd:'999999999'});
  assert.deepEqual(a,b);
  assert.equal(a.point_iqd,'100');
});
test('T02 legacy 142850 and 23000 note cannot silently become verified market price',()=>{
  const r=price([
    obs({id:'LEGACY',source_id:'old_price',amount:'142850',status:'legacy_not_verified'}),
    obs({id:'UNSOURCED-NOTE',amount:'23000',spec:'كف محولة',source_id:'',status:'unverified'}),
  ]);
  assert.equal(r.point_iqd,null);
  assert.equal(r.confidence_level,'missing');
  assert.ok(r.rejected_observations.length===2);
});
test('T05 model, brand, size and technical specification mismatches reject direct comparison',()=>{
  for(const wrong of [{model:'B-2'},{brand:'OTHER'},{size:'25 mm'},
    {spec:'other electrical product'},{unit:'box'},{scope_type:'install'}]){
    const changes=wrong.unit?{...wrong,price_unit:wrong.unit}:wrong;
    const r=price([obs(changes)]);
    assert.equal(r.point_iqd,null,JSON.stringify(wrong));
  }
  assert.equal(matchTechnical(item(),obs({model:''})).matched,false);
});
test('T06 foreign supplier quote has no Iraq point without costs and local calibration',()=>{
  const foreign=obs({id:'FOREIGN',source_id:'SYNTH-F',currency:'USD',
    geography:'China',quote_basis:'EXW',price_kind:'supplier_quote'});
  assert.equal(price([foreign]).point_iqd,null);
  const missing=price([foreign],{fxRates:[{
    from:'USD',to:'IQD',rate:'1300',as_of:'2026-11-01',source_id:'SYNTH-FX',
    observed_at:'2026-11-01',status:'verified',
  }]});
  assert.equal(missing.point_iqd,null);
  assert.ok(missing.reason_codes.includes('landed_cost_components_missing'));
});
test('T06 documented landed components and calibration produce pending price, never verified',()=>{
  const foreign=obs({id:'FOREIGN',source_id:'SYNTH-F',currency:'USD',geography:'China',quote_basis:'EXW'});
  const component=(role,amount)=>({role,amount,currency:'IQD',source_id:`SYNTH-${role}`,
    observed_at:'2026-11-01',...(amount==='0'?{zero_reason:'documented exemption'}:{})});
  const r=price([foreign],{
    fxRates:[{from:'USD',to:'IQD',rate:'1300',as_of:'2026-11-01',source_id:'SYNTH-FX',
      observed_at:'2026-11-01',status:'verified'}],
    landedCosts:{FOREIGN:{component_basis:'per_pricing_unit',components:[
      component('freight','3000'),component('insurance','1000'),component('customs','2000'),
      component('inland_transport','4000')],
      local_calibration:{adjustment_iqd:'0',source_id:'SYNTH-LOCAL',observed_at:'2026-11-01',
        specification_match:'exact',status:'verified',reviewed_at:'2026-11-02'},
    }},
  });
  assert.equal(r.point_iqd,'140000');
  assert.equal(r.confidence_level,'low_confidence');
  assert.equal(r.review_status,'requires_review');
});
test('T07 >=2x or <= half median signals outlier and preserves raw evidence',()=>{
  const r=price([
    obs({id:'A',amount:'100',source_id:'SRC-A'}),
    obs({id:'B',amount:'100',source_id:'SRC-B'}),
    obs({id:'C',amount:'200',source_id:'SRC-C'}),
  ]);
  assert.equal(r.point_iqd,'100');
  assert.equal(r.high_iqd,'200');
  assert.deepEqual(r.outlier_evidence_ids,['C']);
  assert.ok(r.reason_codes.includes('outlier_review'));
  assert.equal(r.review_status,'requires_review');
  const low=price([
    obs({id:'A',amount:'100',source_id:'SRC-A'}),
    obs({id:'B',amount:'200',source_id:'SRC-B'}),
    obs({id:'C',amount:'200',source_id:'SRC-C'}),
  ]);
  assert.deepEqual(low.outlier_evidence_ids,['A']);
});
test('T08 missing evidence remains unknown, not zero',()=>{
  const r=price([]);
  assert.equal(r.point_iqd,null);
  assert.equal(r.low_iqd,null);
  assert.equal(r.high_iqd,null);
  assert.equal(r.confidence_level,'missing');
});
test('T10 missing or undocumented FX never produces IQD quote',()=>{
  const foreign=obs({id:'FOREIGN',currency:'USD',geography:'China',quote_basis:'EXW'});
  const component=(role)=>({role,amount:'100',currency:'IQD',source_id:role,observed_at:'2026-11-01'});
  const landedCosts={FOREIGN:{component_basis:'per_pricing_unit',components:['freight','insurance','customs','inland_transport'].map(component),
    local_calibration:{adjustment_iqd:'0',source_id:'SOURCE-CAL',observed_at:'2026-11-01',specification_match:'exact',status:'verified',reviewed_at:'2026-11-02'}}};
  let r=price([foreign],{landedCosts});
  assert.equal(r.point_iqd,null);
  assert.ok(r.reason_codes.includes('missing_documented_current_fx'));
  r=price([foreign],{landedCosts,fxRates:[{from:'USD',to:'IQD',rate:'1300',
    status:'unverified',as_of:'2026-11-01',source_id:'FX',observed_at:'2026-11-01'}]});
  assert.equal(r.point_iqd,null);
});
test('T11 old source stays low-confidence; unavailable source excluded',()=>{
  const r=price([obs({observed_at:'2025-01-01',reviewed_at:'2025-01-02'})]);
  assert.equal(r.confidence_level,'low_confidence');
  assert.ok(r.reason_codes.includes('stale_observation'));
  assert.equal(r.review_status,'requires_review');
  assert.equal(price([obs({status:'unavailable'})]).point_iqd,null);
});
test('T09 duplicate source-version cannot double-weight the median',()=>{
  const r=price([
    obs({id:'A',amount:'100',source_id:'one',version:1}),
    obs({id:'B',amount:'500',source_id:'one',version:1}),
    obs({id:'C',amount:'100',source_id:'two',version:1}),
  ]);
  assert.equal(r.point_iqd,'100');
  assert.equal(r.selected_evidence_ids.length,2);
  assert.ok(r.reason_codes.includes('duplicate_source_version'));
});
test('different governorates are not silently assumed equivalent',()=>{
  assert.equal(price([obs({geography:'Basra'})]).point_iqd,null);
  const national=price([obs({geography:'Iraq'})]);
  assert.equal(national.point_iqd,'100');
  assert.ok(national.reason_codes.includes('geographic_uncertainty'));
});
test('multiple independently sourced observed prices remain estimate pending human review',()=>{
  const r=price([obs({id:'A',source_id:'a',amount:'100'}),obs({id:'B',source_id:'b',amount:'110'})]);
  assert.equal(r.point_iqd,'105');
  assert.equal(r.confidence_level,'corroborated_estimate');
  assert.equal(r.review_status,'priced_pending_review');
});

const constructionItem=()=>({boq_id:'SYNTH-ROAD',class:'construction',spec:'طبقة أسفلت 5 سم',
  brand:null,model:null,size:'5 cm',unit:'m2',scope_type:'execution',governorate:'Kirkuk'});
const roadObs=(change={})=>({
  ...obs({id:'ROAD',class:'construction',spec:'طبقة أسفلت 5 سم',
    brand:null,model:null,size:'5 cm',price_unit:'m2',
    scope_type:'execution',price_kind:'execution_unit_rate',amount:'150'}),...change,
});
const road=(observation)=>priceEstimate({item:constructionItem(),observations:[observation],asOf:baseDate});
test('construction integrated installed rate does not add components twice',()=>{
  assert.equal(road(roadObs()).point_iqd,'150');
  assert.equal(road(roadObs({components:[{role:'equipment',amount:'20'}]})).point_iqd,null);
});
test('construction breakdown uses documented non-overlapping components only',()=>{
  const components=['materials','labor','equipment','transport'].map((role,i)=>({
    role,amount:String((i+1)*10),currency:'IQD',source_id:`SYNTH-${role}`,
    observed_at:'2026-11-01',inclusions:[role],
  }));
  assert.equal(road(roadObs({price_kind:'component_breakdown',amount:null,components})).point_iqd,'100');
  const overlap=structuredClone(components);
  overlap[2].inclusions=['transport'];
  assert.equal(road(roadObs({price_kind:'component_breakdown',amount:null,components:overlap})).point_iqd,null);
});
test('undocumented zero landed costs are rejected',()=>{
  const foreign=obs({id:'FOREIGN',currency:'USD',geography:'China',quote_basis:'EXW'});
  const landedCosts={FOREIGN:{component_basis:'per_pricing_unit',components:['freight','insurance','customs','inland_transport'].map(role=>
    ({role,amount:'0',currency:'IQD',source_id:role,observed_at:'2026-11-01'})),
    local_calibration:{adjustment_iqd:'0',source_id:'SYNTH-CAL',observed_at:'2026-11-01',
      specification_match:'exact',status:'verified',reviewed_at:'2026-11-02'}}};
  const r=price([foreign],{landedCosts,
    fxRates:[{from:'USD',to:'IQD',rate:'1300',as_of:'2026-11-01',source_id:'FX',
      observed_at:'2026-11-01',status:'verified'}]});
  assert.equal(r.point_iqd,null);
  assert.ok(r.reason_codes.includes('undocumented_zero_landed_component'));
});
test('ambiguous construction costs and withdrawn or unknown price statuses fail closed',()=>{
  const breakdown=['materials','labor','equipment','transport'].map(role=>({
    role,amount:'10',currency:'IQD',source_id:role,observed_at:'2026-11-01',
    inclusions:role==='equipment'?['equipment','transport']:[role]}));
  assert.equal(road(roadObs({price_kind:'component_breakdown',amount:null,components:breakdown})).point_iqd,null);
  assert.equal(price([obs({status:'retracted'})]).point_iqd,null);
  assert.equal(price([obs({status:'mystery'})]).point_iqd,null);
  assert.equal(price([obs({condition_flags:['withdrawn']})]).point_iqd,null);
  assert.equal(price([obs({reviewed_at:'2026-10-01',observed_at:'2026-10-30'})]).point_iqd,null);
});
test('local sources cannot be used when project governorate is unknown',()=>{
  const r=priceEstimate({item:{...item(),governorate:null},observations:[obs()],asOf:baseDate});
  assert.equal(r.point_iqd,null);
});
test('individual malformed quotations are rejected without erasing usable evidence',()=>{
  const r=price([
    obs({id:'BAD',source_id:'SRC-BAD',amount:'bad'}),
    obs({id:'GOOD',source_id:'SRC-GOOD',amount:'100'}),
  ]);
  assert.equal(r.point_iqd,'100');
  assert.ok(r.reason_codes.includes('invalid_documented_price_data'));
  assert.deepEqual(r.selected_evidence_ids,['GOOD']);
});
test('foreign CIF or unspecified trade terms cannot double-count shipping',()=>{
  const r=price([obs({id:'FOREIGN',currency:'USD',geography:'China',quote_basis:'CIF'})]);
  assert.ok(r.reason_codes.includes('foreign_quote_basis_not_documented_or_incompatible'));
  assert.equal(r.point_iqd,null);
});
test('conflicting same-date verified FX rates block foreign landed cost',()=>{
  const obsForeign=obs({id:'FOREIGN',currency:'USD',geography:'China',quote_basis:'EXW'});
  const landedCosts={FOREIGN:{component_basis:'per_pricing_unit',
    components:['freight','insurance','customs','inland_transport'].map(role=>({
      role,amount:'10',currency:'IQD',source_id:role,observed_at:'2026-11-01'})),
    local_calibration:{adjustment_iqd:'0',source_id:'SYNTH-LOCAL',
      observed_at:'2026-11-01',reviewed_at:'2026-11-02',status:'verified',
      specification_match:'exact'}}};
  const fxRates=['1300','1400'].map((rate,i)=>({
    from:'USD',to:'IQD',rate,as_of:'2026-11-01',source_id:`SYNTH-FX-${i}`,
    observed_at:'2026-11-01',status:'verified'}));
  const r=price([obsForeign],{landedCosts,fxRates});
  assert.equal(r.point_iqd,null);
  assert.ok(r.reason_codes.includes('conflicting_verified_fx_quotes'));
});
