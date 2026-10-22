import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../bot/single/worker.js';
import {sqliteD1,MemoryKV} from './helpers/d1.mjs';
import {memoryDecisionGate} from './helpers/gate.mjs';
import {signDevice} from '../bot/cloudflare/aqsa-executor/crypto.mjs';
import {spawnSync} from 'node:child_process';
import {readGateState} from '../bot/cloudflare/aqsa-integration/decision-gate.mjs';

const ORIGIN='https://office.test';
const TENDER='T220', COMPANY='aqsa-alfurat';
const ITEM={id:TENDER,title:'Synthetic tender',entity:'Test agency',gov:'كركوك',number:'T-220',close:'2099-01-01 12:00'};
const SECRET='test-device-secret-0123456789abcdef-0123';

function kit(){
 const {db,adapter}=sqliteD1();
 const kv=new MemoryKV({itp:JSON.stringify({at:Date.now(),items:[ITEM]})});
 const env={OFFICE_KV:kv,AQSA_LIVE_ENABLED:'1',AQSA_LIVE_DB:adapter,
  AQSA_COMPANY_ID:COMPANY,AQSA_COMPANY_IDS:COMPANY,OFFICE_PIN:'owner-test-pin',
  MANAGER_PIN:'manager-test-pin',AQSA_SESSION_SECRET:'s'.repeat(48),
  AQSA_LIVE_ORIGIN:ORIGIN,AQSA_DEVICE_ID:'office_laptop',AQSA_DEVICE_SECRET:SECRET,
  AQSA_DEVICE_OPS:'draft_tender_request'};
 env.AQSA_DECISION_GATE=memoryDecisionGate(env);
 const call=(path,pin,body)=>worker.fetch(new Request(ORIGIN+path,{method:'POST',
  headers:{'X-Office-Pin':pin,'content-type':'application/json'},
  body:JSON.stringify(body)}),env,{waitUntil(){}});
 const create=async(purpose='tender_analysis')=>{
  const r=await call('/office/ai','owner-test-pin',{action:'create',to:'claude',
   title:'A deliberately reviewed synthetic analysis',body:'test',purpose,ref:{tender:TENDER}});
  assert.equal(r.status,200);return (await r.json()).job;
 };
 const result=async(jobId)=>{
  const r=await call('/office/ai','owner-test-pin',{action:'result',id:jobId,
   status:'done',result:'Synthetic review: technical qualifications and financial assumptions require human review. '.repeat(3)});
  assert.equal(r.status,200);return (await r.json()).job;
 };
 const decide=(decision,analysisJobId,analysisReviewed=true)=>
  call('/office/decide','manager-test-pin',{tender:TENDER,decision,analysis_job_id:analysisJobId,analysis_reviewed:analysisReviewed});
 const signed=async(action,data={})=>{
  const path='/api/aqsa/v1/agent/'+action,raw=JSON.stringify(data);
  const timestamp=String(Math.floor(Date.now()/1000)),nonce=crypto.randomUUID().replaceAll('-','');
  const signature=await signDevice({secret:SECRET,method:'POST',path,body:raw,timestamp,nonce});
  return worker.fetch(new Request(ORIGIN+path,{method:'POST',headers:{
   'x-aqsa-device-id':'office_laptop','x-aqsa-timestamp':timestamp,
   'x-aqsa-nonce':nonce,'x-aqsa-signature':signature},body:raw}),env,{waitUntil(){}});
 };
 const login=async()=>{
  const r=await worker.fetch(new Request(ORIGIN+'/api/aqsa/v1/session/login',{method:'POST',
   headers:{origin:ORIGIN,'content-type':'application/json'},body:JSON.stringify({pin:'owner-test-pin'})}),env,{waitUntil(){}});
  assert.equal(r.status,200);return {cookie:r.headers.get('set-cookie').split(';')[0],csrf:(await r.json()).csrf_token};
 };
 const turn=async(session,text)=>{
  const r=await worker.fetch(new Request(ORIGIN+'/api/aqsa/v1/assistant/turn',{method:'POST',
   headers:{origin:ORIGIN,cookie:session.cookie,'x-aqsa-csrf':session.csrf,'content-type':'application/json'},
   body:JSON.stringify({request_id:crypto.randomUUID(),conversation_id:'round3',text,client:'aqsa-live'})}),env,{waitUntil(){}});
  assert.equal(r.status,200);return r.json();
 };
 return {db,env,kv,create,result,decide,signed,login,turn,close:()=>db.close()};
}

