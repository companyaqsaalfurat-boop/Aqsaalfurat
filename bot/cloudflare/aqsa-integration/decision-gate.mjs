// REVIEW / STAGING ONLY: authoritative, per-tender serialized decision gate.
// Durable Object storage is strongly consistent for one (company, tender) actor.
// This DO is NOT a public HTTP route. The Worker reaches it via its namespace binding.
import {recordBoundDecision} from './decisions.mjs';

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
   if(path!=='/decide'||req.method!=='POST')
     return Response.json({error:'NOT_FOUND'},{status:404});
   // All decision writes for this tender serialize, including network awaits.
   const next=this.queue.catch(()=>{}).then(async()=>{
     try{
       const d=await req.json();
       if(!ID.test(String(d.tenderId||''))||!ID.test(String(d.companyId||''))||
          !['enter','skip'].includes(d.decision))return Response.json({error:'BAD_GATE_INPUT'},{status:400});
       if(!this.env.AQSA_LIVE_DB||!this.env.OFFICE_KV)
         return Response.json({error:'LIVE_BINDINGS_MISSING'},{status:503});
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
       console.warn('Suhail decision gate denied a write:',e?.message||'unknown');
       return Response.json({error:'STRONG_DECISION_NOT_COMMITTED'},{status:503,
         headers:{'cache-control':'no-store'}});
     }
   });
   this.queue=next.then(()=>{},()=>{});
   return next;
 }
}
