import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {MemoryStore} from '../../aqsa-executor/memory-store.mjs';
import {D1Store} from '../../aqsa-executor/d1-store.mjs';
import {createDocumentLane,parseTenderCaps} from '../document-lane.mjs';
import {createMemoryResultCache} from '../result-cache.mjs';
import {sqliteD1} from '../../../../tests/helpers/d1.mjs';

const KEY='synthetic-anthropic-key-for-tests-only-0123456789';
const NOW=Date.UTC(2026,10,11,9,0,0)/1000,MONTH='2026-11';
const baseEnv={SUHAIL_DOCUMENT_LANE_ENABLED:'1',ANTHROPIC_API_KEY:KEY,
 SUHAIL_DOCUMENT_LANE_CONFIG:JSON.stringify({models:{study:'claude-sonnet-5-5',light:'claude-haiku-5-5'},maxInputTokens:150000,maxOutputTokens:6000})};
const pdf=(tag='a')=>new TextEncoder().encode(`%PDF-1.4\n%${tag}\n1 0 obj <</Type /Page>> endobj\n%%EOF`);
const study={recipe_id:null,tender:{number:'8/2026',entity:'شركة غاز الشمال',title:'كنس وتنظيف',closing:'2026-11-05',closing_time:null,
 estimated_cost:null,validity_days:120,performance_pct:5,similar_years:null,similar_pct:null,items:[]},contradictions:[],
 eligibility_notes:[],study_text:'دراسة أولية للمناقصة 8/2026: الأهلية، الفلوس، الدفع، الغرامات. الحكم: لا ندخل.',missing_information:[]};
const reply=()=>new Response(JSON.stringify({stop_reason:'end_turn',content:[{type:'text',text:JSON.stringify({study,recipe_proposal:null})}],
 usage:{input_tokens:30000,output_tokens:2000,cache_creation_input_tokens:0,cache_read_input_tokens:0}}),{status:200});
function harness({caps,store=new MemoryStore(),resultCache=null}={}){
 if(store.provisionBudget&&store instanceof MemoryStore)store.provisionBudget(MONTH,5_000_000);
 const calls=[];
 const env={...baseEnv,...(caps===undefined?{}:{SUHAIL_TENDER_BUDGET_CAPS:caps})};
 const lane=createDocumentLane({env,store,fetchImpl:async(u,o)=>{calls.push(o.body);return reply();},now:()=>NOW,staticContext:'ثوابت',resultCache});
 return {store,calls,lane};
}
const run=(lane,over={})=>lane.run({requestId:'req-'+Math.random().toString(36).slice(2,12),tenderId:'T-1',task:'new_study',
 pdf:pdf(),name:'8.pdf',companyId:'aqsa-alfurat',...over});
const caps=n=>JSON.stringify({per_tender_micros:n,per_user_month_micros:3_000_000});

test('flag absent: no extra cap, behaviour unchanged however much the tender already cost',async()=>{
 const {lane,calls,store}=harness();
 for(let i=0;i<3;i++)assert.equal((await run(lane,{pdf:pdf('x'+i)})).ok,true);
 assert.equal(calls.length,3);
 assert.equal(await store.tenderSpentMicros(MONTH,'T-1'),240000); // well past any cap, nothing blocked
});

test('tender cap: over the monthly cap -> TENDER_BUDGET_EXCEEDED with no provider call and no reservation',async()=>{
 const {lane,calls,store}=harness({caps:caps(150000)});
 assert.equal((await run(lane)).ok,true);                 // first call fits
 const reserved=store.budgets.get(MONTH).reservedMicros,usageRows=store.usage.size;
 await assert.rejects(run(lane,{pdf:pdf('b')}),e=>e.code==='TENDER_BUDGET_EXCEEDED'&&e.status===429);
 assert.equal(calls.length,1);
 assert.equal(store.budgets.get(MONTH).reservedMicros,reserved);
 assert.equal(store.usage.size,usageRows);
 // Another tender, same month, is not affected.
 assert.equal((await run(lane,{tenderId:'T-2',pdf:pdf('c')})).ok,true);
});

