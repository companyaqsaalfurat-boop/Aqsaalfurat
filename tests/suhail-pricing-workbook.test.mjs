import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sqliteD1} from './helpers/d1.mjs';
import {createPricingApi} from '../bot/cloudflare/suhail-pricing/api.mjs';
import {buildPricingWorkbook,landedUnitIqd,workbookCsv} from '../bot/aqsa-core/src/pricing/workbook/engine.mjs';
import {buildSearchRequest,createWebPriceFinder,parseOffers,seenUrls,toCandidates} from '../bot/cloudflare/suhail-pricing/web-search.mjs';
import {parseBoqRows,buildTenderInput,explainReason} from '../bot/cloudflare/suhail-app/src/pricing-workbook.mjs';

const asOf='2026-11-05';
const item={boq_id:'B1',original_description:'ثمبل نحاسي 95',quantity:'1000',unit:'piece'};
const offer=x=>({id:'O1',match:'accepted',region:'global',supplier:'مجهز',amount:'1',currency:'USD',price_unit:'piece',
 quote_basis:'FOB',offer_type:'supplier_quote',observed_at:asOf,...x});
const landing={global:{freight_pct:'10',insurance_pct:'1',customs_pct:'5',inland_pct:'2'},iraq:{inland_pct:'3'}};
const fx=[{currency:'USD',rate:'1520',as_of:asOf,source:'حارث'}];
const settings=x=>({fx_rates:fx,landing,margin:{mode:'margin_on_sale',rate_percent:'10'},
 cost_lines:[{label:'الضريبة',mode:'percent_of_sale',value:'2.7'},{label:'الكفالات',mode:'amount',value:'100000'}],...x});

