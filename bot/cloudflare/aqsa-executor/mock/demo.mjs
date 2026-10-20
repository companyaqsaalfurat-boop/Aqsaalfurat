import {MemoryStore} from '../memory-store.mjs';
import {createExecutor} from '../executor.mjs';
import {createRoutes} from '../routes.mjs';
import {signDevice} from '../crypto.mjs';
let timestamp=1792480000;
const store=new MemoryStore();
const secret='mock-secret-0123456789012345678901234567';
const executor=createExecutor({store,now:()=>timestamp,ports:{
 runBusinessTool:async({tool})=>({success:true,data:tool==='search_tenders'?{items:[{id:'tender_1',title:'مناقصة تجريبية كركوك'},{id:'tender_2',title:'مناقصة تجريبية بغداد'}]}:{},evidence:[],requires_human_review:true})
}});
const router=createRoutes({executor,store,now:()=>timestamp,enabledOperations:['mock_noop'],
 verifyHumanRequest:async()=>({verified:true,userId:'demo-hussein',role:'director',csrfVerified:true,stepUpVerified:true,stepUpAt:timestamp}),
 deviceSecrets:{'mock-device':secret}});
const post=async(path,body,headers={})=>{
 const res=await router.fetch(new Request('https://mock.example'+path,{method:'POST',headers,body:JSON.stringify(body)}));
 return await res.json();
};
const devicePost=async(path,payload={})=>{
 const body=JSON.stringify(payload),ts=String(timestamp),nonce=crypto.randomUUID().replaceAll('-','');
 return post(path,payload,{
 'x-aqsa-device-id':'mock-device','x-aqsa-timestamp':ts,'x-aqsa-nonce':nonce,
 'x-aqsa-signature':await signDevice({secret,method:'POST',path,body,timestamp:ts,nonce})
 });
};
const body={request_id:crypto.randomUUID(),conversation_id:'demo',text:'افحص اتصال اللابتوب',client:'aqsa-live'};
const created=await post('/api/aqsa/v1/assistant/turn',body);
const claimed=await devicePost('/api/aqsa/v1/agent/claim');
if(!claimed.job)throw new Error('SIMULATION_FAILED');
await devicePost('/api/aqsa/v1/agent/ack',{job_id:claimed.job.job_id,lease_token:claimed.job.lease_token});
await devicePost('/api/aqsa/v1/agent/result',{job_id:claimed.job.job_id,lease_token:claimed.job.lease_token,state:'completed',result:{code:'MOCK_NOOP_ONLY'}});
const final=await executor.job(claimed.job.job_id,{verified:true,userId:'demo-hussein',role:'director'});
console.log(JSON.stringify({voice_turn:{status:created.status,job:created.job},agent_claim:{job_id:claimed.job.job_id,type:claimed.job.type},final_job:final,audit_events:store.audit.length},null,2));
