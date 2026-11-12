import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sqliteD1} from './helpers/d1.mjs';
import {MemoryStore} from '../bot/cloudflare/aqsa-executor/memory-store.mjs';
import {createBatchLane,customId} from '../bot/cloudflare/suhail-brain/batch-lane.mjs';
import {createBatchQueue,batchSchedule,nightKeyOf,publicMeta} from '../bot/cloudflare/suhail-brain/batch-queue.mjs';
import {createMemoryResultCache} from '../bot/cloudflare/suhail-brain/result-cache.mjs';
import {createSuhailV2Routes} from '../bot/cloudflare/aqsa-integration/suhail-v2.mjs';
import {batchQueueFor,runBatchCron} from '../bot/cloudflare/aqsa-integration/worker.mjs';
import {can} from '../bot/cloudflare/aqsa-integration/policy.mjs';
import {batchStateText,batchReplyText} from '../bot/cloudflare/suhail-app/src/tender-screen-core.mjs';

const KEY='synthetic-anthropic-key-for-tests-only-0123456789';
const mig=n=>readFileSync(new URL('../bot/cloudflare/aqsa-executor/'+n,import.meta.url),'utf8');
const CO='aqsa-alfurat';
const at=(h,m=10,d=12)=>Date.UTC(2026,10,d,h,m,0)/1000;       // 2026-11-<d> hh:mm UTC
const MONTH='2026-11';
const env={SUHAIL_BATCH_ENABLED:'1',ANTHROPIC_API_KEY:KEY,AQSA_COMPANY_ID:CO,
 SUHAIL_BATCH_CONFIG:JSON.stringify({model:'claude-haiku-5-5',maxRequests:3,maxOutputTokens:200})};
const T=(n,extra={})=>({id:'itp-'+n,title:'مناقصة '+n,issuer:'كهرباء كركوك',governorate:'Kirkuk',sector:'كهرباء',estimated_cost:'600000000',deadline:'2026-12-01',...extra});
const verdict=(o={})=>JSON.stringify({fit:'high',needs_study:false,reason:'ضمن اختصاصنا',...o});
const usage={input_tokens:900,output_tokens:60};

function setup({withTable=true,withBudget=true,t0=at(20),resultCache=null,handler}={}){
 const {db,adapter}=sqliteD1();
 if(withTable)db.exec(mig('aqsa_executor_014_batch_queue_REVIEW_ONLY.sql'));
 const mem=new MemoryStore();if(withBudget)mem.provisionBudget(MONTH,5_000_000);
 const clock={t:t0};
 const calls=[];
 const fetchImpl=async(url,o={})=>{calls.push({url,method:o.method??'GET',body:o.body});return handler(url,o,calls);};
 const queue=createBatchQueue({db:adapter,companyId:CO,maxRequests:3,resultCache,now:()=>clock.t});
 const lane=createBatchLane({env,store:mem,fetchImpl,now:()=>clock.t});
 return {db,adapter,mem,clock,calls,queue,lane,resultCache};
}
const okSubmit=()=>new Response(JSON.stringify({id:'msgbatch_01ABC',processing_status:'in_progress'}),{status:200});

test('flag off: no queue, cron touches nothing (no fetch, no D1), no route',async()=>{
 const poison=new Proxy({},{get(){throw new Error('D1 must not be touched');}});
 const off={AQSA_LIVE_DB:poison,AQSA_COMPANY_ID:CO,OFFICE_KV:{}};
 assert.equal(batchQueueFor(off),null);
 assert.equal(batchQueueFor({...off,SUHAIL_BATCH_ENABLED:'0'}),null);
 let fetched=0;
 assert.deepEqual(await runBatchCron(off,{fetchImpl:async()=>{fetched++;}}),{skipped:'disabled'});
 assert.equal(fetched,0);
 const routes=createSuhailV2Routes({store:{},verifySession:async()=>({role:'owner',companyId:CO,userId:'harith'})});
 const res=await routes.fetch(new Request('https://x/api/aqsa/v1/suhail/batch/queue'));
 assert.ok(res==null||res.status===404);
});

