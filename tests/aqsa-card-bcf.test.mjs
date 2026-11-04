import test from 'node:test';
import assert from 'node:assert/strict';
import {rateTender,ratingConfig} from '../bot/cloudflare/itp-rating/rate.mjs';
import {healthSnapshot,healthAlerts} from '../bot/cloudflare/aqsa-integration/health.mjs';
import {createTenderRegister} from '../bot/cloudflare/aqsa-executor/tender-register.mjs';
import {createSuhailV2Routes} from '../bot/cloudflare/aqsa-integration/suhail-v2.mjs';
const tender={id:'T101',gov:'كركوك',title:'تجهيز معدات',cost:'550000',cur:'IQD'};
test('Card C: green / yellow / red are rules, never an eligibility ruling',()=>{
 assert.equal(rateTender(tender,{completedSimilarWork:false},{gradeCapIqd:'1000000'}).color,'green');
 assert.equal(rateTender({...tender,cost:''},{},{gradeCapIqd:'1000000'}).color,'yellow');
 assert.equal(rateTender({...tender,gov:'البصرة'},{},{gradeCapIqd:'1000000'}).color,'red');
 assert.equal(rateTender({...tender,cost:'2000000'},{},{gradeCapIqd:'1000000'}).color,'red');
 assert.equal(rateTender(tender,{},{gradeCapIqd:null}).color,'yellow');
 assert.equal(rateTender(tender,{},ratingConfig({ITP_SKIP:'["T101"]'})).color,'red');
 assert.ok(rateTender(tender,{}, {gradeCapIqd:1000000}).reasons.some(x=>x.includes('مماثل')));
});
test('Card B: owner health never exposes unique secret values',async()=>{
 const token='UNIQUE_NEVER_SEND_THIS_SECRET_XY98';
 const env={OWNER_ID:token,TG_TOKEN:token,AQSA_DEVICE_OPS:'laptop_command'};
 const db={prepare:()=>({bind(){return this},async first(){return null}})};
 const kv={async get(){return null}};
 const report=await healthSnapshot({env,db,kv,now:()=>Date.parse('2026-11-04T12:00:00Z')});
 assert.equal(JSON.stringify(report).includes(token),false);
 assert.ok(report.checks.some(x=>x.id==='env:TG_TOKEN'&&x.ok));
 assert.ok(report.checks.some(x=>x.id==='permission:laptop_command'&&x.ok));
});
test('Card B: alert fires once on transition, and stays behind flag',async()=>{
 const state=new Map(),kv={get:async k=>state.get(k)??null,put:async(k,v)=>state.set(k,v)};
 const db={prepare:()=>({bind(){return this},async first(){return null}})};
 const messages=[];
 const env={AQSA_HEALTH_ALERTS:'1'};
 const props={env,db,kv,notify:async m=>{messages.push(m);return true;},now:()=>Date.parse('2026-11-04T12:00:00Z')};
 assert.deepEqual(await healthAlerts(props),[]);
 // First run only baselines states; a budget risk is introduced later with a prepared budget row.
 const db2={prepare:sql=>({bind(...params){this.params=params;return this},async first(){if(sql.includes('FROM aqex_budget'))return {limit_micros:100,reserved_micros:90};return null}})};
 const flagged=await healthAlerts({...props,db:db2});
 assert.ok(flagged.includes('budget:month'));
 assert.deepEqual(await healthAlerts({...props,db:db2}),[]);
 assert.equal(messages.length,1);
 assert.deepEqual(await healthAlerts({...props,db:db2,env:{AQSA_HEALTH_ALERTS:'0'}}),[]);
});
test('Card F: owner-only route denies director before calling register',async()=>{
 let called=false;
 const routes=createSuhailV2Routes({store:{},verifySession:async()=>({role:'director',companyId:'c'}),registerProvider:{
  summary:async()=>{called=true;return {tenders:[]}}}});
 const r=await routes.fetch(new Request('https://test.example/api/aqsa/v1/owner/tender-register'));
 assert.equal(r.status,403);assert.equal(called,false);
});
test('Card F: only server-verified company ID can reach register; reads owner records',async()=>{
 let got='';
 const routes=createSuhailV2Routes({store:{},verifySession:async()=>({role:'owner',companyId:'c01',userId:'user'}),registerProvider:{
  summary:async c=>{got=c;return {tenders:[],expiries:[]}}}});
 const r=await routes.fetch(new Request('https://test.example/api/aqsa/v1/owner/tender-register?company_id=other'));
 assert.equal(r.status,200);assert.equal(got,'c01');
});
test('Card F: register rejects invented outcomes and missing winning details',async()=>{
 const fake={prepare(sql){return {bind(){return this},first:async()=>({stage:'seen'}),all:async()=>({results:[]}),run:async()=>({meta:{changes:1}})}},batch:async()=>[]};
 const reg=createTenderRegister(fake);
 await assert.rejects(()=>reg.outcome('company',{tender_id:'a',stage:'lost'},'owner'),/LOSS_WINNER_DETAILS_REQUIRED/);
 await assert.rejects(()=>reg.outcome('company',{tender_id:'a',stage:'won',winning_offer_iqd:2.3},'owner'),/INVALID_TENDER_OUTCOME/);
 assert.equal((await reg.summary('company')).tenders.length,0);
});

test('Card F: historical pricing stays within each entity and needs three verified outcomes',async()=>{
 const data=[
  {entity:'كهرباء كركوك',stage:'lost',estimated_cost_iqd:100000,winning_offer_iqd:90000},
  {entity:'كهرباء كركوك',stage:'won',estimated_cost_iqd:100000,winning_offer_iqd:95000},
  {entity:'كهرباء كركوك',stage:'lost',estimated_cost_iqd:100000,winning_offer_iqd:92000},
  {entity:'كهرباء بغداد',stage:'lost',estimated_cost_iqd:50000,winning_offer_iqd:48000},
  {entity:'كهرباء بغداد',stage:'lost',estimated_cost_iqd:50000,winning_offer_iqd:46000},
  {entity:'',stage:'won',estimated_cost_iqd:10000,winning_offer_iqd:9000}
 ];
 let companyRequested='';
 const db={prepare(sql){return {bind(company){companyRequested=company;return this;},async all(){
  return {results:sql.includes('SELECT entity,stage')?data:[]};}}}};
 const result=await createTenderRegister(db).suggestions('aqsa');
 assert.equal(companyRequested,'aqsa');
 assert.equal(result.ready,true);
 assert.equal(result.entities.length,1);
 assert.equal(result.entities[0].entity,'كهرباء كركوك');
 assert.equal(result.entities[0].count,3);
 assert.equal(result.entities[0].historical_median_vs_estimate_pct,-8);
});
test('Card F: impossible expiry dates are refused rather than normalized',async()=>{
 const db={prepare(){return {bind(){return this},run:async()=>({meta:{changes:1}})}}};
 await assert.rejects(()=>createTenderRegister(db).expiry('aqsa',{
  ref:'G-1',kind:'guarantee',expiry_date:'2026-02-31',amount_iqd:1000}),/INVALID_EXPIRY/);
});
