// Full cycle through the GENERATED bot/single/worker.js with a local SQLite D1 stand-in and an in-memory KV.
// Real code paths: session, executor, CORE (repo reference data), /office/decide, decision binding, signed device.
// Simulated: the tender cache contents, the assistant evaluation text, and the device (signed JS client here;
// tests/aqsa-adapter-ps.check.mjs drives the real PowerShell adapter).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import worker from '../bot/single/worker.js';
import {sqliteD1,MemoryKV} from './helpers/d1.mjs';
import {memoryDecisionGate} from './helpers/gate.mjs';
import {gateStub,readGateState} from '../bot/cloudflare/aqsa-integration/decision-gate.mjs';
import {signDevice} from '../bot/cloudflare/aqsa-executor/crypto.mjs';
import {verifyPackageAuthorization,recordBoundDecision} from '../bot/cloudflare/aqsa-integration/decisions.mjs';
const ORIGIN='https://office.test',DEVICE_SECRET='device-secret-for-tests-only-0123456789abcdef';
const tenders=[
 {id:'T100',title:'تجهيز كيبل نحاس 1×95 ملم² وحافظة قابلو لشبكات 11 كف',entity:'مديرية توزيع كهرباء كركوك',gov:'كركوك',close:'2099-03-01 12:00',number:'4/2099',cost:'500000000',cur:'IQD'},
 {id:'T200',title:'تنظيف بنايات',entity:'جهة ثانية',gov:'كركوك',close:'2099-04-01 12:00',number:'5/2099',cost:'',cur:'IQD'}];