test('tender cap resets with the month (spend is per tender per month)',async()=>{
 const store=new MemoryStore();store.provisionBudget(MONTH,5_000_000);store.provisionBudget('2026-12',5_000_000);
 const {lane}=harness({caps:caps(150000),store});
 assert.equal((await run(lane)).ok,true);
 await assert.rejects(run(lane,{pdf:pdf('b')}),e=>e.code==='TENDER_BUDGET_EXCEEDED');
 const dec=createDocumentLane({env:{...baseEnv,SUHAIL_TENDER_BUDGET_CAPS:caps(150000)},store,fetchImpl:async()=>reply(),now:()=>NOW+40*86400,staticContext:'ثوابت'});
 assert.equal((await run(dec,{pdf:pdf('d')})).ok,true);
});

test('malformed caps JSON fails closed: the paid call is refused before anything is reserved',async()=>{
 for(const bad of ['{nope','[]','null','{}','{"per_tender_micros":0}','{"per_tender_micros":-5}','{"per_tender_micros":"500000"}',
   '{"per_tender_micros":1.5}','{"per_tender_micros":500000,"extra":1}','']){
  const {lane,calls,store}=harness({caps:bad});
  await assert.rejects(run(lane),e=>e.code==='TENDER_BUDGET_CAPS_INVALID'&&e.status===503,bad);
  assert.equal(calls.length,0);assert.equal(store.usage.size,0);
 }
 assert.throws(()=>parseTenderCaps({SUHAIL_TENDER_BUDGET_CAPS:'x'}));
 assert.equal(parseTenderCaps({}),null);
});

test('caps set but the ledger cannot answer: refused, not silently uncapped',async()=>{
 const store=new MemoryStore();store.provisionBudget(MONTH,5_000_000);
 store.tenderSpentMicros=async()=>{throw Error('D1 down');};
 const {lane,calls}=harness({caps:caps(500000),store});
 await assert.rejects(run(lane),e=>e.code==='TENDER_BUDGET_UNAVAILABLE');
 assert.equal(calls.length,0);
 delete store.tenderSpentMicros;
 const bare={reserveAI:store.reserveAI.bind(store),startAI:store.startAI.bind(store),reportAI:store.reportAI.bind(store)};
 const {lane:l2}=harness({caps:caps(500000),store:bare});
 await assert.rejects(run(l2),e=>e.code==='TENDER_BUDGET_UNAVAILABLE');
});

test('dry_run: estimate range, no provider call, no reservation, no ledger row',async()=>{
 const {lane,calls,store}=harness({caps:caps(500000)});
 const est=await run(lane,{dryRun:true});
 assert.equal(est.ok,true);assert.equal(est.dry_run,true);assert.equal(est.cached,false);
 assert.equal(est.model,'claude-sonnet-5-5');assert.equal(est.tier,'sonnet');
 assert.ok(est.estimate_micros_min>0&&est.estimate_micros_min<=est.estimate_micros_max);
 assert.equal(est.tender_cap_micros,500000);assert.equal(est.would_exceed_tender_cap,false);
 assert.equal(calls.length,0);assert.equal(store.usage.size,0);assert.equal(store.budgets.get(MONTH).reservedMicros,0);
 assert.equal(await store.tenderSpentMicros(MONTH,'T-1'),0);
 // Without the flag the range is still returned (no cap fields).
 const plain=await run(harness().lane,{dryRun:true});
 assert.equal(plain.ok,true);assert.equal('tender_cap_micros' in plain,false);
});

test('dry_run reports a cap overrun without throwing, and cached=true when the result cache has the answer',async()=>{
 const cache=createMemoryResultCache({now:()=>NOW});
 const {lane,calls}=harness({caps:caps(50000),resultCache:cache});
 const over=await run(lane,{dryRun:true});
 assert.equal(over.would_exceed_tender_cap,true);
 const h=harness({resultCache:cache});
 assert.equal((await run(h.lane)).ok,true);
 const hit=await run(h.lane,{dryRun:true});
 assert.equal(hit.cached,true);assert.equal(hit.estimate_micros_max,0);
 assert.equal(h.calls.length,1);assert.equal(calls.length,0);
});

