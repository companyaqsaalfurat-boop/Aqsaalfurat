import test from 'node:test';
import assert from 'node:assert/strict';
import {sqliteD1} from './helpers/d1.mjs';
import {D1Store} from '../bot/cloudflare/aqsa-executor/d1-store.mjs';
import {MemoryStore} from '../bot/cloudflare/aqsa-executor/memory-store.mjs';
import {createSuhailV2Routes} from '../bot/cloudflare/aqsa-integration/suhail-v2.mjs';
import {createDocumentLane} from '../bot/cloudflare/suhail-brain/document-lane.mjs';

const NOW=Date.UTC(2026,9,28,12,0,0)/1000,MONTH='2026-10';
const KEY='synthetic-anthropic-key-for-tests-only-0123456789';
const env={SUHAIL_DOCUMENT_LANE_ENABLED:'1',ANTHROPIC_API_KEY:KEY,
 SUHAIL_DOCUMENT_LANE_CONFIG:JSON.stringify({models:{study:'claude-sonnet-5-5',light:'claude-haiku-5-5'},maxInputTokens:150000,maxOutputTokens:6000})};
const rec=(over={})=>({requestId:'req-00000001',month:MONTH,tenderId:'t-1',recipeId:null,entity:'جهة',tier:'sonnet',task:'new_study',
 model:'claude-sonnet-5-5',inputTokens:10,outputTokens:5,cacheReadTokens:0,cacheWriteTokens:0,estimatedCostMicros:900,batch:false,createdAt:NOW,...over});

test('D1 schema 003 stores costs idempotently and reports per tender, entity and tier',async()=>{
 const {adapter}=sqliteD1();
 const store=new D1Store(adapter);
 await store.recordTenderCost(rec());
 await store.recordTenderCost(rec()); // replay: same request_id, no double count
 await store.recordTenderCost(rec({requestId:'req-00000002',tenderId:'t-2',tier:'haiku',estimatedCostMicros:100,createdAt:NOW+1}));
 await store.recordTenderCost(rec({requestId:'rules-00000003',tenderId:'t-3',tier:'rules',task:'rules',model:null,estimatedCostMicros:0,createdAt:NOW+2}));
 await store.recordTenderCost(rec({requestId:'req-00000004',month:'2026-09',tenderId:'old'}));
 const report=await store.tenderCostReport(MONTH);
 assert.equal(report.total_micros,1000);
 assert.deepEqual(report.tenders.map(t=>t.tender_id),['t-1','t-2','t-3']);
 assert.deepEqual(report.by_tier,{sonnet:{runs:1,cost_micros:900},haiku:{runs:1,cost_micros:100},rules:{runs:1,cost_micros:0}});
 assert.equal(report.entities[0].tenders,3);
 await assert.rejects(()=>store.recordTenderCost(rec({requestId:'rules-00000009',tier:'rules',estimatedCostMicros:5})),/INVALID_COST_RECORD/);
 await assert.rejects(()=>store.recordTenderCost(rec({requestId:'x'})),/INVALID_COST_RECORD/);
 await assert.rejects(()=>store.recordTenderCost(rec({tier:'opus'})),/INVALID_COST_RECORD/);
});

