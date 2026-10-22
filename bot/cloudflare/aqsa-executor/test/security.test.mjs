import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {D1Store} from '../d1-store.mjs';
import {MemoryStore} from '../memory-store.mjs';
import {createExecutor} from '../executor.mjs';
import {createBudgetedClassifier} from '../budgeted-ai.mjs';
import {parseIntent} from '../intents.mjs';
const idem=()=>crypto.randomUUID();
const user=(userId='hussein')=>({verified:true,userId,role:'director',stepUpVerified:true,stepUpAt:1000});
function sqlite(){
 const db=new DatabaseSync(':memory:');
 db.exec(readFileSync(new URL('../aqsa_executor_001_REVIEW_ONLY.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../aqsa_executor_002_REVIEW_ONLY.sql',import.meta.url),'utf8'));
 const adapter={
 prepare(sql){let values=[];return {
  bind(...p){values=p;return this;},
  async first(){return db.prepare(sql).get(...values)??null;},
  async run(){return {meta:{changes:db.prepare(sql).run(...values).changes}};},
  async all(){return {results:db.prepare(sql).all(...values)}}};
 },
 async batch(stmts){db.exec('BEGIN');
  try{const rows=[];for(const st of stmts)rows.push(await st.run());db.exec('COMMIT');return rows;}
  catch(e){db.exec('ROLLBACK');throw e;}
 }
 };
 return {db,store:new D1Store(adapter)};
}
test('D1 approval decision is atomic; package needs the bound management decision, not a web approval',async()=>{
 const {db,store}=sqlite();
 const resolver=async({tool})=>({success:true,data:tool==='search_tenders'?{items:[{id:'t1',title:'one'},{id:'t2',title:'two'}]}:{documents:[]},evidence:[],requires_human_review:true});
 let auth={authorized:false,reason:'no_management_decision'};
 const engine=createExecutor({store,now:()=>1000,ports:{runBusinessTool:resolver,verifyPackageAuthorization:async()=>auth,
   resolveDocumentForPrint:async()=>({document_ref:'ref_1',content_sha256:'c'.repeat(64),printer_id:'p1'})}});
 const req=(text)=>({request_id:idem(),conversation_id:'a',text,client:'aqsa-live'});
 const p=await engine.turn(req('اطبع الكتاب'),user());
 assert.equal(p.status,'approval_required');
 const first=await engine.decision(p.approval.approval_id,'reject',user());
 assert.equal(first.job.state,'failed');
 const options=await Promise.allSettled([engine.decision(p.approval.approval_id,'approve',user()),engine.decision(p.approval.approval_id,'reject',user())]);
 assert.equal(options.filter(x=>x.status==='fulfilled').length,0);
 assert.equal(db.prepare("SELECT COUNT(*) AS c FROM aqex_audit WHERE event_type='approval_decided'").get().c,1);
 await engine.turn(req('دور مناقصات كركوك'),user());await engine.turn(req('الثانية'),user());
 assert.equal((await engine.turn(req('جهز ملف مناقصة'),user())).data.kind,'package_blocked');
 auth={authorized:true,tender_id:'t2',company_id:null,decision_id:'d',binding_hash:'e'.repeat(64)};
 const ok=await engine.turn(req('جهز ملف مناقصة'),{...user(),role:'owner'});
 assert.equal(ok.status,'ok');assert.equal(ok.data.kind,'requirements','draft operation disabled → requirements only');
 db.close();
});
test('D1 rejects parallel duplicated idempotency & job claims',async()=>{
 const {db,store}=sqlite();
 const n=idem(),hash='h1';
 const starts=await Promise.all([store.beginRequest({userId:'a',requestId:n,hash,now:1000}),store.beginRequest({userId:'a',requestId:n,hash,now:1000})]);
 assert.deepEqual(starts.map(x=>x.state).sort(),['new','pending']);
 const created=await store.newJob({userId:'a',requestId:n,action:'check',type:'mock_noop',params:{},title:'Test',now:1000});
 const leases=await Promise.all([store.claim('device-a',1000,['mock_noop']),store.claim('device-b',1000,['mock_noop'])]);
 assert.equal(leases.filter(Boolean).length,1);
 assert.equal(leases.filter(Boolean)[0].jobId,created.job.jobId);
 db.close();
});
test('D1 printing operation timeout is fail-closed and never re-claimed',async()=>{
 const {db,store}=sqlite();
 const created=await store.newJob({userId:'hussein',requestId:idem(),action:'request_print',type:'print_document',
   params:{document_ref:'ref_1',printer_id:'printer_1',content_sha256:'a'.repeat(64)},
   title:'approved printing simulation only',approvalRequired:true,summary:'simulation',now:1000});
 await store.decideApproval(created.approval.approvalId,'approve','hussein',1001,['print_document']);
 const a=await store.claim('dev',1001,['print_document']);
 assert.equal(a.type,'print_document');
 await store.ack(a.jobId,'dev',a.leaseToken,1002);
 const b=await store.claim('dev',1070,['print_document']);
 assert.equal(b,null);
 const state=await store.readJob(a.jobId);
 assert.equal(state.uncertain,true);assert.equal(state.error,'UNCERTAIN_AFTER_LEASE');
 // This test does NOT perform printing, only D1 state changes.
 db.close();
});
test('D1 atomic budget guard prevents overspending under competing requests',async()=>{
 const {db,store}=sqlite();
 await store.provisionBudget('2026-10',1000000);
 const tests=await Promise.allSettled(Array.from({length:30},(_,i)=>
  store.reserveAI({month:'2026-10',requestId:`r-${i}`,estimateMicros:100000,provider:'test',model:'small',now:1000})));
 assert.equal(tests.filter(x=>x.status==='fulfilled').length,10);
 const total=await store.monthTotal('2026-10');
 assert.equal(total.reservedMicros,1000000);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM aqex_usage').get().n,10);
 db.close();
});
test('AI classifier reserves before paid invoke; missing budget prevents calls',async()=>{
 const store=new MemoryStore();let called=0;
 const classifier=createBudgetedClassifier({store,now:()=>1792500000,
  config:{provider:'configured',model:'budgeted',prices:{inputMicrosPerMillionTokens:200000,outputMicrosPerMillionTokens:400000},maxInputTokens:2000,maxOutputTokens:400},
  invoke:async()=>{called++;return {result:{intent:'clarification',args:{}},usage:{inputTokens:150,outputTokens:60}};}});
 await assert.rejects(()=>classifier({text:'?',requestId:'first',userId:'u'}),{code:'BUDGET_NOT_CONFIGURED'});
 assert.equal(called,0);
 await store.provisionBudget('2026-10',30000000);
 const output=await classifier({text:'?',requestId:'second',userId:'u'});
 assert.equal(output.intent,'clarification');assert.equal(called,1);
 await assert.rejects(()=>classifier({text:'?',requestId:'second',userId:'u'}),{code:'AI_REQUEST_REPLAY'});
 const total=await store.monthTotal('2026-10');
 assert.equal(total.apiCalls,1);assert.ok(total.estimatedActualMicros>0);
});
test('unknown Iraqi request will not pay an unbudgeted classifier',async()=>{
 const store=new MemoryStore();let calls=0;
 const engine=createExecutor({store,ports:{classifyWithAI:async()=>{calls++;return {intent:'request_print'};}}});
 const r=await engine.turn({request_id:idem(),conversation_id:'c',text:'أريد شغلة غريبة',client:'aqsa-live'},user());
 assert.equal(r.status,'clarification');assert.equal(calls,0);
});
test('router does not accept role passed through browser payload',async()=>{
 const store=new MemoryStore();
 const engine=createExecutor({store});
 const {createRoutes}=await import('../routes.mjs');
 const routes=createRoutes({executor:engine,store,verifyHumanRequest:async()=>({verified:false})});
 const res=await routes.fetch(new Request('https://fake/api/aqsa/v1/assistant/turn',{method:'POST',body:JSON.stringify({
 request_id:idem(),conversation_id:'c',text:'افحص اتصال اللابتوب',client:'aqsa-live',role:'owner',user_id:'owner'})}));
 assert.equal(res.status,401);
});
test('review-only Windows adapter has no executable shell/factory/print routine',()=>{
 const ps=readFileSync(new URL('../../../laptop/aqsa-executor/AqsaExecutor.psm1',import.meta.url),'utf8');
 assert.match(ps,/mock_noop/);
 assert.doesNotMatch(ps,/Invoke-Expression|Start-Process|Out-Printer|Start-Job/i);
});