test('F-01: real /office/ai create T220 retains tender_analysis and manager can enter',async t=>{
 const k=kit();t.after(k.close);
 const job=await k.create();
 assert.equal(job.ref.tender,TENDER);
 assert.equal(job.purpose,'tender_analysis');
 await k.result(job.id);
 const decision=await k.decide('enter',job.id);
 assert.equal(decision.status,200);
 const body=await decision.json();
 assert.equal(body.decision.bound.ok,true);
});

test('F-02: wrong-purpose analysis returns clear 422 (not a misleading D1 outage)',async t=>{
 const k=kit();t.after(k.close);
 const job=await k.create('general');
 await k.result(job.id);
 const r=await k.decide('enter',job.id);
 const body=await r.json();
 assert.equal(r.status,422);
 assert.equal(body.error,'MANAGER_REVIEWED_ANALYSIS_REQUIRED');
 assert.equal(body.operations_must_pause,false);
 const state=await readGateState(k.env.AQSA_DECISION_GATE,{tender_id:TENDER,company_id:COMPANY});
 assert.equal(state.decision,'pending');
});

test('F-03: manager skip after device claim and before ACK prevents any execution approval',async t=>{
 const k=kit();t.after(k.close);
 const evaluation=await k.create();await k.result(evaluation.id);
 assert.equal((await k.decide('enter',evaluation.id)).status,200);
 const session=await k.login();
 await k.turn(session,'دور مناقصات كركوك');
 await k.turn(session,'الأولى');
 const queued=await k.turn(session,'جهز حزمة مناقصة');
 assert.equal(queued.job?.state,'queued');
 const claim=await k.signed('claim');assert.equal(claim.status,200);
 const job=(await claim.json()).job;assert.equal(job?.type,'draft_tender_request');
 const skip=await k.decide('skip');assert.equal(skip.status,200);
 const ack=await k.signed('ack',{job_id:job.job_id,lease_token:job.lease_token});
 assert.equal(ack.status,409);
 assert.equal((await ack.json()).error,'AUTHORIZATION_REVOKED_BEFORE_ACK');
 const state=await k.db.prepare('SELECT state,ack_at,error FROM aqex_jobs WHERE job_id=?').get(job.job_id);
 assert.equal(state.state,'failed');
 assert.equal(state.ack_at,null);
});

test('F-03: a missing decision gate fails closed on ACK without any D1 acknowledgment',async t=>{
 const k=kit();t.after(k.close);
 const evaluation=await k.create();await k.result(evaluation.id);
 assert.equal((await k.decide('enter',evaluation.id)).status,200);
 const session=await k.login();
 await k.turn(session,'دور مناقصات كركوك');
 await k.turn(session,'الأولى');
 const queued=await k.turn(session,'جهز حزمة مناقصة');
 assert.equal(queued.job?.state,'queued');
 const claim=(await (await k.signed('claim')).json()).job;
 assert.ok(claim);
 delete k.env.AQSA_DECISION_GATE;
 const ack=await k.signed('ack',{job_id:claim.job_id,lease_token:claim.lease_token});
 assert.equal(ack.status,503);
 const dbRow=k.db.prepare('SELECT ack_at FROM aqex_jobs WHERE job_id=?').get(claim.job_id);
 assert.equal(dbRow.ack_at,null);
});

test('F-02: a rejected new enter does not silently revoke an earlier valid enter',async t=>{
 const k=kit();t.after(k.close);
 const valid=await k.create();await k.result(valid.id);
 assert.equal((await k.decide('enter',valid.id)).status,200);
 const wrong=await k.create('general');await k.result(wrong.id);
 const r=await k.decide('enter',wrong.id);assert.equal(r.status,422);
 const state=await readGateState(k.env.AQSA_DECISION_GATE,{tender_id:TENDER,company_id:COMPANY});
 assert.equal(state.decision,'enter');
});

test('F-04: a production or placeholder config is refused by staging guard',()=>{
 for(const file of ['wrangler.jsonc','wrangler.staging.template.jsonc']){
  const run=spawnSync(process.execPath,['scripts/verify-staging-config.mjs',file],
   {cwd:process.cwd(),encoding:'utf8'});
  assert.equal(run.status,1);
  assert.match(run.stderr,/STAGING_BLOCKED/);
 }
});
