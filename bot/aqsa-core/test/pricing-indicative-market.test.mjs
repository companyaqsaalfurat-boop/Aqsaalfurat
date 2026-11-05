import test from 'node:test';
import assert from 'node:assert/strict';
import {createRecordPriceConnector,createPermittedApiPriceConnector}
  from '../src/pricing/search/adapters.mjs';
import {createPricingSearch} from '../src/pricing/search/index.mjs';
import {estimateIndicativeItem,summarizeIndicativeTender,buildIndicativeTenderDraft,indicativeLandedIqd}
  from '../src/pricing/estimate/indicative.mjs';

const now=new Date('2026-11-05T11:00:00.000Z');
const clock=()=>now;
const item={tender_id:'SYN-T',boq_id:'SYN-1',class:'electrical',
  spec:'Synthetic copper lug 120 mm2',brand:'DEMO',model:'M1',
  size:'120mm2',unit:'piece',scope_type:'supply',governorate:'Kirkuk',
  quantity:'10',original_description:'Synthetic component for tests only',
  evidence_page:1};
const offer={
  id:'EXW-1',amount:'10',currency:'USD',price_unit:'piece',
  price_kind:'supply',offer_type:'catalog_price',geography:'China',
  observed_at:'2026-11-04T00:00:00.000Z',version:'v1',
  source_url:'https://example.org/catalog/product',description:'Synthetic demo lug',
  class:'electrical',spec:item.spec,brand:item.brand,model:item.model,
  size:item.size,scope_type:item.scope_type,availability:'available',
  quote_basis:'EXW',
};
const api=(offers=[offer])=>createPermittedApiPriceConnector({
  id:'CHINA-API',region:'international',
  fetchOffers:async()=>({offers}),
});
const search=async connectors=>createPricingSearch({connectors,clock})(item);
const fxRates=[{from:'USD',to:'IQD',rate:'1300',as_of:'2026-11-05',
  observed_at:'2026-11-05',source_id:'FX-SAMPLE',status:'unverified'}];
const components=['freight','insurance','customs','inland_transport']
  .map((role,i)=>({role,amount:['1000','200','1500','500'][i],
    currency:'IQD',source_id:`FEE-${role}`,observed_at:'2026-11-04',
    status:'estimated'}));
const landedCosts={'EXW-1':{component_basis:'per_pricing_unit',components}};
const indicative=(res,overrides={})=>estimateIndicativeItem({
  item,searchResult:res,fxRates,landedCosts,asOf:'2026-11-05',...overrides});

test('authorized API adapter yields traceable draft, never verified price',async()=>{
  const connector=api();
  const result=await search([connector]);
  assert.equal(result.observations.length,1);
  assert.equal(result.observations[0].source_url,offer.source_url);
  assert.equal(result.observations[0].source_spec,item.spec);
  assert.equal(result.observations[0].status,'draft');
  assert.equal(result.real_market_verified,false);
  assert.equal(result.live_network_connectors_queried,1);
  const price=indicative(result);
  assert.equal(price.point_iqd,'16200');
  assert.equal(price.review_status,'requires_review');
  assert.equal(price.can_approve,false);
  assert.ok(price.reason_codes.includes('fx_rate_unverified'));
  assert.equal(price.evidence[0].source_url,offer.source_url);
});

test('all decimal zero forms require a documented reason for zero landing cost',()=>{
 for(const amount of ['0','0.0','0.00']){
  const landing={component_basis:'per_pricing_unit',components:components.map((c,i)=>i===0?{...c,amount}:c)};
  const result=indicativeLandedIqd(offer,{landing,fxRates,asOf:'2026-11-05'});
  assert.equal(result.value,null,amount);
  assert.ok(result.reason_codes.includes('undocumented_zero_landing'));
 }
});

test('source URL fragments cannot retain private access tokens',async()=>{
 const result=await search([api([{...offer,source_url:'https://example.org/product#access_token=PRIVATE'}])]);
 assert.equal(result.observations.length,0);
});