function setup(){
 const {db,adapter}=sqliteD1();
 const kv=new MemoryKV({itp:JSON.stringify({at:Date.now(),items:tenders}),
  'ai:jobs':JSON.stringify([{id:'a1',to:'claude', title:'قيّم T100',purpose:'tender_analysis',ref:{tender:'T100'},status:'done',result:'الحكم: ندخل بشرط تخويل المصنع، بعد مراجعة شروط المناقصة وتقييم الأهلية والكلفة ومدة التنفيذ والغرامات والمستندات المطلوبة.'.repeat(2),at:1,upd:2}])});
 const env={AQSA_LIVE_ENABLED:'1',AQSA_LIVE_DB:adapter,OFFICE_KV:kv,AQSA_SESSION_SECRET:'s'.repeat(48),AQSA_COMPANY_ID:'aqsa-alfurat',
  AQSA_LIVE_ORIGIN:ORIGIN,OFFICE_PIN:'owner-pin-test',MANAGER_PIN:'manager-pin-test',AQSA_DEVICE_ID:'office-laptop',AQSA_DEVICE_SECRET:DEVICE_SECRET,
  AQSA_DEVICE_OPS:'device_status,draft_tender_request'};
 env.AQSA_DECISION_GATE=memoryDecisionGate(env);
 const strong=(x)=>readGateState(env.AQSA_DECISION_GATE,x);
 const setGate=(decision,row,company='aqsa-alfurat',tender='T100')=>{
   env.AQSA_DECISION_GATE.set(JSON.stringify([company,tender]),{decision,decision_id:row.decision_id});
 };
 const calls=[];const realFetch=globalThis.fetch;globalThis.fetch=async u=>{calls.push(String(u));return new Response('{}');};
 const ctx={waitUntil(){}};
 const call=(path,opts={})=>worker.fetch(new Request(ORIGIN+path,opts),env,ctx);
 const login=async pin=>{const r=await call('/api/aqsa/v1/session/login',{method:'POST',headers:{origin:ORIGIN,'content-type':'application/json'},body:JSON.stringify({pin})});
  assert.equal(r.status,200);return {cookie:r.headers.get('set-cookie').split(';')[0],csrf:(await r.json()).csrf_token};};
 const turn=async(s,text,conversation='c1',request_id=crypto.randomUUID(),extras={})=>{
  const r=await call('/api/aqsa/v1/assistant/turn',{method:'POST',headers:{origin:ORIGIN,cookie:s.cookie,'x-aqsa-csrf':s.csrf,'content-type':'application/json'},
   body:JSON.stringify({request_id,conversation_id:conversation,text,client:'aqsa-live',...extras})});
  return {status:r.status,body:await r.json(),request_id};};
 const device=async(action,data={},{nonce=crypto.randomUUID(),secret=DEVICE_SECRET}={})=>{
  const path='/api/aqsa/v1/agent/'+action,raw=JSON.stringify(data),ts=String(Math.floor(Date.now()/1000));
  const sig=await signDevice({secret,method:'POST',path,body:raw,timestamp:ts,nonce});
  const r=await call(path,{method:'POST',headers:{'x-aqsa-device-id':'office-laptop','x-aqsa-timestamp':ts,'x-aqsa-nonce':nonce,'x-aqsa-signature':sig},body:raw});
  return {status:r.status,body:await r.json()};};
 const decide=(decision,tender='T100',pin='manager-pin-test')=>call('/office/decide',{method:'POST',headers:{'X-Office-Pin':pin,'content-type':'application/json'},body:JSON.stringify({tender,title:'t',decision,...(decision==='enter'?{analysis_job_id:'a1',analysis_reviewed:true}:{})})});
 return {db,kv,env,call,login,turn,device,decide,calls,strong,setGate,done(){globalThis.fetch=realFetch;db.close();}};
}
test('login → voice text → select → analyze → manager decision → unnumbered draft → signed device → confirmed result',async t=>{
 const k=setup();t.after(()=>k.done());
 assert.equal((await k.call('/api/aqsa/v1/tenders')).status,401,'not signed in');
 const harith=await k.login('owner-pin-test'),hussein=await k.login('manager-pin-test');
 assert.equal((await k.turn(harith,'دور مناقصات كركوك')).body.data.items.length,2);
 assert.equal((await k.turn(harith,'الأولى')).body.data.tender_id,'T100');
 const analysis=(await k.turn(harith,'حلللي هاي المناقصة')).body.data.details;
 assert.equal(analysis.company_id,'aqsa-alfurat');assert.equal(analysis.eligibility_verdict,'not_decidable_from_announcement');
 assert.ok(analysis.study_checklist.every(x=>x.status==='not_in_announcement'));assert.equal(analysis.can_submit,false);
 const cost=(await k.turn(harith,'احسب الكلفة')).body.data.result;
 assert.equal(cost.completeness,'incomplete');assert.equal(cost.estimated_bid_total,null,'no misleading total');
 assert.ok(cost.reference_prices.some(p=>p.spec.includes('كيبل نحاس')),'Harith reference price matched');
 assert.ok(cost.reference_prices.every(p=>p.use==='reference_only_not_a_quote'));
 assert.equal(cost.deductions.lines[0].amount,'13500000','2.7% of the announced 500M');assert.equal(cost.deductions.final_total,null);
 const suppliers=(await k.turn(harith,'شنو الموردين')).body.data.result;
 assert.deepEqual(suppliers.results,[]);assert.deepEqual(suppliers.missing,['no_recorded_supplier_for_this_tender']);
 assert.equal((await k.turn(harith,'نعم موافق')).body.data.kind,'voice_approval_rejected');
 assert.equal((await k.turn(harith,'ندخل المناقصة')).body.data.kind,'decision_channel');
 const blocked=(await k.turn(harith,'جهز حزمة مناقصة')).body;assert.equal(blocked.data.authorization.reason,'strong_decision_gate_closed');
 assert.equal((await k.decide('enter','T100','owner-pin-test')).status,403,'Harith cannot take the management decision');
 assert.equal((await (await k.decide('skip')).json()).decision.bound.ok,false);
 assert.equal((await k.turn(harith,'جهز حزمة مناقصة')).body.data.authorization.reason,'manager_skip_or_binding_pending');
 const dec=await (await k.decide('enter')).json();assert.equal(dec.decision.bound.ok,true);assert.equal(dec.decision.bound.company,'aqsa-alfurat');
 assert.equal((await k.turn(hussein,'دور مناقصات كركوك','m')).status,200);await k.turn(hussein,'الأولى','m');
 assert.match((await k.turn(hussein,'جهز حزمة مناقصة','m')).body.speech_text,/لحارث بس/,'the manager decides, Harith prepares');
 const queued=await k.turn(harith,'جهز حزمة مناقصة');assert.equal(queued.body.job.state,'queued');assert.equal(queued.body.data.kind,'draft_job');
 const replay=await k.turn(harith,'جهز حزمة مناقصة','c1',queued.request_id);assert.equal(replay.body.job.job_id,queued.body.job.job_id,'same request_id → same job');
 const claim=await k.device('claim');assert.equal(claim.body.job.type,'draft_tender_request');
 assert.equal(claim.body.job.params.company_key,'أقصى الفرات');assert.match(claim.body.job.params.binding_hash,/^[a-f0-9]{64}$/);
 assert.equal((await k.device('ack',{job_id:claim.body.job.job_id,lease_token:claim.body.job.lease_token})).status,200);
 assert.equal((await k.device('start',{job_id:claim.body.job.job_id,lease_token:claim.body.job.lease_token})).body.started,true);
 const result={kind:'draft_request',file:'مسودة - 4-2099 - أقصى الفرات.json',folder:'مسودات',numbered:false,printed:false,missing:['boq','prices']};
 assert.equal((await k.device('result',{job_id:claim.body.job.job_id,lease_token:claim.body.job.lease_token,state:'completed',result})).body.state,'completed');
 const job=await (await k.call('/api/aqsa/v1/jobs/'+claim.body.job.job_id,{headers:{cookie:harith.cookie}})).json();
 assert.equal(job.state,'completed');assert.deepEqual(job.result,result);assert.equal(job.type,'draft_tender_request');
 assert.ok(!k.calls.some(u=>!u.startsWith('https://api.telegram.org/')),'only the existing Telegram notice; no AI or other external call');
 const audit=k.db.prepare('SELECT event_type,code FROM aqex_audit').all();
 assert.ok(audit.some(a=>a.event_type==='decision_bound'));assert.ok(!JSON.stringify(audit).includes('pin-test'),'no secrets in audit');
});
test('V2 knowledge commands retain precedence over supplier and document keywords',async t=>{
 const k=setup();t.after(()=>k.done());
 k.env.SUHAIL_BRAIN_V2_ENABLED='1';k.env.SUHAIL_ASSISTANT_V2_BRIDGE_ENABLED='1';
 k.env.SUHAIL_KNOWLEDGE_V2_ENABLED='1';
 k.db.exec(readFileSync(new URL('../bot/cloudflare/suhail-memory/migrations/0002_knowledge_REVIEW_ONLY.sql',import.meta.url),'utf8'));
 k.db.prepare(`INSERT INTO suhail_v2_knowledge VALUES(?,?,?,?,?,?,?,'owner_declared_unverified','company',?,?)`)
  .run('aqsa-alfurat','DEMO_KNOWLEDGE','الموردين وكتاب تخويل','DEMO ONLY synthetic reference',
   'DEMO ONLY fixture','a'.repeat(64),'b'.repeat(64),'harith',1793000000);
 const owner=await k.login('owner-pin-test');
 for(const query of ['الموردين','كتاب تخويل']){
  const result=(await k.turn(owner,'ابحث بمعلومات الشركة عن '+query)).body;
  assert.match(result.speech_text,/لقيت 1 مرجع/);
 }
 assert.equal(k.db.prepare('SELECT COUNT(*) AS n FROM aqex_jobs').get().n,0);
});