test('flag on but key/config bad: lane switches itself off, nothing throws',async()=>{
 const {adapter}=sqliteD1();
 assert.equal(batchQueueFor({...env,ANTHROPIC_API_KEY:'',AQSA_LIVE_DB:adapter}),null);
 assert.equal(batchQueueFor({...env,SUHAIL_BATCH_CONFIG:'{',AQSA_LIVE_DB:adapter}),null);
 assert.ok(batchQueueFor({...env,AQSA_LIVE_DB:adapter}));
 assert.deepEqual(await runBatchCron({...env,ANTHROPIC_API_KEY:'',AQSA_LIVE_DB:adapter}),{skipped:'not_configured'});
});

test('schedule defaults, overrides and night keys',()=>{
 assert.deepEqual(batchSchedule({}),{windowHourUtc:20,pollMinutes:30});
 assert.deepEqual(batchSchedule({SUHAIL_BATCH_CONFIG:JSON.stringify({windowHourUtc:3,pollMinutes:45})}),{windowHourUtc:3,pollMinutes:45});
 assert.deepEqual(batchSchedule({SUHAIL_BATCH_CONFIG:JSON.stringify({windowHourUtc:99,pollMinutes:5})}),{windowHourUtc:20,pollMinutes:30},'poll never faster than 30 minutes');
 assert.equal(nightKeyOf(at(12),20),'n20261112');
 assert.equal(nightKeyOf(at(20,30),20),'n20261112');
 assert.equal(nightKeyOf(at(21,0),20),'n20261113');
 const m=publicMeta({id:'a',title:'t',secret:'S',pin:'1',entity:'e'});
 assert.deepEqual(Object.keys(m).sort(),['category','closing','cost','entity','gov','key','title']);
});

test('add: queues once, blocks duplicates, enforces the nightly limit, re-queues a failed one',async()=>{
 const h=setup({t0:at(9),handler:()=>assert.fail('no provider call on add')});
 const a=await h.queue.add({tender:T(1),userId:'harith'});
 assert.deepEqual([a.ok,a.already,a.state,a.nightKey],[true,false,'queued','n20261112']);
 assert.equal((await h.queue.add({tender:T(1),userId:'hussein'})).already,true);
 await h.queue.add({tender:T(2),userId:'harith'});await h.queue.add({tender:T(3),userId:'harith'});
 await assert.rejects(()=>h.queue.add({tender:T(4),userId:'harith'}),e=>e.code==='BATCH_QUEUE_FULL');
 await assert.rejects(()=>h.queue.add({tender:{id:'',title:''},userId:'x'}),e=>e.code==='INVALID_TENDER');
 h.db.exec("UPDATE suhail_batch_queue SET status='failed' WHERE tender_key='itp-3'");
 assert.equal((await h.queue.add({tender:T(3),userId:'harith'})).already,false);
 assert.equal((await h.queue.status())['itp-3'].state,'queued');
 assert.equal(h.db.prepare('SELECT COUNT(*) AS n FROM suhail_batch_queue').get().n,3,'nothing is deleted or duplicated');
});

test('missing table: add/status answer BATCH_NOT_READY and the cron tick never throws',async()=>{
 const h=setup({withTable:false,handler:()=>assert.fail('no provider call')});
 await assert.rejects(()=>h.queue.add({tender:T(1),userId:'harith'}),e=>e.code==='BATCH_NOT_READY'&&e.status===503);
 await assert.rejects(()=>h.queue.status(),e=>e.code==='BATCH_NOT_READY');
 const logs=[];
 const out=await h.queue.tick(h.lane,{log:(...a)=>logs.push(a)});
 assert.equal(out.submit.error,'BATCH_NOT_READY');assert.deepEqual(logs,[]);
});

