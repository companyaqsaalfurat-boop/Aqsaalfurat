// Stage-only security regression: genuine Worker routing + SQL stand-in + simulated DO.
// No Cloudflare, Windows device, physical print, external network, or real company data.
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../bot/single/worker.js';
import {sqliteD1,MemoryKV} from './helpers/d1.mjs';
import {memoryDecisionGate} from './helpers/gate.mjs';
import {signDevice} from '../bot/cloudflare/aqsa-executor/crypto.mjs';

const ORIGIN='https://suhail-staging.test';
const ITEM={id:'T220',title:'Synthetic demo only',entity:'Test',gov:'كركوك',number:'T220',close:'2099-01-01 12:00'};
const SECRET='dev-device-secret-for-test-only-0123456789';
function fixture(){
 const {db,adapter}=sqliteD1();
 const env={OFFICE_KV:new MemoryKV({itp:JSON.stringify({at:Date.now(),items:[ITEM]})}),
  AQSA_LIVE_ENABLED:'1',AQSA_LIVE_DB:adapter,AQSA_COMPANY_ID:'aqsa-alfurat',AQSA_COMPANY_IDS:'aqsa-alfurat',
  OFFICE_PIN:'test-owner',MANAGER_PIN:'test-director',AQSA_SESSION_SECRET:'s'.repeat(48),
  AQSA_LIVE_ORIGIN:ORIGIN,AQSA_DEVICE_ID:'test_laptop',AQSA_DEVICE_SECRET:SECRET,
  AQSA_DEVICE_OPS:'draft_tender_request'};
 env.AQSA_DECISION_GATE=memoryDecisionGate(env);
 const request=(path,opts={})=>worker.fetch(new Request(ORIGIN+path,opts),env,{waitUntil(){}});
 const office=(path,pin,body)=>request(path,{method:'POST',headers:{'x-office-pin':pin,
  'content-type':'application/json'},body:JSON.stringify(body)});
 const signed=async(action,data={})=>{
  const path='/api/aqsa/v1/agent/'+action,body=JSON.stringify(data);
  const timestamp=String(Math.floor(Date.now()/1000)),nonce=crypto.randomUUID().replaceAll('-','');
  const signature=await signDevice({secret:SECRET,method:'POST',path,body,timestamp,nonce});
  return request(path,{method:'POST',headers:{'x-aqsa-device-id':'test_laptop',
   'x-aqsa-timestamp':timestamp,'x-aqsa-nonce':nonce,'x-aqsa-signature':signature},body});
 };
 async function stage(){
  const created=await office('/office/ai','test-owner',{action:'create',to:'claude',
   title:'Synthetic qualification review',body:'test',purpose:'tender_analysis',ref:{tender:'T220'}});
  assert.equal(created.status,200);
  const jobId=(await created.json()).job.id;
  assert.equal((await office('/office/ai','test-owner',{action:'result',id:jobId,status:'done',
   result:'Synthetic qualifications and costs still need independent human review. '.repeat(4)})).status,200);
  assert.equal((await office('/office/decide','test-director',{tender:'T220',decision:'enter',
    analysis_job_id:jobId,analysis_reviewed:true})).status,200);
  const login=await request('/api/aqsa/v1/session/login',{method:'POST',
   headers:{origin:ORIGIN,'content-type':'application/json'},body:JSON.stringify({pin:'test-owner'})});
  assert.equal(login.status,200);
  const cookie=login.headers.get('set-cookie').split(';')[0],csrf=(await login.json()).csrf_token;
  async function turn(text){
   const r=await request('/api/aqsa/v1/assistant/turn',{method:'POST',
    headers:{cookie,origin:ORIGIN,'x-aqsa-csrf':csrf,'content-type':'application/json'},
    body:JSON.stringify({request_id:crypto.randomUUID(),conversation_id:'security-race-test',text,client:'aqsa-live'})});
   assert.equal(r.status,200);return r.json();
  }
  await turn('دور مناقصات كركوك');await turn('الأولى');
  assert.equal((await turn('جهز حزمة مناقصة')).job?.state,'queued');
  const claimed=await signed('claim');assert.equal(claimed.status,200);
  const job=(await claimed.json()).job;assert.equal(job.type,'draft_tender_request');
  const ack=await signed('ack',{job_id:job.job_id,lease_token:job.lease_token});
  assert.equal(ack.status,200);
  return job;
 }
 return {db,env,office,signed,stage,close(){db.close()}};
}

test('R4: skip after ACK but before START refuses actual start and prevents completed claim',async t=>{
 const f=fixture();t.after(()=>f.close());const job=await f.stage();
 const skip=await f.office('/office/decide','test-director',{tender:'T220',decision:'skip'});
 assert.equal(skip.status,200);
 const start=await f.signed('start',{job_id:job.job_id,lease_token:job.lease_token});
 assert.equal(start.status,409);assert.equal((await start.json()).error,'AUTHORIZATION_REVOKED_BEFORE_START');
 const result=await f.signed('result',{job_id:job.job_id,lease_token:job.lease_token,
  state:'completed',result:{kind:'draft_request',file:'synthetic.docx',folder:'drafts',numbered:false,printed:false}});
 assert.notEqual(result.status,200,'cannot claim successful side effect without start reservation');
});
test('R4: START is issued only once; lost response must reconcile, never auto-replay',async t=>{
 const f=fixture();t.after(()=>f.close());const job=await f.stage();
 const first=await f.signed('start',{job_id:job.job_id,lease_token:job.lease_token});
 assert.equal(first.status,200);assert.equal((await first.json()).started,true);
 const repeated=await f.signed('start',{job_id:job.job_id,lease_token:job.lease_token});
 assert.equal(repeated.status,409);
 assert.equal((await repeated.json()).error,'START_ALREADY_RESERVED_RECONCILE');
});
test('R4: decision gate outage after ACK cannot give new start permission',async t=>{
 const f=fixture();t.after(()=>f.close());const job=await f.stage();
 delete f.env.AQSA_DECISION_GATE;
 const start=await f.signed('start',{job_id:job.job_id,lease_token:job.lease_token});
 assert.equal(start.status,503);
});