test('API result never exports secret credentials or private API fields',async()=>{
  const result=await search([api([{...offer,api_key:'DO_NOT_LEAK',private_note:'DO_NOT_LEAK'}])]);
  assert.doesNotMatch(JSON.stringify(result),/DO_NOT_LEAK/);
});
test('bad, credential-bearing or non-HTTPS product URLs are rejected',async()=>{
  // Build a reserved-domain dummy credential URL at runtime; never put a
  // literal credential-bearing URL into the source archive.
  const dummy=new URL('https://example.org/item');dummy.username='synthetic-user';dummy.password='synthetic-password';
  const result=await search([api([{...offer,source_url:'http://localhost/secret'},
    {...offer,id:'B2',source_url:dummy.href}])]);
  assert.equal(result.observations.length,0);
  assert.equal(result.sources[0].rejected_records,2);
});
test('mismatched model, unit or scope never creates a priced item',async()=>{
  for(const override of [{model:'M2'},{price_unit:'box'},{scope_type:'execution'}]){
    const r=indicative(await search([api([{...offer,...override}])]));
    assert.equal(r.point_iqd,null,JSON.stringify(override));
    assert.equal(r.confidence_level,'missing');
  }
});
test('missing freight or FX blocks price instead of silently using zero',async()=>{
  const r=await search([api()]);
  assert.equal(indicative(r,{landedCosts:{}}).point_iqd,null);
  assert.ok(indicative(r,{landedCosts:{}}).missing_costs.length);
  const fxMissing=indicative(r,{fxRates:[]});
  assert.equal(fxMissing.point_iqd,null);
  assert.ok(fxMissing.reason_codes.includes('fx_rate_missing_or_stale'));
});
test('owner reference can contribute only low-confidence indicative price',async()=>{
  const connector=createRecordPriceConnector({id:'OWNER-NOTE',region:'iraq',records:[{
    ...offer,id:'LOCAL-1',source_id:'OWNER-NOTE',currency:'IQD',
    amount:'23000',geography:'Kirkuk',is_estimate:true,
    offer_type:'owner_reference',source_url:null,
    boq_id_or_catalog_id:item.boq_id,
  }]});
  const r=indicative(await search([connector]));
  assert.equal(r.point_iqd,'23000');
  assert.equal(r.confidence_level,'low_confidence');
  assert.equal(r.can_approve,false);
  assert.ok(r.reason_codes.includes('reference_not_verified'));
});
test('old LMD reference cannot be used as market evidence',async()=>{
  const connector=createRecordPriceConnector({id:'lmd_reference_prices.json',region:'iraq',
    records:[{...offer,id:'LEGACY',source_id:'lmd_reference_prices.json',
      currency:'IQD',amount:'142850',geography:'Kirkuk',
      offer_type:'owner_reference',source_url:null,
      boq_id_or_catalog_id:item.boq_id}]});
  const r=indicative(await search([connector]));
  assert.equal(r.point_iqd,null);
  assert.ok(r.reason_codes.includes('legacy_price_not_market_evidence'));
});
test('unavailable catalog price is excluded with explicit reason',async()=>{
  const r=indicative(await search([api([{...offer,availability:'unavailable'}])]));
  assert.equal(r.point_iqd,null);
  assert.ok(r.reason_codes.includes('price_unavailable'));
});
test('partial cost policy prevents tender total and profit scenario',()=>{
  const priced={...item,quantity:'10'};
  const est={kind:'suhail_indicative_unit_price',boq_id:item.boq_id,
    price_unit:'piece',low_iqd:'16000',point_iqd:'16200',
    high_iqd:'17000',confidence_level:'low_confidence'};
  const r=summarizeIndicativeTender({items:[priced],
    estimatesByBoq:{[item.boq_id]:est},requiredCostCategories:['site_transport'],
    asOf:'2026-11-05',marginAssumption:{mode:'markup_on_cost',rate_percent:'20',
      authority_id:'OWNER-DEMO'}});
  assert.equal(r.scenarios[1].cost_iqd,null);
  assert.equal(r.scenarios[1].profit_iqd,null);
  assert.deepEqual(r.coverage.missing,['cost:site_transport']);
  assert.equal(r.known_subtotal_iqd,'162000');
});
test('complete EXPLICIT cost policy permits internal preview only; markup is correct',()=>{
  const est={kind:'suhail_indicative_unit_price',boq_id:item.boq_id,
    price_unit:'piece',low_iqd:'16000',point_iqd:'16200',
    high_iqd:'17000',confidence_level:'low_confidence'};
  const r=summarizeIndicativeTender({items:[item],
    estimatesByBoq:{[item.boq_id]:est},requiredCostCategories:['site_transport'],
    extraCosts:[{category:'site_transport',low_iqd:'2000',point_iqd:'3000',high_iqd:'4000',
      source_id:'COST-SYN',observed_at:'2026-11-05'}],
    marginAssumption:{mode:'markup_on_cost',rate_percent:'20',authority_id:'OWNER-DEMO'},
    asOf:'2026-11-05'});
  assert.equal(r.scenarios[1].cost_iqd,'165000');
  assert.equal(r.scenarios[1].bid_iqd,'198000');
  assert.equal(r.scenarios[1].profit_iqd,'33000');
  assert.equal(r.can_submit,false);
  assert.equal(r.official_document_allowed,false);
});
test('source/time missing on additional cost cannot be zero-assumed or totaled',()=>{
  const e={kind:'suhail_indicative_unit_price',boq_id:item.boq_id,
    price_unit:'piece',low_iqd:'10',point_iqd:'10',high_iqd:'10'};
  const r=summarizeIndicativeTender({items:[item],
    estimatesByBoq:{[item.boq_id]:e},requiredCostCategories:['customs'],
    extraCosts:[{category:'customs',low_iqd:'0',point_iqd:'0',high_iqd:'0'}],
    marginAssumption:null,asOf:'2026-11-05'});
  assert.equal(r.scenarios[1].cost_iqd,null);
  assert.ok(r.reason_codes.includes('extra_cost_source_missing_or_stale'));
  assert.ok(r.reason_codes.includes('undocumented_zero_extra_cost'));
});