test('routes: roles, session, validation, unknown tender and the missing table',async()=>{
 const h=setup({t0:at(9),handler:()=>assert.fail('no provider call')});
 const mk=who=>createSuhailV2Routes({store:{},batchQueue:h.queue,verifySession:async()=>{if(!who)throw Object.assign(Error('x'),{});return who;},
  businessPorts:{getTender:async id=>id.startsWith('itp-')?T(id.slice(4)):null}});
 const post=(r,body)=>r.fetch(new Request('https://x/api/aqsa/v1/suhail/batch/queue',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}));
 const get=r=>r.fetch(new Request('https://x/api/aqsa/v1/suhail/batch/queue'));
 // not logged in (verifySession throws) and an unknown role are refused, nothing written
 assert.notEqual((await post(mk(null),{tender_id:'itp-1'})).status,200);
 assert.equal((await post(mk({role:'guest',companyId:CO,userId:'g'}),{tender_id:'itp-1'})).status,403);
 assert.equal((await post(mk({role:'owner',userId:'harith'}),{tender_id:'itp-1'})).status,403,'no company = refused');
 assert.equal(h.db.prepare('SELECT COUNT(*) AS n FROM suhail_batch_queue').get().n,0);
 for(const [role,userId] of [['owner','harith'],['director','hussein']]){
  const r=mk({role,companyId:CO,userId});
  const res=await post(r,{tender_id:'itp-'+(role==='owner'?1:2)});
  assert.equal(res.status,200);assert.equal((await res.json()).state,'queued');
 }
 const r=mk({role:'director',companyId:CO,userId:'hussein'});
 assert.equal((await post(r,{tender_id:'bad id'})).status,400);
 assert.equal((await post(r,{tender_id:'zzz-9'})).status,404,'unknown tender');
 assert.equal((await post(r,{tender_id:'itp-99'})).status,200);
 assert.equal((await r.fetch(new Request('https://x/api/aqsa/v1/suhail/batch/queue',{method:'POST',headers:{'content-type':'text/plain'},body:'{}'}))).status,415);
 assert.equal((await r.fetch(new Request('https://x/api/aqsa/v1/suhail/batch/queue',{method:'DELETE'}))).status,405);
 const listed=await (await get(r)).json();
 assert.equal(listed.enabled,true);assert.deepEqual(Object.keys(listed.items).sort(),['itp-1','itp-2','itp-99']);
 // missing table -> 503 BATCH_NOT_READY, not 500
 const g=setup({withTable:false,handler:()=>assert.fail('x')});
 const r2=createSuhailV2Routes({store:{},batchQueue:g.queue,verifySession:async()=>({role:'owner',companyId:CO,userId:'harith'}),businessPorts:{getTender:async()=>T(1)}});
 const res=await post(r2,{tender_id:'itp-1'});
 assert.equal(res.status,503);assert.equal((await res.json()).error,'BATCH_NOT_READY');
 assert.equal((await get(r2)).status,503);
});

test('policy: both roles may queue (legacy and v2); unverified or unknown roles may not',()=>{
 for(const env of [{},{SUHAIL_RBAC_V2:'1'}]){
  assert.equal(can({verified:true,role:'owner'},'op.tenders.batch',env),true);
  assert.equal(can({verified:true,role:'director'},'op.tenders.batch',env),true);
  assert.equal(can({verified:false,role:'owner'},'op.tenders.batch',env),false);
  assert.equal(can({verified:true,role:'intern'},'op.tenders.batch',env),false);
 }
});

test('night submit: window only, one send per night under a D1 lock, only public fields leave',async()=>{
 const h=setup({handler:okSubmit});
 await h.queue.add({tender:{...T(1),secret:'TOP-SECRET'},userId:'harith'});await h.queue.add({tender:T(2),userId:'hussein'});
 h.clock.t=at(19,59);
 assert.equal((await h.queue.tick(h.lane)).submit.skipped,'outside_window');
 h.clock.t=at(20,5);
 const first=await h.queue.tick(h.lane);
 assert.equal(first.submit.sent,2);assert.equal(first.submit.batchId,'msgbatch_01ABC');
 const posts=h.calls.filter(c=>c.method==='POST');assert.equal(posts.length,1);
 assert.equal(posts[0].body.includes('TOP-SECRET'),false);
 // the cron fires again inside the same window: locked, nothing is sent
 h.clock.t=at(20,10);
 assert.equal((await h.queue.tick(h.lane)).submit.skipped,'already_ran');
 assert.equal(h.calls.filter(c=>c.method==='POST').length,1);
 const st=await h.queue.status();assert.equal(st['itp-1'].state,'sent');
 // a tender added after the submit waits for the next night
 const late=await h.queue.add({tender:T(3),userId:'harith'});
 assert.equal(late.nightKey,'n20261113');
});