test('V2 bridge preserves supplier reads and manager-gated draft execution',async t=>{
 const k=setup();t.after(()=>k.done());
 k.env.SUHAIL_BRAIN_V2_ENABLED='1';k.env.SUHAIL_ASSISTANT_V2_BRIDGE_ENABLED='1';
 const harith=await k.login('owner-pin-test');
 await k.turn(harith,'دور مناقصات كركوك');await k.turn(harith,'الأولى');
 const supplierReply=await k.turn(harith,'شنو الموردين','c1',crypto.randomUUID(),{ai_provider:'openai',ai_mode:'single'});
 assert.equal(supplierReply.status,200,JSON.stringify(supplierReply.body));const suppliers=supplierReply.body;
 assert.equal(suppliers.data.kind,'search_suppliers');
 assert.deepEqual(suppliers.data.result.results,[]);
 const blocked=(await k.turn(harith,'جهز ملفها')).body;
 assert.equal(blocked.data.authorization.authorized,false);
 assert.equal(k.db.prepare('SELECT COUNT(*) AS n FROM aqex_jobs').get().n,0);
 assert.equal((await k.decide('enter')).status,200);
 const hussein=await k.login('manager-pin-test');
 await k.turn(hussein,'دور مناقصات كركوك','manager-v2');await k.turn(hussein,'الأولى','manager-v2');
 assert.match((await k.turn(hussein,'جهز ملفها','manager-v2')).body.speech_text,/لحارث بس/);
 assert.equal(k.db.prepare('SELECT COUNT(*) AS n FROM aqex_jobs').get().n,0);
 const queued=await k.turn(harith,'جهز ملفها');
 assert.equal(queued.body.job.state,'queued');
 const replay=await k.turn(harith,'جهز ملفها','c1',queued.request_id);
 assert.equal(replay.body.job.job_id,queued.body.job.job_id);
 const claim=(await k.device('claim')).body.job;
 assert.equal(claim.type,'draft_tender_request');
 assert.equal((await k.device('ack',{job_id:claim.job_id,lease_token:claim.lease_token})).status,200);
 assert.equal((await k.decide('skip')).status,200);
 assert.equal((await k.device('start',{job_id:claim.job_id,lease_token:claim.lease_token})).status,409);
});