function routes({role='owner',lane=null,store=new MemoryStore()}={}){
 store.provisionBudget(MONTH,5_000_000);
 const verifySession=async(_request,{mutation})=>{
  if(role==='none')throw Object.assign(new Error('NOT_AUTHENTICATED'),{code:'NOT_AUTHENTICATED',status:401});
  return {userId:'u1',role,companyId:'c1',mutation};
 };
 return {store,api:createSuhailV2Routes({verifySession,store,now:()=>NOW,documentLane:lane})};
}
const post=(path,body)=>new Request('https://x.test'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
const pdfB64=Buffer.from('%PDF-1.4\n1 0 obj <</Type /Page>> endobj\n%%EOF').toString('base64');
const study={recipe_id:null,tender:{number:'1/2026',entity:'جهة',title:'مشروع',closing:'2026-11-05',closing_time:null,estimated_cost:null,
 validity_days:null,performance_pct:null,similar_years:null,similar_pct:null,items:[]},contradictions:[],eligibility_notes:[],
 study_text:'دراسة أولية للمناقصة: الأهلية، الفلوس، الدفع، الغرامات، المدة، الضمانات. الحكم: لا ندخل.',missing_information:[]};
const body=over=>({request_id:'r0000001',tender_id:'t-1',name:'t.pdf',task:'new_study',pdf_base64:pdfB64,consent:'I_APPROVE_PAID_AI_REQUEST',...over});

test('cost ledger endpoint is owner-only and returns the monthly report',async()=>{
 const {api,store}=routes();
 await store.recordTenderCost(rec());
 const res=await api.fetch(new Request('https://x.test/api/aqsa/v1/suhail/ai/tender-costs'));
 assert.equal(res.status,200);
 const data=await res.json();
 assert.equal(data.month,MONTH);assert.equal(data.total_micros,900);assert.equal(data.tenders[0].tender_id,'t-1');
 const director=routes({role:'director'});
 assert.equal((await director.api.fetch(new Request('https://x.test/api/aqsa/v1/suhail/ai/tender-costs'))).status,403);
 assert.equal((await api.fetch(new Request('https://x.test/api/aqsa/v1/suhail/ai/tender-costs?month=2026-13'))).status,400);
 assert.equal((await api.fetch(new Request('https://x.test/api/aqsa/v1/suhail/ai/tender-costs',{method:'POST'}))).status,405);
});

test('rules-note logs a zero-cost laptop study; director and malformed bodies are refused',async()=>{
 const {api,store}=routes();
 const ok=await api.fetch(post('/api/aqsa/v1/suhail/documents/rules-note',{request_id:'abc12345',tender_id:'t-9',recipe_id:'gas-north-clean',entity:'جهة'}));
 assert.equal(ok.status,200);
 assert.equal((await store.tenderCostReport(MONTH)).by_tier.rules.runs,1);
 assert.equal((await api.fetch(post('/api/aqsa/v1/suhail/documents/rules-note',{request_id:'abc12345',tender_id:'t-9',extra:1}))).status,400);
 const director=routes({role:'director'});
 assert.equal((await director.api.fetch(post('/api/aqsa/v1/suhail/documents/rules-note',{request_id:'abc12345',tender_id:'t'}))).status,403);
});

test('document study route is 503 while the lane is off and never available to the director',async()=>{
 const off=routes();
 const res=await off.api.fetch(post('/api/aqsa/v1/suhail/documents/study',body()));
 assert.equal(res.status,503);assert.equal((await res.json()).error,'SUHAIL_DOCUMENT_LANE_DISABLED');
 const store=new MemoryStore();store.provisionBudget(MONTH,5_000_000);
 const lane=createDocumentLane({env,store,fetchImpl:async()=>assert.fail('no call'),now:()=>NOW});
 const director=routes({role:'director',lane,store});
 assert.equal((await director.api.fetch(post('/api/aqsa/v1/suhail/documents/study',body()))).status,403);
});

test('document study route: consent, schema and size are enforced, then a validated study with no authority comes back',async()=>{
 const store=new MemoryStore();
 let calls=0;
 const fetchImpl=async()=>{calls++;return new Response(JSON.stringify({stop_reason:'end_turn',content:[{type:'text',text:JSON.stringify({study,recipe_proposal:null})}],
  usage:{input_tokens:2000,output_tokens:400}}),{status:200});};
 store.provisionBudget(MONTH,5_000_000);
 const lane=createDocumentLane({env,store,fetchImpl,now:()=>NOW});
 const {api:live}=routes({store,lane});
 assert.equal((await live.fetch(post('/api/aqsa/v1/suhail/documents/study',body({consent:'yes'})))).status,422);
 assert.equal((await live.fetch(post('/api/aqsa/v1/suhail/documents/study',body({unexpected:1})))).status,400);
 assert.equal((await live.fetch(post('/api/aqsa/v1/suhail/documents/study',body({pdf_base64:'***'})))).status,400);
 assert.equal((await live.fetch(post('/api/aqsa/v1/suhail/documents/study',body({task:'new_study',pdf_base64:Buffer.from('not a pdf').toString('base64')})))).status,400);
 assert.equal(calls,0);
 const res=await live.fetch(post('/api/aqsa/v1/suhail/documents/study',body()));
 assert.equal(res.status,200);
 const data=await res.json();
 assert.equal(data.ok,true);assert.equal(data.requires_human_approval,true);
 assert.equal(data.study.authorized_to_build,false);assert.equal(data.study.manager_decision_required,true);
 assert.equal(JSON.stringify(data).includes(KEY),false);
 assert.equal(calls,1);
});

test('document study route: dry_run needs no consent, spends nothing; a capped tender is refused with 429',async()=>{
 const store=new MemoryStore();let calls=0;
 const fetchImpl=async()=>{calls++;return new Response(JSON.stringify({stop_reason:'end_turn',content:[{type:'text',text:JSON.stringify({study,recipe_proposal:null})}],
  usage:{input_tokens:2000,output_tokens:400}}),{status:200});};
 store.provisionBudget(MONTH,5_000_000);
 const lane=createDocumentLane({env:{...env,SUHAIL_TENDER_BUDGET_CAPS:JSON.stringify({per_tender_micros:100000})},store,fetchImpl,now:()=>NOW});
 const {api}=routes({store,lane});
 const est=await api.fetch(post('/api/aqsa/v1/suhail/documents/study',body({consent:undefined,dry_run:true})));
 assert.equal(est.status,200);
 const e=await est.json();
 assert.equal(e.dry_run,true);assert.equal(e.cached,false);assert.ok(e.estimate_micros_max>=e.estimate_micros_min&&e.estimate_micros_min>0);
 assert.equal(calls,0);assert.equal(store.usage.size,0);
 assert.equal((await api.fetch(post('/api/aqsa/v1/suhail/documents/study',body({dry_run:'yes'})))).status,400);
 // A real call that fits is allowed; once the ledger holds its cost the same tender is refused without any call.
 assert.equal((await api.fetch(post('/api/aqsa/v1/suhail/documents/study',body()))).status,200);
 await store.recordTenderCost(rec({requestId:'req-00000077',tenderId:'t-1',estimatedCostMicros:95000,createdAt:NOW+5}));
 const over=await api.fetch(post('/api/aqsa/v1/suhail/documents/study',body({request_id:'another-req-1'})));
 assert.equal(over.status,429);assert.equal((await over.json()).error,'TENDER_BUDGET_EXCEEDED');
 assert.equal(calls,1);
});