test('cache first: a tender with a cached verdict is answered without being sent',async()=>{
 const cache=createMemoryResultCache({now:()=>at(20)});
 const h=setup({resultCache:cache,handler:okSubmit});
 await h.queue.add({tender:T(1),userId:'harith'});
 // first night: sent, collected, stored in the cache
 await h.queue.tick(h.lane);
 const results=line('itp-1',verdict());
 h.calls.length=0;
 const h2={...h};
 h.clock.t=at(20,50);
 // collect with a handler that ends the batch
 const lane2=createBatchLane({env,store:h.mem,now:()=>h.clock.t,fetchImpl:async url=>url.endsWith('/results')?new Response(results,{status:200}):
  new Response(JSON.stringify({id:'msgbatch_01ABC',processing_status:'ended',results_url:'https://api.anthropic.com/v1/messages/batches/msgbatch_01ABC/results'}),{status:200})});
 const col=await h.queue.tick(lane2);
 assert.equal(col.collect[0].ready,true);
 assert.equal(cache.rows.size,1,'collected verdicts are stored in the cache');
 // second night: same announcement, queued again by another row (new tender id, identical content)
 h.db.exec("DELETE FROM suhail_batch_queue");   // test-only reset of the queue (not production code)
 const day2=at(20,5,13);h.clock.t=day2;
 await h.queue.add({tender:{...T(1),id:'itp-1'},userId:'harith'});
 let provider=0;
 const lane3=createBatchLane({env,store:h.mem,now:()=>h.clock.t,fetchImpl:async()=>{provider++;return okSubmit();}});
 const out=await h.queue.tick(lane3);
 assert.equal(provider,0,'no provider call for a cached tender');
 assert.equal(out.submit.fromCache,1);
 const st=await h.queue.status();
 assert.equal(st['itp-1'].state,'done');assert.equal(st['itp-1'].note,'cache');assert.equal(st['itp-1'].fit,'high');
});
const line=(key,text)=>JSON.stringify({custom_id:customId(key),result:{type:'succeeded',message:{stop_reason:'end_turn',content:[{type:'text',text}],usage}}});

test('budget refusal: nothing sent, rows stay queued for the next night with a clear state',async()=>{
 const h=setup({withBudget:false,handler:()=>assert.fail('provider must not be called')});
 await h.queue.add({tender:T(1),userId:'harith'});
 const out=await h.queue.tick(h.lane);
 assert.equal(out.submit.skipped,'budget');assert.equal(h.calls.length,0);
 const st=await h.queue.status();
 assert.deepEqual([st['itp-1'].state,st['itp-1'].note,st['itp-1'].night_key],['queued','budget','n20261113']);
 assert.match(batchStateText(st['itp-1']),/السقف/);
 // next night with a budget: the carried-over tender is sent
 h.mem.provisionBudget(MONTH,5_000_000);
 h.clock.t=at(20,5,13);
 const lane=createBatchLane({env,store:h.mem,now:()=>h.clock.t,fetchImpl:async()=>okSubmit()});
 assert.equal((await h.queue.tick(lane)).submit.sent,1);
});