test('D1 tenderSpentMicros sums the real ledger for that tender and month only',async()=>{
 const {adapter}=sqliteD1();
 const store=new D1Store(adapter);
 const rec=(requestId,tenderId,month,cost)=>store.recordTenderCost({requestId,month,tenderId,recipeId:null,entity:null,tier:'sonnet',task:'new_study',
  model:'claude-sonnet-5-5',inputTokens:1,outputTokens:1,cacheReadTokens:0,cacheWriteTokens:0,estimatedCostMicros:cost,batch:false,createdAt:NOW});
 await rec('req-0001','T-1',MONTH,1000);await rec('req-0002','T-1',MONTH,2500);await rec('req-0003','T-2',MONTH,9999);await rec('req-0004','T-1','2026-10',7777);
 assert.equal(await store.tenderSpentMicros(MONTH,'T-1'),3500);
 assert.equal(await store.tenderSpentMicros(MONTH,'T-none'),0);
});

// audit #1: the cap check and the provider call were not atomic; concurrent calls all passed the same check.
for(const [name,mk] of [
 ['memory',()=>{const s=new MemoryStore();s.provisionBudget(MONTH,5_000_000);return s;}],
 ['D1',()=>{const {adapter}=sqliteD1();const s=new D1Store(adapter);return s;}]]){
 test(`audit #1 (${name}): concurrent studies of one tender cannot overrun its cap together`,async()=>{
  const store=mk();if(store instanceof D1Store)await store.provisionBudget(MONTH,5_000_000);
  // Every provider call is held open until all requests passed the check, which reproduces the race.
  let releaseAll;const gate=new Promise(r=>{releaseAll=r;});const calls=[];
  const env={...baseEnv,SUHAIL_TENDER_BUDGET_CAPS:caps(150000)};
  const lane=createDocumentLane({env,store,fetchImpl:async(u,o)=>{calls.push(o.body);await gate;return reply();},now:()=>NOW,staticContext:'ثوابت'});
  const est=(await run(lane,{dryRun:true})).estimate_micros_max;
  assert.ok(est<150000&&est*2>150000,'the cap fits one worst case, not two');
  const all=[run(lane,{pdf:pdf('p1')}),run(lane,{pdf:pdf('p2')}),run(lane,{pdf:pdf('p3')})].map(p=>p.then(v=>({ok:v.ok}),e=>({code:e.code})));
  await new Promise(r=>setTimeout(r,20));releaseAll();
  const out=await Promise.all(all);
  assert.equal(out.filter(o=>o.ok).length,1);
  assert.equal(out.filter(o=>o.code==='TENDER_BUDGET_EXCEEDED').length,2);
  assert.equal(calls.length,1);
  // The winning hold was replaced by the real cost (not left at the estimate) and the ledger stays under the cap.
  assert.equal(await store.tenderSpentMicros(MONTH,'T-1'),80000);
 });
}

test('audit #1: a hold whose call was refused by the monthly budget is released; a provider failure keeps it',async()=>{
 const store=new MemoryStore();store.provisionBudget(MONTH,1);              // monthly cap too small
 const lane=createDocumentLane({env:{...baseEnv,SUHAIL_TENDER_BUDGET_CAPS:caps(5_000_000)},store,fetchImpl:async()=>assert.fail('not sent'),now:()=>NOW,staticContext:'ثوابت'});
 const r=await run(lane);
 assert.deepEqual([r.ok,r.fallback],[false,'rules_only']);
 assert.equal(await store.tenderSpentMicros(MONTH,'T-1'),0);
 const s2=new MemoryStore();s2.provisionBudget(MONTH,5_000_000);
 const lane2=createDocumentLane({env:{...baseEnv,SUHAIL_TENDER_BUDGET_CAPS:caps(5_000_000)},store:s2,
  fetchImpl:async()=>new Response('{}',{status:500}),now:()=>NOW,staticContext:'ثوابت'});
 await assert.rejects(run(lane2),e=>e.code==='AI_PROVIDER_UNAVAILABLE');
 assert.ok(await s2.tenderSpentMicros(MONTH,'T-1')>0,'the provider may bill a failed call: its hold stays');
});
