import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../bot/single/worker.js';
import {sqliteD1,MemoryKV} from './helpers/d1.mjs';
import {memoryDecisionGate} from './helpers/gate.mjs';
import {gateStub,readGateState} from '../bot/cloudflare/aqsa-integration/decision-gate.mjs';
import {recordBoundDecision,verifyPackageAuthorization} from
  '../bot/cloudflare/aqsa-integration/decisions.mjs';

const tenderId='T220',companyId='aqsa-alfurat';
const now=()=>Math.floor(Date.now()/1000);
const source={id:tenderId,title:'Tender simulation',entity:'Example organization',number:'EX/26',close:'2099-09-30 18:00'};
const job={id:'a123',purpose:'tender_analysis',ref:{tender:tenderId},status:'done',result:'Reviewed simulated analysis '.repeat(10)};
function setup(){
 const {db,adapter}=sqliteD1();
 const kv=new MemoryKV({itp:JSON.stringify({at:Date.now(),items:[source]}),'ai:jobs':JSON.stringify([job])});
 const env={AQSA_LIVE_ENABLED:'1',AQSA_LIVE_DB:adapter,OFFICE_KV:kv,AQSA_COMPANY_ID:companyId,
   AQSA_COMPANY_IDS:companyId,MANAGER_PIN:'demo-manager-pin',OFFICE_PIN:'demo-owner-pin'};
 env.AQSA_DECISION_GATE=memoryDecisionGate(env);
 const ids={tender_id:tenderId,company_id:companyId};
 const stub=()=>gateStub(env.AQSA_DECISION_GATE,ids);
 const decide=async decision=>{
   const res=await stub().fetch('https://gate.internal/decide',{method:'POST',
    body:JSON.stringify({tenderId,companyId,decision,analysisJobId:job.id,analysisReviewed:true})});
   return {status:res.status,body:await res.json()};
 };
 const verify=(withKv=kv)=>verifyPackageAuthorization(adapter,withKv,ids,now(),
   x=>readGateState(env.AQSA_DECISION_GATE,x));
 return {db,adapter,kv,env,ids,stub,decide,verify,close:()=>db.close()};
}
test('D1 batch rolls back enter AND audit if the audit INSERT fails',async t=>{
 const k=setup();t.after(k.close);
 const original=k.adapter.prepare.bind(k.adapter);
 const failAudit={...k.adapter,prepare(sql){
  if(sql.includes('INSERT INTO aqex_audit'))return {bind(){return {async run(){throw Error('AUDIT_INSERT_FAILED')}}}};
  return original(sql);
 }};
 await assert.rejects(recordBoundDecision(failAudit,k.kv,
  {tenderId,companyId,decision:'enter',now:now(),analysisJobId:job.id,analysisReviewed:true}),/AUDIT_INSERT_FAILED/);
 assert.equal(k.db.prepare('SELECT COUNT(*) AS total FROM aqsa_decisions').get().total,0);
 assert.equal(k.db.prepare("SELECT COUNT(*) AS total FROM aqex_audit WHERE event_type='decision_bound'").get().total,0);
 assert.equal((await k.verify()).authorized,false);
});
test('LIVE manager decision without D1 returns 503 and does not advertise KV success',async()=>{
 const kv=new MemoryKV();
 const request=new Request('https://example.invalid/office/decide',{method:'POST',
   headers:{'X-Office-Pin':'manager-test','content-type':'application/json'},
   body:JSON.stringify({tender:tenderId,decision:'skip'})});
 const response=await worker.fetch(request,{
   OFFICE_KV:kv,AQSA_LIVE_ENABLED:'1',MANAGER_PIN:'manager-test',OFFICE_PIN:'owner-test',
   AQSA_DECISION_GATE:{idFromName:x=>x,get:()=>({fetch:async()=>Response.json({error:'should_not_reach'})})}
 },{waitUntil(){}});
 assert.equal(response.status,503);
 assert.equal((await response.json()).ok,false);
 assert.equal(kv.map.has('dec:list'),false);
});
test('decision gate keeps skip revoked even when another region reads stale KV',async t=>{
 const k=setup();t.after(k.close);
 const enter=await k.decide('enter');assert.equal(enter.status,200);
 assert.equal((await k.verify()).authorized,true);
 const staleKv=new MemoryKV({itp:JSON.stringify({at:Date.now(),items:[source]}),
   'ai:jobs':JSON.stringify([job])}); // simulates region that has never seen revocation key
 k.env.AQSA_LIVE_DB={}; // Simulate D1 becoming unavailable during skip
 const skip=await k.decide('skip');assert.equal(skip.status,503);
 assert.equal((await readGateState(k.env.AQSA_DECISION_GATE,k.ids)).decision,'pending');
 assert.equal(await staleKv.get(`aqsa:decision:blocked:${companyId}:${tenderId}`),null);
 assert.equal((await k.verify(staleKv)).authorized,false);
 assert.equal((await k.verify(staleKv)).reason,'strong_decision_gate_closed');
});
test('concurrent enter/skip writes are serialized by the per-tender actor',async t=>{
 const k=setup();t.after(k.close);
 const [enter,skip]=await Promise.all([k.decide('enter'),k.decide('skip')]);
 assert.deepEqual([enter.status,skip.status],[200,200]);
 const state=await readGateState(k.env.AQSA_DECISION_GATE,k.ids);
 assert.equal(state.decision,'skip');
 assert.equal((await k.verify()).authorized,false);
 assert.equal(k.db.prepare('SELECT COUNT(*) AS total FROM aqsa_decisions').get().total,2);
 assert.equal(k.db.prepare("SELECT COUNT(*) AS total FROM aqex_audit WHERE event_type='decision_bound'").get().total,2);
});
test('without the strong gate existing D1 enter is NOT sufficient for authorization',async t=>{
 const k=setup();t.after(k.close);
 const enter=await k.decide('enter');assert.equal(enter.status,200);
 const result=await verifyPackageAuthorization(k.adapter,k.kv,k.ids,now());
 assert.equal(result.authorized,false);
 assert.equal(result.reason,'strong_decision_gate_not_configured');
});