test('FOB offer adds every landing part, with customs charged on the border value',()=>{
 const r=landedUnitIqd(offer(),{fxRates:fx,landing,asOf});
 // goods 1520, freight 152, insurance 15.2, customs 5% of 1687.2 = 84.36, inland 30.4.
 assert.equal(r.parts.goods_iqd,'1520');assert.equal(r.parts.customs_iqd,'84');
 assert.equal(Math.round(Number(r.value)/1e9),1802);
});
test('CIF and delivered quotes owe only what they do not already include',()=>{
 const cif=landedUnitIqd(offer({quote_basis:'CIF'}),{fxRates:fx,landing,asOf});
 assert.equal(cif.parts.freight_iqd,'0');assert.equal(cif.parts.insurance_iqd,'0');assert.equal(cif.parts.customs_iqd,'76');
 const local=landedUnitIqd(offer({region:'iraq',quote_basis:'delivered',amount:'2500',currency:'IQD'}),{fxRates:[],landing:{},asOf});
 assert.equal(local.parts.goods_iqd,'2500');
});
test('a missing rate, landing percent or delivery term is unknown, never zero',()=>{
 assert.equal(landedUnitIqd(offer({currency:'CNY'}),{fxRates:fx,landing,asOf}).reason,'fx_rate_missing:CNY');
 assert.equal(landedUnitIqd(offer(),{fxRates:fx,landing:{},asOf}).reason,'landing_missing:global:freight_pct');
 assert.equal(landedUnitIqd(offer({quote_basis:'unknown'}),{fxRates:fx,landing,asOf}).reason,'quote_basis_unknown');
});
test('an explicit zero landing percent is accepted',()=>{
 const zero={global:{freight_pct:'0',insurance_pct:'0',customs_pct:'0',inland_pct:'0'}};
 assert.equal(landedUnitIqd(offer(),{fxRates:fx,landing:zero,asOf}).parts.goods_iqd,'1520');
});
test('only accepted offers reach the cost, and a price per box needs a stated conversion',()=>{
 const wb=o=>buildPricingWorkbook({items:[item],asOf,workbook:{offers_by_boq:{B1:[o]},settings:settings()}});
 assert.equal(wb(offer({match:'pending'})).lines[0].status,'unpriced');
 assert.equal(wb(offer({price_unit:'box'})).lines[0].blocked[0].reason,'unit_conversion_required');
 const boxed=wb(offer({price_unit:'box',boq_units_per_price_unit:'50',amount:'50',region:'iraq',quote_basis:'delivered',currency:'IQD'}));
 assert.equal(boxed.lines[0].point_iqd,'1');
});
test('sale price carries the tax on itself, so profit equals the margin exactly',()=>{
 const w=buildPricingWorkbook({items:[item],asOf,workbook:{settings:settings(),
  offers_by_boq:{B1:[offer({region:'iraq',quote_basis:'delivered',amount:'2000',currency:'IQD'})]}}});
 const s=w.scenarios[1];assert.equal(s.cost_iqd,'2100000');
 // 2,100,000 / (1 - 0.027 - 0.10) = 2,405,498.28...
 assert.equal(s.sale_iqd,'2405498');assert.equal(s.sale_costs_iqd,'64948');assert.equal(s.profit_iqd,'240550');
 assert.equal(w.status,'complete_requires_owner_review');assert.equal(w.can_submit,false);
});
test('the estimate is a comparison and never changes a unit cost',()=>{
 const run=estimate=>buildPricingWorkbook({items:[item],asOf,workbook:{settings:settings({estimate_iqd:estimate}),
  offers_by_boq:{B1:[offer({region:'iraq',quote_basis:'delivered',amount:'2000',currency:'IQD'})]}}});
 assert.equal(run('3000000').lines[0].point_iqd,run(null).lines[0].point_iqd);
 assert.equal(run('3000000').at_estimate.profit_iqd,'819000');assert.equal(run(null).at_estimate,null);
 assert.equal(run('2000000').at_estimate.profit_iqd,'-154000');
});
test('old prices warn, expired ones leave the cost, and a blank cost withholds the total',()=>{
 const wb=(o,s=settings())=>buildPricingWorkbook({items:[item],asOf,workbook:{offers_by_boq:{B1:[o]},settings:s}});
 const local={region:'iraq',quote_basis:'delivered',currency:'IQD',amount:'2000'};
 assert.ok(wb(offer({...local,observed_at:'2026-06-01'})).lines[0].warnings.includes('offer_old'));
 assert.equal(wb(offer({...local,observed_at:'2025-06-01'})).lines[0].blocked[0].reason,'offer_expired');
 const open=wb(offer(local),settings({cost_lines:[{label:'الكفالات',mode:'amount',value:null}]}));
 assert.deepEqual(open.scenarios,[]);assert.equal(open.status,'incomplete');
 assert.equal(explainReason(open.reason_codes[0]),'قيمة «الكفالات» ناقصة');
});
test('cost sheet opens safely in Excel',()=>{
 const w=buildPricingWorkbook({items:[{...item,original_description:'=HYPERLINK("x")'}],asOf,workbook:{settings:settings(),
  offers_by_boq:{B1:[offer({region:'iraq',quote_basis:'delivered',amount:'2000',currency:'IQD'})]}}});
 const csv=workbookCsv(w);assert.ok(csv.startsWith('﻿'));assert.match(csv,/"'=HYPERLINK/);
});
test('pasted Excel rows parse, and bad lines are reported instead of guessed',()=>{
 const {rows,bad}=parseBoqRows('ثمبل نحاسي 95\tعدد\t179,750\n\nبدون كمية\tعدد\t\nفيوز 40\tسيت\t٤٠٠');
 assert.deepEqual(rows.map(r=>r.quantity),['179750','400']);assert.deepEqual(bad,[3]);
});

function setup(t,options={}){
 const {db,adapter}=sqliteD1();t.after(()=>db.close());
 db.exec(readFileSync(new URL('../bot/cloudflare/suhail-pricing/001_pricing_versions.sql',import.meta.url),'utf8'));
 const api=createPricingApi({db:adapter,enabled:true,now:()=>'2026-11-05T10:00:00.000Z',...options,
  verifySession:async()=>({verified:true,userId:'harith',role:'owner',companyId:'company-a'})});
 const call=async(path,body)=>{const r=await api.fetch(new Request('https://office.test/api/aqsa/v1/pricing'+path,
  {method:body?'POST':'GET',headers:body?{'content-type':'application/json'}:{},...(body?{body:JSON.stringify(body)}:{})}));
  return {status:r.status,data:await r.json()};};
 return {call};
}
const tender=id=>buildTenderInput({tenderId:id,governorate:'كركوك',scope:'supply',itemClass:'electrical',asOf,
 rows:[{description:'ثمبل نحاسي 95',unit:'عدد',quantity:'1000'}]});
const create=async(k,id='T1',estimate_iqd='3000000')=>(await k.call('/drafts',{input:tender(id),expected_version:null,estimate_iqd})).data;

test('a pasted tender starts with the official dollar and tax, and everything else blank',async t=>{
 const k=setup(t),d=await create(k);
 const s=d.workbook.settings;
 assert.equal(s.fx_rates[0].rate,'1520');assert.equal(s.cost_lines[0].value,'2.7');assert.equal(s.estimate_iqd,'3000000');
 assert.equal(s.landing.global.customs_pct,null);assert.equal(d.workbook_result.status,'incomplete');
});
test('owner adds a quote, sets costs and margin, and gets a profit on every revision',async t=>{
 const k=setup(t);let d=await create(k);
 const edit=async b=>{const r=await k.call('/tenders/T1/workbook',{expected_version:d.result.version,...b});assert.equal(r.status,200);d=r.data;};
 await edit({op:'add_offer',boq_id:'B1',offer:{supplier:'مجهز بغداد',amount:'2000',currency:'IQD',price_unit:'عدد',region:'iraq',
  quote_basis:'delivered',offer_type:'supplier_quote',observed_at:asOf}});
 assert.equal(d.workbook_result.lines[0].point_iqd,'2000');
 await edit({op:'settings',settings:{...d.workbook.settings,cost_lines:[{label:'الضريبة',mode:'percent_of_sale',value:'2.7'},{label:'الكفالات',mode:'amount',value:'0'}],
  margin:{mode:'margin_on_sale',rate_percent:'10'}}});
 assert.equal(d.workbook_result.status,'complete_requires_owner_review');
 assert.ok(Number(d.workbook_result.scenarios[1].profit_iqd)>0);
 const again=(await k.call('/tenders/T1')).data;assert.equal(again.revision,3);
 assert.equal(again.workbook_result.scenarios[1].sale_iqd,d.workbook_result.scenarios[1].sale_iqd);
});
test('browser cannot plant offers or edit with a stale version',async t=>{
 const k=setup(t);
 const forged={...tender('T2'),workbook:{offers_by_boq:{B1:[offer()]}}};
 const d=(await k.call('/drafts',{input:forged,expected_version:null})).data;
 assert.deepEqual(d.workbook.offers_by_boq,{});
 const r=await k.call('/tenders/T2/workbook',{expected_version:'old',op:'settings',settings:d.workbook.settings});
 assert.equal(r.status,409);
});
test('invalid offers are refused and a rejected one stays on record',async t=>{
 const finder=async()=>({candidates:[{region:'global',supplier:'Alpha',amount:'0.4',currency:'USD',price_unit:'piece',
  quote_basis:'unknown',offer_type:'catalog_price',source_url:'https://alpha.example/p'}]});
 const k=setup(t,{webPriceFinder:finder});let d=await create(k);
 const bad=await k.call('/tenders/T1/workbook',{expected_version:d.result.version,op:'add_offer',boq_id:'B1',
  offer:{supplier:'x',amount:'-1',currency:'IQD',price_unit:'عدد',region:'iraq',quote_basis:'delivered',offer_type:'supplier_quote'}});
 assert.equal(bad.status,400);
 d=(await k.call('/tenders/T1/find',{expected_version:d.result.version,boq_id:'B1'})).data;
 assert.equal(d.added,1);const o=d.workbook.offers_by_boq.B1[0];assert.equal(o.match,'pending');
 assert.equal(d.workbook_result.lines[0].status,'unpriced');
 d=(await k.call('/tenders/T1/find',{expected_version:d.result.version,boq_id:'B1'})).data;assert.equal(d.added,0);
 d=(await k.call('/tenders/T1/workbook',{expected_version:d.result.version,op:'decide_offer',boq_id:'B1',offer_id:o.id,match:'rejected'})).data;
 assert.equal(d.workbook.offers_by_boq.B1.length,1);assert.equal(d.workbook.offers_by_boq.B1[0].decided_by,'harith');
});
test('a new tender inherits rates and percents but not the last estimate or offers',async t=>{
 const k=setup(t);let d=await create(k,'T1');
 const s={...d.workbook.settings,landing:{...d.workbook.settings.landing,global:{freight_pct:'12',insurance_pct:'1',customs_pct:'5',inland_pct:'2'}}};
 await k.call('/tenders/T1/workbook',{expected_version:d.result.version,op:'settings',settings:s});
 const next=await create(k,'T2',null);
 assert.equal(next.workbook.settings.landing.global.freight_pct,'12');assert.equal(next.workbook.settings.estimate_iqd,null);
});

const item2={spec:'Copper cable lug 95 mm2',unit:'piece'};
test('search request carries the item text only and targets the chosen markets',()=>{
 const b=buildSearchRequest({item:{...item2,tender_id:'SECRET-T',quantity:'179750'},regions:['regional','global']});
 const sent=JSON.stringify(b.messages);
 assert.match(sent,/Copper cable lug/);assert.doesNotMatch(sent,/SECRET-T|179750/);assert.doesNotMatch(sent,/Baghdad/);
 assert.deepEqual(b.tools.map(x=>x.type),['web_search_20260209','web_fetch_20260209']);
});
test('a price on a page the tools never returned is dropped as invented',()=>{
 const content=[{type:'web_search_tool_result',content:[{type:'web_search_result',url:'https://real.example/a'}]},
  {type:'web_fetch_tool_result',content:{type:'web_fetch_result',url:'https://real.example/b'}},
  {type:'text',text:'Found.\n{"offers":[{"region":"global","supplier":"R","amount":"1,250.5","currency":"usd","price_unit":"piece","quote_basis":"FOB","source_url":"https://real.example/b"},{"region":"global","supplier":"F","amount":"1","currency":"USD","price_unit":"piece","quote_basis":"FOB","source_url":"https://fake.example/x"}]}'}];
 const rows=toCandidates(parseOffers(content),seenUrls(content),['global'],asOf);
 assert.equal(rows.length,1);assert.equal(rows[0].amount,'1250.5');assert.equal(rows[0].currency,'USD');
});
test('a tool error object and unparsable text give no candidates instead of crashing',()=>{
 const content=[{type:'web_search_tool_result',content:{type:'web_search_tool_result_error',error_code:'max_uses_exceeded'}},{type:'text',text:'no json'}];
 assert.equal(seenUrls(content).size,0);assert.deepEqual(parseOffers(content),[]);
});
function budget(){const calls=[];return {calls,reserveAI:async x=>{calls.push(['reserve',x]);return {invoke:true};},
 startAI:async()=>{calls.push(['start']);},reportAI:async(id,x)=>{calls.push(['report',x]);}};}
const usage={input_tokens:1000,output_tokens:100,server_tool_use:{web_search_requests:2}};
test('finder resumes a paused search and charges tokens plus searches to the budget',async t=>{
 const store=budget(),bodies=[];
 const replies=[{stop_reason:'pause_turn',usage,content:[{type:'web_search_tool_result',content:[{url:'https://real.example/a'}]}]},
  {stop_reason:'end_turn',usage,content:[{type:'text',text:'{"offers":[{"region":"iraq","supplier":"R","amount":"5","currency":"IQD","price_unit":"piece","quote_basis":"unknown","source_url":"https://real.example/a"}]}'}]}];
 const find=createWebPriceFinder({apiKey:'test',store,fetchImpl:async(u,o)=>{bodies.push(JSON.parse(o.body));return Response.json(replies.shift());}});
 const r=await find({item:item2,regions:['iraq']});
 assert.equal(r.candidates.length,1);assert.equal(bodies[1].messages[1].role,'assistant');
 const report=store.calls.find(c=>c[0]==='report')[1];assert.equal(report.inputTokens,2000);assert.ok(report.chargedMicros>=40000);
});
test('finder stays off without a key, and a failed call keeps the reservation charged',async t=>{
 assert.equal(createWebPriceFinder({apiKey:undefined,store:budget()}),null);
 const store=budget();
 const find=createWebPriceFinder({apiKey:'test',store,fetchImpl:async()=>new Response('no',{status:500})});
 await assert.rejects(find({item:item2,regions:['iraq']}),e=>e.code==='AI_PROVIDER_UNAVAILABLE');
 assert.equal(store.calls.find(c=>c[0]==='report')[1].providerError,'PROVIDER_ERROR');
});
