// REVIEW / STAGING ONLY: authoritative, per-tender serialized decision gate.
// Durable Object storage is strongly consistent for one (company, tender) actor.
// This DO is NOT a public HTTP route. The Worker reaches it via its namespace binding.
import {recordBoundDecision,verifyPackageAuthorization,latestAnalysis} from './decisions.mjs';
import {D1Store} from '../aqsa-executor/d1-store.mjs';

const ID=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/;
export function gateStub(namespace,{tender_id,company_id}){
 if(!namespace||typeof namespace.idFromName!=='function'||typeof namespace.get!=='function')
   throw new Error('STRONG_DECISION_GATE_REQUIRED');
 if(!ID.test(String(tender_id||''))||!ID.test(String(company_id||'')))
   throw new Error('INVALID_GATE_ID');
 return namespace.get(namespace.idFromName(JSON.stringify([String(company_id),String(tender_id)])));
}
export async function readGateState(namespace,ids){
 const res=await gateStub(namespace,ids).fetch('https://gate.internal/state');
 if(!res.ok)throw new Error('STRONG_DECISION_GATE_UNAVAILABLE');
 const data=await res.json();
 if(!data||!['enter','skip','pending'].includes(data.decision))return null;
 return data;
}
export class SuhailDecisionGate {
 constructor(ctx,env){
   this.ctx=ctx;
   this.env=env;
   this.queue=Promise.resolve();
 }
 async fetch(req){
   const path=new URL(req.url).pathname;
   if(path==='/state'&&req.method==='GET'){
     try{
       const value=await this.ctx.storage.get('current');
       return Response.json(value??{decision:'pending'},{
         headers:{'cache-control':'no-store'}});
     }catch{
       return Response.json({error:'GATE_STORAGE_UNAVAILABLE'},{status:503});
     }
   }
   if(path==='/start-state'&&req.method==='GET'){
     const jobId=new URL(req.url).searchParams.get('job_id');
     if(!ID.test(String(jobId||'')))
       return Response.json({error:'BAD_JOB_ID'},{status:400});
     try{
       const marker=await this.ctx.storage.get('start:'+jobId);
       return Response.json(marker??{started:false},{headers:{'cache-control':'no-store'}});
     }catch{
       return Response.json({error:'GATE_STORAGE_UNAVAILABLE'},{status:503});
     }
   }
   if(!['/decide','/ack','/start'].includes(path)||req.method!=='POST')
     return Response.json({error:'NOT_FOUND'},{status:404});
   // All decision writes for this tender serialize, including network awaits.
   const next=this.queue.catch(()=>{}).then(async()=>{
     try{
       const d=await req.json();
       if(path==='/start'){
         // A durable, single-use start reservation is committed BEFORE the device
         // receives permission for a side effect. If the reply is lost, retrying
         // cannot yield another permission: human reconciliation is required.
         if(!ID.test(String(d.tenderId||''))||!ID.test(String(d.companyId||''))||
            !ID.test(String(d.jobId||''))||!ID.test(String(d.deviceId||''))||
            typeof d.leaseToken!=='string'||d.leaseToken.length<1||d.leaseToken.length>128)
           return Response.json({error:'BAD_GATE_START'},{status:400});
         if(!this.env.AQSA_LIVE_DB||!this.env.OFFICE_KV)
           return Response.json({error:'LIVE_BINDINGS_MISSING'},{status:503});
         const key='start:'+d.jobId;
         // Do not reissue start permission, even for an identical HMAC-signed request.
         if(await this.ctx.storage.get(key))
           return Response.json({error:'START_ALREADY_RESERVED_RECONCILE'},{status:409});
         const store=new D1Store(this.env.AQSA_LIVE_DB);
         const job=await store.readJob(d.jobId);
         if(!job||job.type!=='draft_tender_request'||job.params?.tender_id!==d.tenderId||
            job.params?.company_id!==d.companyId||job.leaseToken!==d.leaseToken||
            job.leaseDevice!==d.deviceId||job.state!=='running'||job.ackAt===null)
           return Response.json({error:'INVALID_LEASE'},{status:409});
         const current=await this.ctx.storage.get('current');
         const auth=await verifyPackageAuthorization(this.env.AQSA_LIVE_DB,this.env.OFFICE_KV,
           {tender_id:d.tenderId,company_id:d.companyId},Math.floor(Date.now()/1000),async()=>current);
         if(!auth.authorized||auth.decision_id!==job.params.decision_id||
            auth.binding_hash!==job.params.binding_hash)
           return Response.json({error:'AUTHORIZATION_REVOKED_BEFORE_START'},{status:409});
         const marker={started:true,job_id:d.jobId,device_id:d.deviceId,
           lease_token:d.leaseToken,decision_id:auth.decision_id,at:Date.now()};
         await this.ctx.storage.put(key,marker);
         // No success is returned until durable storage confirms the reservation.
         return Response.json({started:true,job_id:d.jobId},{headers:{'cache-control':'no-store'}});
       }
       if(path==='/ack'){
         // This route is internal; the public route already verified signed device HMAC.
         // The same per-tender queue serializes the manager's skip and device ACK.
         if(!ID.test(String(d.tenderId||''))||!ID.test(String(d.companyId||''))||
            !ID.test(String(d.jobId||''))||!ID.test(String(d.deviceId||''))||
            typeof d.leaseToken!=='string'||d.leaseToken.length>128)
           return Response.json({error:'BAD_GATE_ACK'},{status:400});
         if(!this.env.AQSA_LIVE_DB||!this.env.OFFICE_KV)
           return Response.json({error:'LIVE_BINDINGS_MISSING'},{status:503});
         const store=new D1Store(this.env.AQSA_LIVE_DB);
         const job=await store.readJob(d.jobId);
         if(!job||job.type!=='draft_tender_request'||job.params?.tender_id!==d.tenderId||
            job.params?.company_id!==d.companyId||job.leaseToken!==d.leaseToken||
            job.leaseDevice!==d.deviceId||job.state!=='running'||job.ackAt!==null)
           return Response.json({error:'INVALID_LEASE'},{status:409});
         const current=await this.ctx.storage.get('current');
         const auth=await verifyPackageAuthorization(this.env.AQSA_LIVE_DB,this.env.OFFICE_KV,
           {tender_id:d.tenderId,company_id:d.companyId},Math.floor(Date.now()/1000),async()=>current);
         if(!auth.authorized||auth.decision_id!==job.params.decision_id||
            auth.binding_hash!==job.params.binding_hash){
           await store.failLeased(job.jobId,d.deviceId,d.leaseToken,'AUTHORIZATION_REVOKED_BEFORE_ACK',Math.floor(Date.now()/1000));
           return Response.json({error:'AUTHORIZATION_REVOKED_BEFORE_ACK'},{status:409});
         }
         const acked=await store.ack(job.jobId,d.deviceId,d.leaseToken,Math.floor(Date.now()/1000));
         return Response.json({job_id:acked.jobId,state:acked.state,acknowledged:true},
           {headers:{'cache-control':'no-store'}});
       }
       if(!ID.test(String(d.tenderId||''))||!ID.test(String(d.companyId||''))||
          !['enter','skip'].includes(d.decision))return Response.json({error:'BAD_GATE_INPUT'},{status:400});
       if(!this.env.AQSA_LIVE_DB||!this.env.OFFICE_KV)
         return Response.json({error:'LIVE_BINDINGS_MISSING'},{status:503});
       // Bad analyses are a validation refusal, not an attempt to revoke a prior enter.
       // Once validated, close the gate and re-validate inside the atomic D1 write.
       if(d.decision==='enter'){
         const candidate=d.analysisReviewed===true
           ?await latestAnalysis(this.env.OFFICE_KV,d.tenderId,{jobId:d.analysisJobId}):null;
         if(!candidate)return Response.json({error:'MANAGER_REVIEWED_ANALYSIS_REQUIRED'},
           {status:422,headers:{'cache-control':'no-store'}});
       }
       // Deny *before* the D1 write. Failed, concurrent or ambiguous writes
       // MUST leave the gate closed until a manager re-submits a valid decision.
       await this.ctx.storage.put('current',{decision:'pending',decision_id:null});
       const bound=await recordBoundDecision(this.env.AQSA_LIVE_DB,this.env.OFFICE_KV,{
         tenderId:d.tenderId,companyId:d.companyId,decision:d.decision,
         now:Math.floor(Date.now()/1000),
         analysisJobId:d.analysisJobId,analysisReviewed:d.analysisReviewed===true
       });
       await this.ctx.storage.put('current',{
         decision:d.decision,decision_id:bound.decision_id});
       return Response.json({ok:true,bound},{headers:{'cache-control':'no-store'}});
     }catch(e){
       console.warn('Suhail decision gate refused operation:',e?.message||'unknown');
       if(path==='/decide'&&e?.message==='MANAGER_REVIEWED_ANALYSIS_REQUIRED')
         return Response.json({error:'MANAGER_REVIEWED_ANALYSIS_REQUIRED'},{status:422,
           headers:{'cache-control':'no-store'}});
       return Response.json({error:path==='/ack'?'STRONG_DEVICE_ACK_NOT_CONFIRMED':path==='/start'?'STRONG_DEVICE_START_NOT_CONFIRMED':'STRONG_DECISION_NOT_COMMITTED'},
         {status:503,headers:{'cache-control':'no-store'}});
     }
   });
   this.queue=next.then(()=>{},()=>{});
   return next;
 }
}