test('failed optional legacy-list write cannot turn an accepted LIVE enter into a false 500',async t=>{
 const k=setup();t.after(k.close);
 const put=k.kv.put.bind(k.kv);
 k.kv.put=async (key,value)=>{if(key==='dec:list')throw Error('FEED_KV_FAILED');return put(key,value);};
 const request=new Request('https://office.test/office/decide',{method:'POST',
   headers:{'X-Office-Pin':'demo-manager-pin','content-type':'application/json'},
   body:JSON.stringify({tender:tenderId,decision:'enter',analysis_job_id:job.id,analysis_reviewed:true})});
 const res=await worker.fetch(request,k.env,{waitUntil(){}});
 const body=await res.json();
 assert.equal(res.status,200);
 assert.equal(body.authoritative,true);
 assert.ok(body.warnings?.includes('legacy_decision_list_not_updated'));
 assert.equal((await k.verify()).authorized,true);
});
test('a rejected D1 audit after an earlier enter must close the strong gate',async t=>{
 const k=setup();t.after(k.close);
 assert.equal((await k.decide('enter')).status,200);
 assert.equal((await k.verify()).authorized,true);
 const original=k.adapter.prepare.bind(k.adapter);
 k.env.AQSA_LIVE_DB={...k.adapter,prepare(sql){
   if(sql.includes('INSERT INTO aqex_audit'))return {bind(){return {async run(){throw Error('AUDIT_INSERT_FAILED')}}}};
   return original(sql);
 }};
 const failed=await k.decide('enter');
 assert.equal(failed.status,503);
 assert.equal((await k.verify()).authorized,false);
 assert.equal((await readGateState(k.env.AQSA_DECISION_GATE,k.ids)).decision,'pending');
 assert.equal(k.db.prepare('SELECT COUNT(*) AS total FROM aqsa_decisions').get().total,1);
});
