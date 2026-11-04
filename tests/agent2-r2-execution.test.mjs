import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {MemoryStore} from '../bot/cloudflare/aqsa-executor/memory-store.mjs';
import {D1Store} from '../bot/cloudflare/aqsa-executor/d1-store.mjs';
import {createExecutor} from '../bot/cloudflare/aqsa-executor/executor.mjs';
import {createRoutes} from '../bot/cloudflare/aqsa-executor/routes.mjs';
import {signDevice} from '../bot/cloudflare/aqsa-executor/crypto.mjs';
import {validateOperation} from '../bot/cloudflare/aqsa-executor/validation.mjs';

// Synthetic, isolated tests: no network, Windows device, printer, or production secrets.
const secret='synthetic-R2-only-12345678901234567890';
const identity=(userId='alice',role='owner',csrfVerified=true)=>({verified:true,userId,role,csrfVerified});
const uuid=()=>crypto.randomUUID();

function d1(){
  const db=new DatabaseSync(':memory:');
  const base=new URL('../bot/cloudflare/aqsa-executor/',import.meta.url);
  for(const name of ['aqsa_executor_001_REVIEW_ONLY.sql','aqsa_executor_002_REVIEW_ONLY.sql'])
    db.exec(readFileSync(new URL(name,base),'utf8'));
  const adapter={
    prepare(sql){let args=[];return {
      bind(...params){args=params;return this;},
      async first(){return db.prepare(sql).get(...args)??null;},
      async run(){return {meta:{changes:db.prepare(sql).run(...args).changes}};},
      async all(){return {results:db.prepare(sql).all(...args)};}
    };},
    async batch(stmts){
      db.exec('BEGIN');try{const result=[];for(const stmt of stmts)result.push(await stmt.run());db.exec('COMMIT');return result;}
      catch(error){db.exec('ROLLBACK');throw error;}
    }
  };
  return {store:new D1Store(adapter),close:()=>db.close()};
}
function kit(mode='memory',{who=identity()}={}){
  const created=mode==='memory'?{store:new MemoryStore(),close:()=>{}}:d1();
  const clock={time:1000};
  let actor=who;
  const executor=createExecutor({store:created.store,now:()=>clock.time,enabledOperations:['mock_noop']});
  const routes=createRoutes({executor,store:created.store,now:()=>clock.time,enabledOperations:['mock_noop'],
    verifyHumanRequest:async()=>actor,deviceSecrets:{office_laptop:secret},allowCancellation:true});
  const human=(path,body={})=>routes.fetch(new Request(`https://synthetic.invalid${path}`,{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}));
  const signed=async(path,body={},nonce=uuid().replace(/-/g,''),deviceId='office_laptop',wrongSecret=null)=>{
    const raw=JSON.stringify(body),timestamp=String(clock.time);
    const signature=await signDevice({secret:wrongSecret??secret,method:'POST',path,body:raw,timestamp,nonce});
    return routes.fetch(new Request(`https://synthetic.invalid${path}`,{method:'POST',
      headers:{'x-aqsa-device-id':deviceId,'x-aqsa-nonce':nonce,'x-aqsa-timestamp':timestamp,'x-aqsa-signature':signature},body:raw}));
  };
  return {...created,clock,executor,routes,human,signed,setActor:a=>{actor=a;}};
}
const read=async response=>({status:response.status,data:await response.json()});
const request=()=>({request_id:uuid(),conversation_id:'r2-synthetic',text:'افحص اتصال اللابتوب',client:'aqsa-live'});
const job=async k=>(await k.executor.turn(request(),identity())).job.job_id;