test('collect: polls at most every 30 minutes, stores verdicts, marks the rest failed, settles the run',async()=>{
 let ended=false;
 const results=[line('itp-1',verdict()),line('itp-2','not json')].join('\n');
 const h=setup({handler:(url,o)=>{
  if(o.method==='POST')return okSubmit();
  if(url.endsWith('/results'))return new Response(results,{status:200});
  return new Response(JSON.stringify({id:'msgbatch_01ABC',processing_status:ended?'ended':'in_progress',
   results_url:'https://api.anthropic.com/v1/messages/batches/msgbatch_01ABC/results'}),{status:200});
 }});
 await h.queue.add({tender:T(1),userId:'harith'});await h.queue.add({tender:T(2),userId:'harith'});
 await h.queue.tick(h.lane);
 h.calls.length=0;
 h.clock.t=at(20,20);                                           // < 30 min after submit: no poll
 assert.deepEqual((await h.queue.tick(h.lane)).collect,[]);assert.equal(h.calls.length,0);
 h.clock.t=at(20,41);                                           // due, but not ended yet
 assert.equal((await h.queue.tick(h.lane)).collect[0].ready,false);
 h.clock.t=at(20,50);                                           // < 30 min after the last poll
 assert.deepEqual((await h.queue.tick(h.lane)).collect,[]);
 ended=true;h.clock.t=at(21,12);
 const done=await h.queue.tick(h.lane);
 assert.deepEqual([done.collect[0].ready,done.collect[0].done,done.collect[0].failed],[true,1,1]);
 const st=await h.queue.status();
 assert.deepEqual([st['itp-1'].state,st['itp-1'].fit,st['itp-1'].reason],['done','high','ضمن اختصاصنا']);
 assert.equal(st['itp-2'].state,'failed');
 assert.equal(h.db.prepare("SELECT status FROM suhail_batch_runs").get().status,'done');
 assert.ok(h.db.prepare("SELECT cost_micros FROM suhail_batch_queue WHERE tender_key='itp-1'").get().cost_micros>0);
 assert.match(batchStateText(st['itp-1']),/^جاهزة · الملاءمة: مناسبة · ضمن اختصاصنا$/);
 // finished runs are not polled again
 h.calls.length=0;h.clock.t=at(23,0);
 assert.deepEqual((await h.queue.tick(h.lane)).collect,[]);assert.equal(h.calls.length,0);
});

test('a provider error during submit is logged, locked for the night, and rows move to the next night',async()=>{
 const h=setup({handler:()=>new Response('{}',{status:500})});
 await h.queue.add({tender:T(1),userId:'harith'});
 const logs=[];
 const out=await h.queue.tick(h.lane,{log:(...a)=>logs.push(a)});
 assert.equal(out.submit.error,'AI_PROVIDER_UNAVAILABLE');assert.equal(logs.length,1);
 assert.equal((await h.queue.status())['itp-1'].night_key,'n20261113');
 assert.equal(h.db.prepare("SELECT status FROM suhail_batch_runs").get().status,'failed');
 assert.equal((await h.queue.tick(h.lane)).submit.skipped,'already_ran');
});

