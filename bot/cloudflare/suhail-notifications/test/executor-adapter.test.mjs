import test from 'node:test';
import assert from 'node:assert/strict';
import {createExecutorJobResolver,notifyJobTransition,createSuhailNotificationEngine,
 MemoryNotificationStore} from '../src/index.mjs';
const user='harith';
const now=Date.parse('2026-10-21T18:00:00Z');
const record=(overrides={})=>({jobId:'job-123',userId:user,updatedAt:1761060000,attempts:1,state:'completed',
 type:'device_status',leaseDevice:'laptop-1',ackAt:1761060000,uncertain:false,
 result:{computer:'PC'},...overrides});
function build(job){
 const resolver=createExecutorJobResolver({
  executorStore:{readJob:async()=>job},
  resolveCompanyForUser:async()=> 'aqsa',
  resolveJobRecipients:async()=>[{userId:user,companyId:'aqsa',role:'owner'}],now:()=>now});
 const engine=createSuhailNotificationEngine({store:new MemoryNotificationStore(),resolveVerifiedRecord:resolver,now:()=>now});
 return engine;
}
test('executor adapter publishes only persisted verified real completion',async()=>{
 const good=record(),engine=build(good);
 const res=await notifyJobTransition({engine,job:good});
 assert.equal(res.inserted,true);
 assert.equal((await engine.getUnreadCount({verified:true,userId:user,companyId:'aqsa',role:'owner'})).unread,1);
 assert.equal((await notifyJobTransition({engine,job:good})).inserted,false);
});
test('executor adapter rejects mock success and unacknowledged fake result',async()=>{
 for(const bad of [record({type:'mock_noop'}),record({ackAt:null}),record({leaseDevice:null}),record({uncertain:true}),record({result:null})]){
  const engine=build(bad);
  await assert.rejects(notifyJobTransition({engine,job:bad}),/JOB_COMPLETION_NOT_PROVEN/);
 }
 const queued=record({state:'queued'}),engine=build(queued);
 const r=await notifyJobTransition({engine,job:queued});
 assert.equal(r.type,'job_queued');
 const running=record({state:'running'});
 assert.equal((await notifyJobTransition({engine:build(running),job:running})).skipped,'NOT_FINAL_OR_QUEUED_STATE');
});
test('executor adapter fails closed without ACL or company authority',async()=>{
 const badCompany=createExecutorJobResolver({executorStore:{readJob:async()=>record()},
  resolveCompanyForUser:async()=>null,resolveJobRecipients:async()=>[],now:()=>now});
 await assert.rejects(badCompany('job_completed','job-123'),/JOB_COMPANY_UNVERIFIED/);
});
