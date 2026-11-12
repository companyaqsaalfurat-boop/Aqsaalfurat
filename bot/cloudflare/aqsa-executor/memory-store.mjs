import {ApiError,validateOperation,READ_ONLY_OPERATIONS,maxAttemptsFor,LAPTOP_LEASE_SECONDS} from './validation.mjs';
import {randomId} from './crypto.mjs';
import {normalizeCostRecord,summarizeCosts} from './tender-costs.mjs';
const copy=x=>x===undefined?undefined:structuredClone(x);
export class MemoryStore {
 constructor({reconcileBudget=false}={}){this.reconcileBudget=reconcileBudget===true;this.locks=new Map();this.liveSessions=new Map();this.logins=new Map();this.requests=new Map();this.jobs=new Map();this.approvals=new Map();this.sessions=new Map();this.devices=new Map();this.nonces=new Map();this.audit=[];this.budgets=new Map();this.usage=new Map();this.tenderCosts=new Map();}
 log(type,entity,actor,now,details={}){this.audit.push({type,entity,actor,at:now,details:copy(details)});}
 async beginRequest({userId,requestId,hash,now}) {
   const key=`${userId}:${requestId}`,old=this.requests.get(key);
   if(old){if(old.hash!==hash)throw new ApiError('REQUEST_ID_CONFLICT',409);return old.response?{state:'replay',response:copy(old.response)}:{state:'pending'};}
   this.requests.set(key,{hash,at:now,response:null});return {state:'new'};
 }
 async finishRequest({userId,requestId,response,now}) {
   const r=this.requests.get(`${userId}:${requestId}`);if(!r)throw new ApiError('REQUEST_NOT_FOUND',500);
   r.response=copy(response);r.finishedAt=now;
 }
 async loadSession(userId,conversationId,now){
   const item=this.sessions.get(`${userId}:${conversationId}`);
   return !item||item.expiresAt<=now?{}:copy(item.data);
 }
 async saveSession(userId,conversationId,data,now,ttl=900){
   const safe={companyId:data.companyId??null,selectedTenderId:data.selectedTenderId??null,analyzedTenderId:data.analyzedTenderId??null,tenderIds:(data.tenderIds||[]).slice(0,20),lastJobId:data.lastJobId??null};
   this.sessions.set(`${userId}:${conversationId}`,{data:safe,expiresAt:now+ttl});
 }
 async newJob({userId,requestId,action,type,params,title,approvalRequired=false,now,ttl=300,summary=''}) {
   const existing=[...this.jobs.values()].find(j=>j.userId===userId&&j.requestId===requestId);
   if(existing)return {job:copy(existing),approval:existing.approvalId?copy(this.approvals.get(existing.approvalId)):null};
   const operation=validateOperation(type,params);
   const job={jobId:randomId('job'),userId,requestId,action,...operation,title,state:approvalRequired?'approval_required':'queued',createdAt:now,updatedAt:now,leaseUntil:null,leaseToken:null,leaseDevice:null,attempts:0,maxAttempts:maxAttemptsFor(operation.type),ackAt:null,result:null,error:null,uncertain:false,approvalId:null};
   let approval=null;
   if(approvalRequired){
     approval={approvalId:randomId('apr'),jobId:job.jobId,userId,action,summary:summary.slice(0,160),fingerprint:await import('./crypto.mjs').then(m=>m.fingerprint({type:job.type,params:job.params,action:job.action,job_id:job.jobId})),state:'pending',expiresAt:now+ttl,decidedBy:null,createdAt:now};
     job.approvalId=approval.approvalId;this.approvals.set(approval.approvalId,approval);
   }
   this.jobs.set(job.jobId,job);
   this.log('job_created',job.jobId,userId,now,{type,requiresApproval:approvalRequired});
   return {job:copy(job),approval:copy(approval)};
 }
 async readJob(jobId){return copy(this.jobs.get(jobId)??null);}
 async readApproval(approvalId){return copy(this.approvals.get(approvalId)??null);}
 async decideApproval(approvalId,decision,actor,now,enabledOperations) {
   const a=this.approvals.get(approvalId);
   if(!a)throw new ApiError('NOT_FOUND',404);
   if(a.state!=='pending')throw new ApiError('APPROVAL_REPLAY',409);
   if(a.expiresAt<=now)throw new ApiError('APPROVAL_EXPIRED',409);
   const j=this.jobs.get(a.jobId);
   if(!j || j.approvalId!==approvalId || j.action!==a.action || j.state!=='approval_required')throw new ApiError('APPROVAL_JOB_MISMATCH',409);
   const {fingerprint}=await import('./crypto.mjs');
   if(await fingerprint({type:j.type,params:j.params,action:j.action,job_id:j.jobId})!==a.fingerprint)throw new ApiError('APPROVAL_ACTION_CHANGED',409);
   if(!['approve','reject'].includes(decision))throw new ApiError('INVALID_DECISION');
   a.state=decision==='approve'?'approved':'rejected';a.decidedBy=actor;a.decidedAt=now;
   if(decision==='reject'){j.state='failed';j.error='REJECTED';}
   else if(j.type==='record_decision'){j.state='completed';j.result={management_approved:true,no_external_submission:true};}
   else if(enabledOperations.includes(j.type)){j.state='queued';}
   else {j.state='failed';j.error='OPERATION_DISABLED';}
   j.updatedAt=now;this.log('approval_decided',a.approvalId,actor,now,{decision,jobId:j.jobId,jobState:j.state});
   return {approval:copy(a),job:copy(j)};
 }
 async rememberNonce(deviceId,nonce,now){
   const key=`${deviceId}:${nonce}`;if(this.nonces.has(key))return false;
   for(const [k,t] of this.nonces)if(now-t>300)this.nonces.delete(k);
   this.nonces.set(key,now);return true;
 }
 async heartbeat(deviceId,now){this.devices.set(deviceId,{lastSeen:now});this.log('device_seen',deviceId,deviceId,now);}
 async deviceStatus(now,maxAge=75){const list=[...this.devices.values()];return {online:list.some(d=>now-d.lastSeen<=maxAge),lastSeen:Math.max(0,...list.map(d=>d.lastSeen))||null};}
 async sweepLeases(now){
   for(const j of this.jobs.values()){
     if(j.state==='running'&&j.leaseUntil<=now){
       if(j.ackAt!==null && !READ_ONLY_OPERATIONS.has(j.type)){
         j.state='failed';j.error='UNCERTAIN_AFTER_LEASE';j.uncertain=true;j.updatedAt=now;
         this.log('job_uncertain',j.jobId,'system',now);continue;
       }
       j.state=j.attempts>=j.maxAttempts?'failed':'queued';j.error=j.state==='failed'?'ATTEMPTS_EXHAUSTED':null;
       if(j.state==='queued')j.leaseToken=null;j.updatedAt=now;
     }
   }
 }
 async claim(deviceId,now,enabledOperations,leaseSeconds=60,target='office'){
   await this.sweepLeases(now);
   const job=[...this.jobs.values()].find(j=>['queued','offline'].includes(j.state) && j.attempts<j.maxAttempts && enabledOperations.includes(j.type)
     && (j.type!=='laptop_command'||(j.params?.target??'office')===(target==='factory'?'factory':'office')));
   if(!job)return null;
   job.state='running';job.attempts++;job.leaseToken=randomId('lease');job.leaseDevice=deviceId;job.leaseUntil=now+(job.type==='laptop_command'?LAPTOP_LEASE_SECONDS:leaseSeconds);job.ackAt=null;job.updatedAt=now;
   this.log('job_claimed',job.jobId,deviceId,now,{attempt:job.attempts});
   return copy(job);
 }
 async cancelJob(jobId,userId,now){
   const j=this.jobs.get(jobId);
   if(!j||j.userId!==userId)throw new ApiError('NOT_FOUND',404);
   if(j.error==='CANCELLED_BEFORE_START')return copy(j);
   if(j.state==='running'&&j.ackAt!==null)throw new ApiError('CANCELLATION_REQUIRES_RECONCILIATION',409);
   if(!['approval_required','queued','offline'].includes(j.state)&&!(j.state==='running'&&j.ackAt===null))
     throw new ApiError('JOB_NOT_CANCELLABLE',409);
   j.state='failed';j.error='CANCELLED_BEFORE_START';j.updatedAt=now;
   j.leaseToken=null;j.leaseDevice=null;j.leaseUntil=null;
   const a=j.approvalId?this.approvals.get(j.approvalId):null;
   if(a?.state==='pending'){
     a.state='rejected';a.decidedBy=userId;a.decidedAt=now;
     this.log('approval_decided',a.approvalId,userId,now,{decision:'rejected',reason:'cancelled'});
   }
   this.log('job_cancelled',jobId,userId,now);
   return copy(j);
 }
 async ack(jobId,deviceId,leaseToken,now) {
   const j=this.jobs.get(jobId);
   if(!j||j.state!=='running'||j.leaseToken!==leaseToken||j.leaseDevice!==deviceId||j.leaseUntil<=now)throw new ApiError('INVALID_LEASE',409);
   if(j.ackAt===null){j.ackAt=now;this.log('job_ack',jobId,deviceId,now);}
   return copy(j);
 }
 async complete(jobId,deviceId,leaseToken,outcome,now) {
   if(!['completed','failed','uncertain'].includes(outcome.state))throw new ApiError('INVALID_RESULT');
   const j=this.jobs.get(jobId);
   if(!j||j.leaseToken!==leaseToken||j.leaseDevice!==deviceId)throw new ApiError('INVALID_LEASE',409);
   const finalState=outcome.state==='uncertain'?'failed':outcome.state;
   const result=outcome.state==='completed'?copy(outcome.result??{ok:true}):outcome.result!=null?copy(outcome.result):null;
   if(j.state==='running'&&j.ackAt!==null){
     j.state=finalState;j.error=outcome.state==='completed'?null:(outcome.state==='uncertain'?'UNCERTAIN_SIDE_EFFECT':'AGENT_FAILED');
     j.uncertain=outcome.state==='uncertain';j.result=result;j.updatedAt=now;this.log('job_finished',jobId,deviceId,now,{state:j.state,error:j.error});
     return copy(j);
   }
   if(j.state==='failed'&&j.uncertain&&j.error==='UNCERTAIN_AFTER_LEASE'&&outcome.state!=='uncertain'){
     j.state=finalState;j.error=finalState==='completed'?null:'AGENT_FAILED';j.uncertain=false;j.result=result;j.updatedAt=now;j.reconciledAt=now;
     this.log('job_reconciled',jobId,deviceId,now,{state:j.state});return copy(j);
   }
   if(j.state===finalState&&JSON.stringify(j.result)===JSON.stringify(result))return copy(j);
   throw new ApiError('INVALID_LEASE',409);
 }
 async failLeased(jobId,deviceId,leaseToken,code,now){
   const j=this.jobs.get(jobId);
   if(!j||j.state!=='running'||j.leaseToken!==leaseToken||j.leaseDevice!==deviceId||j.ackAt!==null)throw new ApiError('INVALID_LEASE',409);
   j.state='failed';j.error=code;j.updatedAt=now;this.log('job_failed',jobId,'system',now,{code});return copy(j);
 }
 async lockConversation(userId,conversationId,requestId,now,ttl=30){
   const key=`${userId}:${conversationId}`,l=this.locks.get(key);
   if(l&&l.expiresAt>now&&l.requestId!==requestId)return false;
   this.locks.set(key,{requestId,expiresAt:now+ttl});return true;
 }
 async unlockConversation(userId,conversationId,requestId){
   const key=`${userId}:${conversationId}`;if(this.locks.get(key)?.requestId===requestId)this.locks.delete(key);
 }
 async createLiveSession(s){this.liveSessions.set(s.sid,{...s,lastSeen:s.createdAt,revokedAt:null});this.log('session_login',s.sid.slice(0,12),s.userId,s.createdAt);}
 async readLiveSession(sid){return copy(this.liveSessions.get(sid)??null);}
 async touchLiveSession(sid,now){const s=this.liveSessions.get(sid);if(s&&!s.revokedAt)s.lastSeen=now;}
 async setLiveSessionCompany(sid,companyId,now){const s=this.liveSessions.get(sid);if(!s||s.revokedAt)throw new ApiError('UNAUTHENTICATED',401);s.companyId=companyId;s.lastSeen=now;this.log('session_company',sid.slice(0,12),'session',now,{companyId});}
 async setLiveSessionStepUp(sid,now,actor){const s=this.liveSessions.get(sid);if(!s||s.revokedAt)throw new ApiError('UNAUTHENTICATED',401);s.stepUpAt=now;s.lastSeen=now;this.log('step_up',sid.slice(0,12),actor,now);}
 async revokeLiveSession(sid,now){const s=this.liveSessions.get(sid);if(s&&!s.revokedAt){s.revokedAt=now;this.log('session_logout',sid.slice(0,12),'session',now);}}
 // ---- trusted devices (aqsa_executor_008). Token hashes never leave the store through list/read views used by APIs.
 async createTrustedDevice(d){
   (this.trustedDevices??=new Map()).set(d.deviceId,{...d,prevTokenHash:null,rotatedAt:null,lastUsedAt:d.createdAt,revokedAt:null,revokedReason:null});
   this.log('device_enrolled',d.deviceId,d.userId,d.createdAt,{role:d.role});
 }
 async readTrustedDevice(deviceId){return copy(this.trustedDevices?.get(deviceId)??null);}
 async rotateTrustedDevice({deviceId,oldHash,newHash,now,expiresAt}){
   const d=this.trustedDevices?.get(deviceId);
   if(!d||d.revokedAt||d.tokenHash!==oldHash)return false;
   Object.assign(d,{prevTokenHash:oldHash,tokenHash:newHash,rotatedAt:now,lastUsedAt:now,expiresAt});
   this.log('device_resume',deviceId,d.userId,now);return true;
 }
 async revokeTrustedDevice(deviceId,{reason,actor,now}){
   const d=this.trustedDevices?.get(deviceId);
   if(!d||d.revokedAt)return false;
   d.revokedAt=now;d.revokedReason=reason;
   for(const s of this.liveSessions.values())if(s.deviceId===deviceId&&!s.revokedAt)s.revokedAt=now;
   this.log(reason==='token_reuse'?'device_token_reuse':'device_revoked',deviceId,actor,now,{reason});return true;
 }
 async revokeLiveSessionsFor({userId=null,exceptSid=null,actor,now}){
   let n=0;
   for(const s of this.liveSessions.values())if(!s.revokedAt&&(userId===null||s.userId===userId)&&s.sid!==exceptSid){s.revokedAt=now;n++;}
   this.log('sessions_revoked',userId??'everyone',actor,now,{reason:String(n)});return n;
 }
 async listTrustedDevices({userId=null}={}){
   return [...(this.trustedDevices?.values()??[])].filter(d=>userId===null||d.userId===userId)
    .sort((a,b)=>b.lastUsedAt-a.lastUsedAt).slice(0,100)
    .map(({tokenHash,prevTokenHash,secretFp,...view})=>copy(view));
 }
 async readAudit({limit=100,before=null}={}){
   return this.audit.map((e,i)=>({eventId:i+1,eventType:e.type,entityId:e.entity,actorId:e.actor??null,at:e.at,code:String(e.details?.reason??e.details?.role??'')}))
    .filter(e=>before===null||e.eventId<before).reverse().slice(0,limit);
 }
 async loginFailures(bucket,now,windowSeconds,{increment}){
   let r=this.logins.get(bucket);
   if(!r||r.windowStart<=now-windowSeconds)r={windowStart:now,failures:0};
   if(increment){r.failures++;this.logins.set(bucket,r);}
   return r.failures;
 }
 async expireApprovals(now){
   for(const a of this.approvals.values())if(a.state==='pending'&&a.expiresAt<=now){
     const j=this.jobs.get(a.jobId);
     if(j?.state==='approval_required'){j.state='failed';j.error='APPROVAL_EXPIRED';j.updatedAt=now;
       this.log('approval_expired',a.approvalId,'system',now);}
   }
 }
 async reviewItems(now,olderThan=300){
   const requests=[...this.requests.entries()].filter(([key,r])=>r.response===null&&now-r.at>=olderThan).map(([key])=>key);
   const uncertainJobs=[...this.jobs.values()].filter(j=>j.uncertain).map(j=>j.jobId);
   return {pendingRequests:requests,uncertainJobs};
 }
 async updateOffline(now,staleAfter=75){
   if((await this.deviceStatus(now,staleAfter)).online)return;
   for(const j of this.jobs.values()){
     if(j.state==='queued'){j.state='offline';j.updatedAt=now;this.log('job_offline',j.jobId,'system',now);}
   }
 }
 async monthTotal(month){
   const b=this.budgets.get(month);
   const rows=[...this.usage.values()].filter(x=>x.month===month);
   return {month,limitMicros:b?.limitMicros??null,reservedMicros:b?.reservedMicros??null,
     estimatedActualMicros:rows.reduce((a,r)=>a+r.chargedMicros,0),apiCalls:rows.reduce((a,r)=>a+r.calls,0),
     providerErrors:rows.filter(r=>r.providerError).length,
     warning:b?b.reservedMicros>=b.limitMicros*0.8:false};
 }
 async provisionBudget(month,limitMicros){this.budgets.set(month,{limitMicros,reservedMicros:0});}
 async reserveAI({month,requestId,estimateMicros,now,provider,model}){
   const budget=this.budgets.get(month);
   if(!budget)throw new ApiError('BUDGET_NOT_CONFIGURED',503);
   if(!Number.isSafeInteger(estimateMicros)||estimateMicros<=0)throw new ApiError('INVALID_ESTIMATE');
   if(this.usage.has(requestId))return {invoke:false,record:copy(this.usage.get(requestId))};
   if(budget.reservedMicros+estimateMicros>budget.limitMicros)throw new ApiError('BUDGET_EXCEEDED',429);
   budget.reservedMicros+=estimateMicros;
   const record={requestId,month,estimateMicros,provider,model,started:false,calls:0,inputTokens:0,outputTokens:0,chargedMicros:0,audioSeconds:0,providerError:null,createdAt:now};
   this.usage.set(requestId,record);return {invoke:true,record:copy(record)};
 }
 async recordTenderCost(record){
   const r=normalizeCostRecord(record);
   if(!this.tenderCosts.has(r.requestId))this.tenderCosts.set(r.requestId,r);
 }
 async holdTenderCost(record,capMicros){
   const r=normalizeCostRecord(record);
   if(!Number.isSafeInteger(capMicros)||capMicros<=0)throw new ApiError('TENDER_BUDGET_CAPS_INVALID',503);
   if(this.tenderCosts.has(r.requestId))return true;
   const spent=[...this.tenderCosts.values()].filter(x=>x.month===r.month&&x.tenderId===r.tenderId).reduce((a,x)=>a+x.estimatedCostMicros,0);
   if(spent+r.estimatedCostMicros>capMicros)return false;
   this.tenderCosts.set(r.requestId,r);return true;
 }
 async settleTenderCost(record){const r=normalizeCostRecord(record);this.tenderCosts.set(r.requestId,r);}
 async releaseTenderCost(requestId){const r=this.tenderCosts.get(requestId);if(r&&!r.inputTokens&&!r.outputTokens)this.tenderCosts.delete(requestId);}
 async tenderSpentMicros(month,tenderId){
   return [...this.tenderCosts.values()].filter(r=>r.month===month&&r.tenderId===tenderId).reduce((a,r)=>a+r.estimatedCostMicros,0);
 }
 async tenderCostReport(month){
   return summarizeCosts([...this.tenderCosts.values()].filter(r=>r.month===month).map(copy),month);
 }
 async startAI(requestId){
   const row=this.usage.get(requestId);if(!row||row.started)throw new ApiError('AI_REQUEST_REPLAY',409);
   row.started=true;row.calls=1;return copy(row);
 }
 async reportAI(requestId,{inputTokens=0,outputTokens=0,chargedMicros=0,audioSeconds=0,providerError=null,provisional=false}){
   const r=this.usage.get(requestId);if(!r||!r.started)throw new ApiError('NOT_FOUND',404);
   r.inputTokens=inputTokens;r.outputTokens=outputTokens;r.chargedMicros=chargedMicros;r.audioSeconds=audioSeconds;r.providerError=providerError?String(providerError).slice(0,60):null;
   if(this.reconcileBudget&&provisional!==true&&!providerError&&!r.reconciled){const b=this.budgets.get(r.month);if(b)b.reservedMicros=Math.max(0,b.reservedMicros-r.estimateMicros+chargedMicros);r.reconciled=true;}
   return copy(r);
 }
}