test('UI texts are plain Iraqi strings (rendered with textContent only)',()=>{
 assert.equal(batchReplyText({ok:true,already:false}),'انضافت لدراسة الليلة');
 assert.equal(batchReplyText({error:'BATCH_NOT_READY'}),'الميزة ما مفعّلة بعد');
 assert.equal(batchStateText({state:'queued'}),'بالطابور، تنرسل الليلة');
 assert.equal(batchStateText({state:'sent'}),'انرسلت للدراسة، تنتظر النتيجة');
 assert.match(batchStateText({state:'failed'}),/فشلت/);
 assert.equal(batchStateText(undefined),'');
 const src=readFileSync(new URL('../bot/cloudflare/suhail-app/src/tender-screen.mjs',import.meta.url),'utf8');
 assert.match(src,/\$\("p-bstate"\)\.textContent/);
 assert.equal(/p-bstate"\)\.innerHTML/.test(src),false);
});

test('audit #5: two presses at the same moment on a new tender: one row, both answer ok (no 500)',async()=>{
 const h=setup({t0:at(9),handler:()=>assert.fail('no provider call on add')});
 const [a,b]=await Promise.all([h.queue.add({tender:T(7),userId:'harith'}),h.queue.add({tender:T(7),userId:'hussein'})]);
 assert.deepEqual([a.ok,b.ok],[true,true]);
 assert.deepEqual([a.already,b.already].sort(),[false,true]);
 assert.equal(b.nightKey,a.nightKey);
 assert.equal(h.db.prepare("SELECT COUNT(*) AS n FROM suhail_batch_queue WHERE tender_key='itp-7'").get().n,1);
});

test('audit #6: a submit timeout/unreadable answer is UNCERTAIN: rows are not moved to the next night, never resent automatically',async()=>{
 for(const handler of [()=>{throw new Error('timeout');},()=>new Response('not json',{status:200}),()=>new Response('{}',{status:200})]){
  const h=setup({handler});
  await h.queue.add({tender:T(1),userId:'harith'});
  const logs=[];
  const out=await h.queue.tick(h.lane,{log:(...a)=>logs.push(a)});
  assert.deepEqual([out.submit.error,out.submit.uncertain],['AI_PROVIDER_UNCERTAIN',true]);
  const st=(await h.queue.status())['itp-1'];
  assert.deepEqual([st.state,st.note,st.night_key],['failed','uncertain','n20261112']);
  assert.match(batchStateText(st),/ما معروف انرسلت/);
  assert.equal(h.db.prepare("SELECT status FROM suhail_batch_runs").get().status,'failed');
  // The next night does not pick it up by itself.
  h.calls.length=0;h.clock.t=at(20,10,13);
  assert.equal((await h.queue.tick(h.lane)).submit.sent,0);assert.equal(h.calls.length,0);
  // The reservation stays whole (the provider may bill it).
  assert.equal(h.mem.usage.get('batch-n20261112').providerError!==null,true);
 }
});

test('audit #6: a confirmed provider refusal (4xx) still moves the rows to the next night and they are sent then',async()=>{
 let refuse=true;
 const h=setup({handler:(url,o)=>refuse?new Response('{"error":{"type":"invalid_request_error"}}',{status:400}):okSubmit()});
 await h.queue.add({tender:T(1),userId:'harith'});
 const out=await h.queue.tick(h.lane,{log:()=>{}});
 assert.equal(out.submit.error,'AI_PROVIDER_UNAVAILABLE');assert.equal(out.submit.uncertain,undefined);
 const st=(await h.queue.status())['itp-1'];
 assert.deepEqual([st.state,st.night_key],['queued','n20261113']);
 refuse=false;h.clock.t=at(20,10,13);
 assert.equal((await h.queue.tick(h.lane)).submit.sent,1);
});

// audit #2: submit charges the estimate provisionally; the single reconciliation happens at collect on the real cost.
import {D1Store} from '../bot/cloudflare/aqsa-executor/d1-store.mjs';
for(const [name,mk] of [
 ['D1',o=>{const {db,adapter}=sqliteD1();db.exec(mig('aqsa_executor_009_budget_reconcile_REVIEW_ONLY.sql'));return new D1Store(adapter,o);}],
 ['memory',o=>new MemoryStore(o)]]){
 for(const reconcile of [true,false]){
  test(`audit #2 (${name}, SUHAIL_BUDGET_RECONCILE=${reconcile?1:0}): the batch reservation is settled on the real cost at collect`,async()=>{
   const store=mk({reconcileBudget:reconcile});
   await store.provisionBudget(MONTH,5_000_000);
   let ended=false;
   const results=[line('itp-1',verdict()),line('itp-2',verdict())].join('\n');
   const fetchImpl=async(url,o={})=>{
    if(o.method==='POST')return okSubmit();
    if(url.endsWith('/results'))return new Response(results,{status:200});
    return new Response(JSON.stringify({id:'msgbatch_01ABC',processing_status:ended?'ended':'in_progress',
     results_url:'https://api.anthropic.com/v1/messages/batches/msgbatch_01ABC/results'}),{status:200});
   };
   const lane=createBatchLane({env,store,fetchImpl,now:()=>at(20)});
   const sub=await lane.submit({nightKey:'n20261112',tenders:[publicMeta(T(1)),publicMeta(T(2))]});
   assert.equal(sub.ok,true);
   const afterSubmit=(await store.monthTotal(MONTH)).reservedMicros;
   assert.equal(afterSubmit,sub.estimateMicros,'the worst-case estimate is held until collect');
   ended=true;
   const got=await lane.collect({batchId:sub.batchId,nightKey:'n20261112',keys:['itp-1','itp-2']});
   assert.ok(got.costMicros>0&&got.costMicros<sub.estimateMicros);
   const reserved=(await store.monthTotal(MONTH)).reservedMicros;
   assert.equal(reserved,reconcile?got.costMicros:sub.estimateMicros);
   // A second collect (replay) never reconciles twice.
   await lane.collect({batchId:sub.batchId,nightKey:'n20261112',keys:['itp-1','itp-2']});
   assert.equal((await store.monthTotal(MONTH)).reservedMicros,reserved);
  });
 }
}