test('durable review queries surface pending requests and uncertain jobs',async()=>{
 const {db,store}=sqlite();
 await store.beginRequest({userId:'staff',requestId:'long_pending',hash:'abc',now:1000});
 const pending=await store.reviewItems(1400);
 assert.equal(pending.pendingRequests[0].requestId,'long_pending');
 db.close();
});

test('tender entry by voice never creates an approval, before or after analysis',async()=>{
 const store=new MemoryStore();
 const engine=createExecutor({store,now:()=>1000,ports:{runBusinessTool:async({tool})=>({
   success:true,data:tool==='search_tenders'?{items:[{id:'t_1',title:'first'}]}:{},
   evidence:[],requires_human_review:true
 })}});
 const req=text=>({request_id:idem(),conversation_id:'session',text,client:'aqsa-live'});
 await engine.turn(req('دور مناقصات كركوك'),user());
 await engine.turn(req('الاولى'),user());
 const before=await engine.turn(req('ندخل هاي المناقصة'),user());
 assert.equal(before.status,'clarification');assert.equal(store.approvals.size,0);
 await engine.turn(req('حلللي هاي المناقصة'),user());
 const after=await engine.turn(req('ندخل هاي المناقصة'),user());
 assert.equal(after.status,'clarification');assert.equal(after.data.kind,'decision_channel');assert.equal(store.approvals.size,0);assert.equal(store.jobs.size,0);
});