test('source URL containing API token is rejected from output and cache',async()=>{
  const connector=api([{...offer,source_url:'https://example.org/item?api_key=TOP_SECRET'}]);
  const cache=new Map();
  const result=await createPricingSearch({connectors:[connector],clock,cache})(item);
  assert.equal(result.observations.length,0);
  assert.doesNotMatch(JSON.stringify(result),/TOP_SECRET/);
  assert.doesNotMatch(JSON.stringify([...cache]),/TOP_SECRET/);
});
test('connected local end-to-end pipeline stays indicative with missing overhead',async()=>{
  const lookup=createPricingSearch({connectors:[api()],clock});
  const draft=await buildIndicativeTenderDraft({items:[item],searchPrices:lookup,
    fxRates,landedCosts,asOf:'2026-11-05',
    requiredCostCategories:['site_transport'],
    marginAssumption:{mode:'markup_on_cost',rate_percent:'20',authority_id:'OWNER-DEMO'}});
  assert.equal(draft.item_estimates[item.boq_id].point_iqd,'16200');
  assert.equal(draft.summary.coverage.priced_lines,1);
  assert.equal(draft.summary.scenarios[1].cost_iqd,null);
  assert.equal(draft.can_submit,false);
  assert.equal(draft.approval_status,'never_automatically_approved');
});
test('different tender targets cannot influence priced unit estimates',async()=>{
  const r=await search([api()]);
  const a=indicative(r,{bid_target_iqd:'100000'});
  const b=indicative(r,{bid_target_iqd:'990000000'});
  assert.deepEqual(a,b);
});
test('different quotes flag extreme deviation instead of silently overriding it',async()=>{
  const offers=[
    {...offer,id:'ONE',source_id:'CHINA-API',version:'v1',amount:'10'},
    {...offer,id:'TWO',source_id:'CHINA-API',version:'v2',amount:'11'},
    {...offer,id:'THREE',source_id:'CHINA-API',version:'v3',amount:'70'},
  ];
  const r=await search([api(offers)]);
  const estimates=estimateIndicativeItem({item,searchResult:r,fxRates,
    landedCosts:Object.fromEntries(offers.map(o=>[o.id,landedCosts['EXW-1']])),
    asOf:'2026-11-05'});
  assert.ok(estimates.reason_codes.includes('outlier_review'));
  assert.equal(estimates.confidence_level,'low_confidence');
  assert.ok(estimates.evidence.some(e=>e.id==='THREE'));
});