for(const mode of ['memory','d1']){
  test(`R2 ${mode}: signed synthetic task, ACK, receipt, replay and tampering`,async()=>{
    const k=kit(mode);
    try{
      const j=await job(k);
      const claimPath='/api/aqsa/v1/agent/claim';
      assert.equal((await read(await k.human(claimPath,{}))).status,401,'human session cannot impersonate a device');
      assert.equal((await read(await k.signed(claimPath,{},undefined,'office_laptop','wrong'.repeat(12)))).status,401);
      const nonce=uuid().replace(/-/g,'');
      const first=await read(await k.signed(claimPath,{},nonce));
      assert.equal(first.status,200);
      assert.equal(first.data.job.job_id,j);
      assert.equal((await read(await k.signed(claimPath,{},nonce))).data.error,'DEVICE_REPLAY');
      const lease=first.data.job.lease_token;
      const ack=await read(await k.signed('/api/aqsa/v1/agent/ack',{job_id:j,lease_token:lease}));
      assert.equal(ack.status,200);
      assert.equal((await read(await k.signed('/api/aqsa/v1/agent/ack',{job_id:j,lease_token:'lease-not-ours'}))).status,409);
      const result={code:'MOCK_NOOP_ONLY'};
      const finish=await read(await k.signed('/api/aqsa/v1/agent/result',{job_id:j,lease_token:lease,state:'completed',result}));
      assert.equal(finish.status,200);assert.equal(finish.data.state,'completed');
      assert.equal((await read(await k.signed('/api/aqsa/v1/agent/result',{job_id:j,lease_token:lease,state:'completed',result}))).status,200,'lost response is idempotent');
      assert.equal((await k.executor.job(j,identity())).state,'completed');
      assert.equal((await read(await k.signed(claimPath))).data.job,null,'no duplicate dispatch');
    }finally{k.close();}
  });

  test(`R2 ${mode}: owner cancels queued and unacknowledged claims; CSRF enforced`,async()=>{
    const k=kit(mode);
    try{
      const first=await job(k);
      const cancel=`/api/aqsa/v1/jobs/${first}/cancel`;
      k.setActor(identity('other','staff'));
      assert.equal((await read(await k.human(cancel))).status,404,'another user cannot cancel');
      k.setActor(identity('alice','owner',false));
      assert.equal((await read(await k.human(cancel))).data.error,'CSRF_VERIFICATION_REQUIRED');
      k.setActor(identity());
      const stopped=await read(await k.human(cancel));
      assert.equal(stopped.status,200);assert.equal(stopped.data.cancelled,true);
      assert.equal(stopped.data.error,'CANCELLED_BEFORE_START');
      assert.equal((await read(await k.human(cancel))).status,200,'cancel replay is harmless');
      assert.equal((await read(await k.signed('/api/aqsa/v1/agent/claim'))).data.job,null);
      const second=await job(k);
      const claim=(await read(await k.signed('/api/aqsa/v1/agent/claim'))).data.job;
      assert.equal(claim.job_id,second);
      assert.equal((await read(await k.human(`/api/aqsa/v1/jobs/${second}/cancel`))).status,200);
      assert.equal((await read(await k.signed('/api/aqsa/v1/agent/ack',{job_id:second,lease_token:claim.lease_token}))).status,409);
      assert.equal((await read(await k.signed('/api/aqsa/v1/agent/result',{
        job_id:second,lease_token:claim.lease_token,state:'completed',result:{code:'MOCK_NOOP_ONLY'}}))).status,409);
    }finally{k.close();}
  });

  test(`R2 ${mode}: no false cancel after ACK; timeout goes uncertain and late receipt reconciles`,async()=>{
    const k=kit(mode);
    try{
      const j=await (async()=>{
        const row=await k.store.newJob({userId:'alice',requestId:uuid(),action:'laptop',type:'laptop_command',params:{op:'status',args:{}},title:'Synthetic status-only laptop',now:1000});
        return row.job.jobId;
      })();
      const claim=await k.store.claim('office_laptop',1000,['laptop_command']);
      assert.equal(claim.jobId,j);
      await k.store.ack(j,'office_laptop',claim.leaseToken,1001);
      k.clock.time=1002;
      const refused=await read(await k.human(`/api/aqsa/v1/jobs/${j}/cancel`));
      assert.equal(refused.status,409);assert.equal(refused.data.error,'CANCELLATION_REQUIRES_RECONCILIATION');
      await k.store.sweepLeases(1901);
      assert.equal((await k.store.readJob(j)).uncertain,true);
      assert.equal(await k.store.claim('office_laptop',1901,['laptop_command']),null,'side effect cannot automatically repeat');
      const reconciled=await k.store.complete(j,'office_laptop',claim.leaseToken,
        {state:'completed',result:{op:'status',data:{synthetic:true}}},1902);
      assert.equal(reconciled.state,'completed');assert.equal(reconciled.uncertain,false);
      assert.equal(reconciled.reconciledAt,1902);
    }finally{k.close();}
  });

  test(`R2 ${mode}: cancelling a pending approval prevents later authorization`,async()=>{
    const k=kit(mode);
    try{
      const made=await k.store.newJob({userId:'alice',requestId:uuid(),action:'print_request',type:'print_document',
        params:{document_ref:'synthetic_file',content_sha256:'b'.repeat(64),printer_id:'printer_demo'},
        title:'Never printed',approvalRequired:true,summary:'Synthetic approval',now:1000});
      const j=made.job.jobId;
      const outcome=await read(await k.human(`/api/aqsa/v1/jobs/${j}/cancel`));
      assert.equal(outcome.status,200);assert.equal(outcome.data.cancelled,true);
      assert.equal((await k.store.readApproval(made.approval.approvalId)).state,'rejected');
      await assert.rejects(()=>k.store.decideApproval(made.approval.approvalId,'approve','alice',1001,['print_document']));
    }finally{k.close();}
  });
}

test('R2 operation boundary: only allowlisted commands accepted, no shell from AI',()=>{
  assert.throws(()=>validateOperation('laptop_command',{op:'powershell',args:{command:'whoami'}}),{code:'OPERATION_NOT_SUPPORTED'});
  assert.throws(()=>validateOperation('laptop_command',{op:'print',target:'factory',args:{path:'somewhere'}}),{code:'OPERATION_NOT_SUPPORTED'});
  assert.deepEqual(validateOperation('laptop_command',{op:'status',args:{}}),{type:'laptop_command',params:{op:'status',args:{}}});
});

test('R2 new cancellation endpoint stays disabled unless explicitly enabled',async()=>{
  const store=new MemoryStore(),executor=createExecutor({store});
  const routes=createRoutes({executor,store,verifyHumanRequest:async()=>identity()});
  const response=await routes.fetch(new Request('https://synthetic.invalid/api/aqsa/v1/jobs/job-test/cancel',
    {method:'POST',body:'{}',headers:{'content-type':'application/json'}}));
  assert.equal(response.status,503);
  assert.deepEqual(await response.json(),{error:'CANCELLATION_DISABLED'});
});