test('R4: manager skip after ACK but before start blocks sensitive Windows draft',async t=>{
 const k=setup();t.after(()=>k.done());
 const harith=await k.login('owner-pin-test');
 await k.turn(harith,'دور مناقصات كركوك');
 await k.turn(harith,'الأولى');
 assert.equal((await k.decide('enter')).status,200);
 const queued=await k.turn(harith,'جهز حزمة مناقصة');
 assert.equal(queued.body.job.state,'queued');
 const claim=(await k.device('claim')).body.job;
 assert.equal((await k.device('ack',{job_id:claim.job_id,lease_token:claim.lease_token})).status,200);
 assert.equal((await k.decide('skip')).status,200,'manager skip is committed via strong gate');
 const blocked=await k.device('start',{job_id:claim.job_id,lease_token:claim.lease_token});
 assert.equal(blocked.status,409);
 assert.equal(blocked.body.error,'AUTHORIZATION_REVOKED_BEFORE_START');
 const done=await k.device('result',{job_id:claim.job_id,lease_token:claim.lease_token,state:'completed',
   result:{kind:'draft_request',file:'test.json',folder:'مسودات',numbered:false,printed:false,missing:[]}});
 assert.equal(done.status,409,'ACK alone does not prove execution start');
 const lookup=await k.call('/api/aqsa/v1/jobs/'+claim.job_id,{headers:{cookie:harith.cookie}});
 assert.notEqual((await lookup.json()).state,'completed');
});
test('R4: a confirmed start is single-use, ambiguous retries cannot acquire a second permission',async t=>{
 const k=setup();t.after(()=>k.done());
 const harith=await k.login('owner-pin-test');
 await k.turn(harith,'دور مناقصات كركوك');
 await k.turn(harith,'الأولى');
 assert.equal((await k.decide('enter')).status,200);
 await k.turn(harith,'جهز حزمة مناقصة');
 const job=(await k.device('claim')).body.job;
 assert.equal((await k.device('ack',{job_id:job.job_id,lease_token:job.lease_token})).status,200);
 const first=await k.device('start',{job_id:job.job_id,lease_token:job.lease_token});
 assert.equal(first.status,200);assert.equal(first.body.started,true);
 const again=await k.device('start',{job_id:job.job_id,lease_token:job.lease_token});
 assert.equal(again.status,409);
 assert.equal(again.body.error,'START_ALREADY_RESERVED_RECONCILE');
 // A later skip cannot retroactively undo work for which start permission was issued.
 assert.equal((await k.decide('skip')).status,200);
 const result=await k.device('result',{job_id:job.job_id,lease_token:job.lease_token,state:'completed',
   result:{kind:'draft_request',file:'test.json',folder:'مسودات',numbered:false,printed:false,missing:[]}});
 assert.equal(result.status,200,'receipt remains reconcilable after skip; do not claim retrospective cancellation');
});
test('decision is voided by tender change, analysis change, other company, later "skip" or expiry',async t=>{
 const k=setup();t.after(()=>k.done());
 const now=Math.floor(Date.now()/1000);
 const rowEnter=await recordBoundDecision(k.env.AQSA_LIVE_DB,k.kv,{tenderId:'T100',companyId:'aqsa-alfurat',decision:'enter',now,analysisJobId:'a1',analysisReviewed:true});
 k.setGate('enter',rowEnter);
 const v=(over={},at=now)=>verifyPackageAuthorization(k.env.AQSA_LIVE_DB,k.kv,{tender_id:'T100',company_id:'aqsa-alfurat',...over},at,k.strong);
 assert.equal((await v()).authorized,true);
 assert.equal((await v({company_id:'other-company'})).reason,'strong_decision_gate_closed');
 assert.equal((await v({},now+15*86400)).reason,'decision_expired');
 const items=structuredClone(tenders);items[0].close='2099-03-05 12:00';await k.kv.put('itp',JSON.stringify({at:Date.now(),items}));
 assert.equal((await v()).reason,'tender_changed_since_decision');
 await k.kv.put('itp',JSON.stringify({at:Date.now(),items:tenders}));assert.equal((await v()).authorized,true);
 await k.kv.put('ai:jobs',JSON.stringify([{id:'a2',ref:{tender:'T100'},status:'done',result:'حكم جديد: لا ندخل',upd:9}]));
 assert.equal((await v()).reason,'analysis_changed_since_decision');
 k.db.prepare("UPDATE aqsa_decisions SET company_id='aqsa-alfurat', tender_version='x'").run();
 assert.equal((await v()).reason,'decision_record_altered');
 const rowSkip=await recordBoundDecision(k.env.AQSA_LIVE_DB,k.kv,{tenderId:'T100',companyId:'aqsa-alfurat',decision:'skip',now:now+1});
 k.setGate('skip',rowSkip);
 assert.equal((await v({},now+2)).reason,'manager_skip_or_binding_pending');
});
test('D1 fails while manager skips: route returns 503, no false KV acceptance, guard blocks old enter',async t=>{
 const k=setup();t.after(()=>k.done());
 assert.equal((await k.decide('enter')).status,200);
 const previously=await k.kv.get('dec:list');
 const original=k.env.AQSA_LIVE_DB;
 k.env.AQSA_LIVE_DB={
   prepare(sql){
     if(sql.includes('INSERT INTO aqsa_decisions'))return {bind(){return {async run(){throw Error('D1_TEST_OUTAGE')}}}};
     return original.prepare(sql);
   }
 };
 const failed=await k.decide('skip');
 assert.equal(failed.status,503);
 const body=await failed.json();
 assert.equal(body.ok,false);
 assert.equal(body.error,'MANAGEMENT_DECISION_NOT_CONFIRMED');
 assert.equal(await k.kv.get('dec:list'),previously,'no successful manager decision is advertised');
 const authorization=await verifyPackageAuthorization(original,k.kv,
   {tender_id:'T100',company_id:'aqsa-alfurat'},Math.floor(Date.now()/1000),k.strong);
 assert.equal(authorization.authorized,false);
 assert.equal(authorization.reason,'strong_decision_gate_closed');
});
test('device: wrong signature, replay, unknown device, reused credential and disabled operations are refused',async t=>{
 const k=setup();t.after(()=>k.done());
 assert.equal((await k.device('heartbeat',{},{secret:'x'.repeat(48)})).status,401);
 const nonce=crypto.randomUUID();assert.equal((await k.device('heartbeat',{},{nonce})).status,200);
 assert.equal((await k.device('heartbeat',{},{nonce})).body.error,'DEVICE_REPLAY');
 k.env.AQSA_DEVICE_SECRET=k.env.OFFICE_PIN='same-secret-reused-as-pin-0123456789';
 assert.equal((await k.device('heartbeat',{},{secret:'same-secret-reused-as-pin-0123456789'})).status,401,'device key equal to the office PIN is rejected');
 k.env.AQSA_DEVICE_SECRET=DEVICE_SECRET;k.env.OFFICE_PIN='owner-pin-test';k.env.AQSA_DEVICE_OPS='';
 const harith=await k.login('owner-pin-test');
 assert.match((await k.turn(harith,'تقرير حالة اللابتوب')).body.speech_text,/معطّلة/);
 assert.equal((await k.device('claim')).body.job,null);
});
test('device_status: owner only, result fields are whitelisted',async t=>{
 const k=setup();t.after(()=>k.done());
 const harith=await k.login('owner-pin-test'),hussein=await k.login('manager-pin-test');
 assert.match((await k.turn(hussein,'تقرير حالة اللابتوب','m')).body.speech_text,/لحارث بس/);
 const q=await k.turn(harith,'تقرير حالة اللابتوب');assert.equal(q.body.job.state,'queued');
 const c=(await k.device('claim')).body.job;await k.device('ack',{job_id:c.job_id,lease_token:c.lease_token});
 const bad=await k.device('result',{job_id:c.job_id,lease_token:c.lease_token,state:'completed',result:{computer:'X',password:'leak'}});
 assert.equal(bad.status,400);
 const ok=await k.device('result',{job_id:c.job_id,lease_token:c.lease_token,state:'completed',result:{computer:'DESKTOP-TEST',version:'1.9',battery:'90%',disks:[{drive:'C',free_gb:20.5}],word:true}});
 assert.equal(ok.body.state,'completed');
});
test('owner review list surfaces an uncertain side effect; the manager cannot read it',async t=>{
 const k=setup();t.after(()=>k.done());
 const harith=await k.login('owner-pin-test'),hussein=await k.login('manager-pin-test');
 await k.turn(harith,'دور مناقصات كركوك');await k.turn(harith,'الأولى');await k.decide('enter');
 const q=await k.turn(harith,'جهز حزمة مناقصة');const c=(await k.device('claim')).body.job;
 await k.device('ack',{job_id:c.job_id,lease_token:c.lease_token});
 k.db.prepare('UPDATE aqex_jobs SET lease_until=0').run();
 const r=await (await k.call('/api/aqsa/v1/review',{headers:{cookie:harith.cookie}})).json();
 assert.deepEqual(r.uncertainJobs,[q.body.job.job_id]);
 assert.equal((await k.call('/api/aqsa/v1/review',{headers:{cookie:hussein.cookie}})).status,403);
});
