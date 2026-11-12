import {ApiError,validateOperation,READ_ONLY_OPERATIONS,maxAttemptsFor,LAPTOP_LEASE_SECONDS} from './validation.mjs';
const READ_ONLY_SQL=[...READ_ONLY_OPERATIONS].map(t=>`'${t}'`).join(',');
import {fingerprint,randomId} from './crypto.mjs';
import {normalizeCostRecord,summarizeCosts} from './tender-costs.mjs';
const decode=x=>x===null||x===undefined?null:JSON.parse(x);
const body=x=>JSON.stringify(x);
const first=async(db,sql,...params)=>db.prepare(sql).bind(...params).first();
const run=async(db,sql,...params)=>db.prepare(sql).bind(...params).run();
const all=async(db,sql,...params)=>(await db.prepare(sql).bind(...params).all()).results;
const jobRow=r=>!r?null:({
 jobId:r.job_id,userId:r.user_id,requestId:r.request_id,action:r.action,type:r.type,params:decode(r.params_json),
 title:r.title,state:r.state,createdAt:r.created_at,updatedAt:r.updated_at,leaseUntil:r.lease_until,leaseToken:r.lease_token,
 leaseDevice:r.lease_device,attempts:r.attempts,maxAttempts:r.max_attempts,ackAt:r.ack_at,result:decode(r.result_json),
 error:r.error,uncertain:r.uncertain===1,approvalId:r.approval_id,reconciledAt:r.reconciled_at??null
});
const approvalRow=r=>!r?null:({
 approvalId:r.approval_id,jobId:r.job_id,userId:r.user_id,action:r.action,summary:r.summary,
 fingerprint:r.fingerprint,expiresAt:r.expires_at,state:r.state,decidedBy:r.decided_by,createdAt:r.created_at
});
export class D1Store {
 /** reconcileBudget (SUHAIL_BUDGET_RECONCILE=1 + migration 009): after a paid call reports its real cost, the month's
  *  reservation drops from the worst-case estimate to that cost, so the cap measures spend, not pessimistic guesses. */
 constructor(db,{reconcileBudget=false}={}){if(!db?.prepare||!db?.batch)throw new Error('D1_BINDING_REQUIRED');this.db=db;this.reconcileBudget=reconcileBudget===true;}
 async beginRequest({userId,requestId,hash,now}){
   const inserted=await run(this.db,'INSERT OR IGNORE INTO aqex_requests(user_id,request_id,hash,at) VALUES(?,?,?,?)',userId,requestId,hash,now);
   const r=await first(this.db,'SELECT hash,response_json FROM aqex_requests WHERE user_id=? AND request_id=?',userId,requestId);
   if(r.hash!==hash)throw new ApiError('REQUEST_ID_CONFLICT',409);
   return r.response_json?{state:'replay',response:decode(r.response_json)}:
      inserted.meta?.changes===1? {state:'new'}:{state:'pending'};
 }
 async finishRequest({userId,requestId,response,now}){
   const r=await first(this.db,'UPDATE aqex_requests SET response_json=?,finished_at=? WHERE user_id=? AND request_id=? AND response_json IS NULL RETURNING request_id',body(response),now,userId,requestId);
   if(!r)throw new ApiError('REQUEST_NOT_FOUND',409);
 }
 async loadSession(userId,conversationId,now){
   const r=await first(this.db,'SELECT data_json FROM aqex_sessions WHERE user_id=? AND conversation_id=? AND expires_at>?',userId,conversationId,now);
   return r?decode(r.data_json):{};
 }
 async saveSession(userId,conversationId,data,now,ttl=900){
   const safe={companyId:data.companyId??null,selectedTenderId:data.selectedTenderId??null,analyzedTenderId:data.analyzedTenderId??null,tenderIds:(data.tenderIds||[]).slice(0,20),lastJobId:data.lastJobId??null};
   await run(this.db,`INSERT INTO aqex_sessions(user_id,conversation_id,data_json,expires_at) VALUES(?,?,?,?)
    ON CONFLICT(user_id,conversation_id) DO UPDATE SET data_json=excluded.data_json,expires_at=excluded.expires_at`,
    userId,conversationId,body(safe),now+ttl);
 }
 async readJob(jobId){return jobRow(await first(this.db,'SELECT * FROM aqex_jobs WHERE job_id=?',jobId));}
 async readApproval(approvalId){return approvalRow(await first(this.db,'SELECT * FROM aqex_approvals WHERE approval_id=?',approvalId));}
 async newJob({userId,requestId,action,type,params,title,approvalRequired=false,now,ttl=300,summary=''}) {
   const old=await first(this.db,'SELECT * FROM aqex_jobs WHERE user_id=? AND request_id=?',userId,requestId);
   if(old)return {job:jobRow(old),approval:old.approval_id?await this.readApproval(old.approval_id):null};
   const op=validateOperation(type,params);
   const jobId=randomId('job'), approvalId=approvalRequired?randomId('apr'):null;
   const hash=approvalRequired?await fingerprint({type:op.type,params:op.params,action,job_id:jobId}):null;
   const statements=[this.db.prepare(`INSERT OR IGNORE INTO aqex_jobs(job_id,user_id,request_id,action,type,params_json,title,state,created_at,updated_at,approval_id,max_attempts)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).bind(jobId,userId,requestId,action,op.type,body(op.params),title,approvalRequired?'approval_required':'queued',now,now,approvalId,maxAttemptsFor(op.type))];
   if(approvalRequired)statements.push(this.db.prepare(`INSERT INTO aqex_approvals(approval_id,job_id,user_id,action,summary,fingerprint,state,expires_at,created_at)
      SELECT ?,?,?,?,?,?,'pending',?,? WHERE EXISTS(SELECT 1 FROM aqex_jobs WHERE job_id=?)`)
     .bind(approvalId,jobId,userId,action,summary.slice(0,160),hash,now+ttl,now,jobId));
   statements.push(this.db.prepare(`INSERT INTO aqex_audit(event_type,entity_id,actor_id,at,code) SELECT 'job_created',job_id,user_id,created_at,type FROM aqex_jobs WHERE job_id=?`).bind(jobId));
   await this.db.batch(statements);
   const result=await first(this.db,'SELECT * FROM aqex_jobs WHERE user_id=? AND request_id=?',userId,requestId);
   return {job:jobRow(result),approval:result.approval_id?await this.readApproval(result.approval_id):null};
 }
 async decideApproval(approvalId,decision,actor,now,enabledOperations){
   if(!['approve','reject'].includes(decision))throw new ApiError('INVALID_DECISION');
   const a=await this.readApproval(approvalId);
   if(!a)throw new ApiError('NOT_FOUND',404);
   if(a.state!=='pending')throw new ApiError('APPROVAL_REPLAY',409);
   if(a.expiresAt<=now)throw new ApiError('APPROVAL_EXPIRED',409);
   const j=await this.readJob(a.jobId);
   if(!j||j.approvalId!==approvalId||j.action!==a.action||j.state!=='approval_required')throw new ApiError('APPROVAL_JOB_MISMATCH',409);
   if(await fingerprint({type:j.type,params:j.params,action:j.action,job_id:j.jobId})!==a.fingerprint)throw new ApiError('APPROVAL_ACTION_CHANGED',409);
   const dispatchEnabled=decision==='approve'&&enabledOperations.includes(j.type)?1:0;
   const r=await first(this.db,`UPDATE aqex_approvals SET state=?,decided_by=?,decided_at=?,dispatch_enabled=?
     WHERE approval_id=? AND state='pending' AND expires_at>? AND fingerprint=?
       AND EXISTS(SELECT 1 FROM aqex_jobs WHERE job_id=aqex_approvals.job_id AND state='approval_required'
       AND approval_id=aqex_approvals.approval_id AND action=aqex_approvals.action)
     RETURNING *`,decision==='approve'?'approved':'rejected',actor,now,dispatchEnabled,approvalId,now,a.fingerprint);
   if(!r)throw new ApiError('APPROVAL_REPLAY',409);
   return {approval:approvalRow(r),job:await this.readJob(a.jobId)};
 }
 async rememberNonce(deviceId,nonce,now){
   await run(this.db,'DELETE FROM aqex_nonces WHERE at<?',now-300);
   const r=await run(this.db,'INSERT OR IGNORE INTO aqex_nonces(device_id,nonce,at) VALUES(?,?,?)',deviceId,nonce,now);
   return r.meta?.changes===1;
 }
 async heartbeat(deviceId,now){
   await run(this.db,`INSERT INTO aqex_devices(device_id,last_seen) VALUES(?,?)
      ON CONFLICT(device_id) DO UPDATE SET last_seen=excluded.last_seen`,deviceId,now);
 }
 async deviceStatus(now,maxAge=75){
   const r=await first(this.db,'SELECT MAX(last_seen) AS last_seen FROM aqex_devices');
   return {online:r?.last_seen!=null && now-r.last_seen<=maxAge,lastSeen:r?.last_seen??null};
 }
 async expireApprovals(now){
   await run(this.db,`UPDATE aqex_jobs SET state='failed',error='APPROVAL_EXPIRED',updated_at=?
     WHERE state='approval_required' AND approval_id IN(
      SELECT approval_id FROM aqex_approvals WHERE state='pending' AND expires_at<=?)`,now,now);
 }
 async reviewItems(now,olderThan=300){
   const pending=await all(this.db,'SELECT user_id,request_id FROM aqex_requests WHERE response_json IS NULL AND at<=?',now-olderThan);
   const uncertain=await all(this.db,'SELECT job_id FROM aqex_jobs WHERE uncertain=1');
   return {pendingRequests:pending.map(x=>({userId:x.user_id,requestId:x.request_id})),uncertainJobs:uncertain.map(x=>x.job_id)};
 }
 async updateOffline(now,staleAfter=75){
   if((await this.deviceStatus(now,staleAfter)).online)return;
   await run(this.db,`UPDATE aqex_jobs SET state='offline',updated_at=? WHERE state='queued'`,now);
 }
 async sweepLeases(now){
   // The device executes only after a successful ACK, so an un-acknowledged lease never ran: re-queue it.
   // An acknowledged side effect whose lease expired is UNCERTAIN: never retried automatically.
   await run(this.db,`UPDATE aqex_jobs SET state='failed',error='UNCERTAIN_AFTER_LEASE',uncertain=1,updated_at=?
      WHERE state='running' AND lease_until<=? AND ack_at IS NOT NULL AND type NOT IN (${READ_ONLY_SQL})`,now,now);
   await run(this.db,`UPDATE aqex_jobs SET state=CASE WHEN attempts>=max_attempts THEN 'failed' ELSE 'queued' END,
      error=CASE WHEN attempts>=max_attempts THEN 'ATTEMPTS_EXHAUSTED' ELSE NULL END,lease_token=CASE WHEN attempts>=max_attempts THEN lease_token ELSE NULL END,updated_at=?
      WHERE state='running' AND lease_until<=? AND (ack_at IS NULL OR type IN (${READ_ONLY_SQL}))`,now,now);
 }
 // target: 'office' (the printing laptop) or 'factory' (Harith's laptop). A laptop_command goes only to its own target.
 async claim(deviceId,now,enabledOperations,leaseSeconds=60,target='office'){
   await this.sweepLeases(now);
   if(!enabledOperations?.length)return null;
   const placeholders=enabledOperations.map(()=>'?').join(',');
   const token=randomId('lease');
   // Laptop commands (tender builds, PDF, installs) can take minutes: they keep a longer lease.
   // rowid keeps first-in-first-out inside the same second (job ids are random).
   const r=await first(this.db,`UPDATE aqex_jobs SET state='running', attempts=attempts+1,lease_token=?,lease_device=?,
      lease_until=CASE WHEN type='laptop_command' THEN ? ELSE ? END,ack_at=NULL,updated_at=?
      WHERE job_id=(SELECT job_id FROM aqex_jobs WHERE state IN ('queued','offline') AND attempts<max_attempts AND type IN (${placeholders})
        AND (type<>'laptop_command' OR COALESCE(json_extract(params_json,'$.target'),'office')=?)
        ORDER BY created_at,rowid LIMIT 1) AND state IN ('queued','offline') AND attempts<max_attempts RETURNING *`,
      token,deviceId,now+LAPTOP_LEASE_SECONDS,now+leaseSeconds,now,...enabledOperations,target==='factory'?'factory':'office');
   return jobRow(r);
 }
 // Cancel only before ACK: after acknowledgement a laptop action may already be in flight.
 // Existing D1 schema has no 'cancelled' state, so record an explicit terminal error.
 async cancelJob(jobId,userId,now){
   const changed=await first(this.db,`UPDATE aqex_jobs
     SET state='failed',error='CANCELLED_BEFORE_START',updated_at=?,
         lease_token=NULL,lease_device=NULL,lease_until=NULL
     WHERE job_id=? AND user_id=?
       AND (state IN ('approval_required','queued','offline') OR (state='running' AND ack_at IS NULL))
     RETURNING *`,now,jobId,userId);
   if(changed){
     if(changed.approval_id)await run(this.db,`UPDATE aqex_approvals
       SET state='rejected',decided_by=?,decided_at=?
       WHERE approval_id=? AND state='pending'`,userId,now,changed.approval_id);
     await run(this.db,`INSERT INTO aqex_audit(event_type,entity_id,actor_id,at,code)
       VALUES('job_cancelled',?,?,?,'CANCELLED_BEFORE_START')`,jobId,userId,now);
     return jobRow(changed);
   }
   const previous=await this.readJob(jobId);
   if(!previous||previous.userId!==userId)throw new ApiError('NOT_FOUND',404);
   if(previous.error==='CANCELLED_BEFORE_START')return previous;
   if(previous.state==='running'&&previous.ackAt!==null)throw new ApiError('CANCELLATION_REQUIRES_RECONCILIATION',409);
   throw new ApiError('JOB_NOT_CANCELLABLE',409);
 }
 async ack(jobId,deviceId,leaseToken,now){
   const r=await first(this.db,`UPDATE aqex_jobs SET ack_at=? WHERE job_id=? AND state='running'
     AND lease_token=? AND lease_device=? AND lease_until>? AND ack_at IS NULL RETURNING *`,
     now,jobId,leaseToken,deviceId,now);
   if(!r) {
     const old=await this.readJob(jobId);
     if(old?.state==='running'&&old.leaseDevice===deviceId&&old.leaseToken===leaseToken&&old.leaseUntil>now&&old.ackAt!==null)return old;
     throw new ApiError('INVALID_LEASE',409);
   }
   return jobRow(r);
 }
 async complete(jobId,deviceId,leaseToken,outcome,now){
   if(!['completed','failed','uncertain'].includes(outcome.state))throw new ApiError('INVALID_RESULT');
   const error=outcome.state==='completed'?null:outcome.state==='uncertain'?'UNCERTAIN_SIDE_EFFECT':'AGENT_FAILED';
   const result=outcome.state==='completed'?body(outcome.result??{ok:true}):outcome.result!=null?body(outcome.result):null;
   // The lease token is unique per lease, so it proves this device held the job even after lease_until passed.
   const r=await first(this.db,`UPDATE aqex_jobs SET state=?,error=?,uncertain=?,result_json=?,updated_at=?
      WHERE job_id=? AND state='running' AND lease_token=? AND lease_device=? AND ack_at IS NOT NULL RETURNING *`,
     outcome.state==='uncertain'?'failed':outcome.state,error,outcome.state==='uncertain'?1:0,result,now,jobId,leaseToken,deviceId);
   if(r)return jobRow(r);
   // Late result after the server already marked the job uncertain: reconcile from the device receipt.
   if(outcome.state!=='uncertain'){
     const late=await first(this.db,`UPDATE aqex_jobs SET state=?,error=?,uncertain=0,result_json=?,updated_at=?,reconciled_at=?
        WHERE job_id=? AND state='failed' AND uncertain=1 AND error='UNCERTAIN_AFTER_LEASE' AND lease_token=? AND lease_device=? RETURNING *`,
       outcome.state,outcome.state==='completed'?null:'AGENT_FAILED',result,now,now,jobId,leaseToken,deviceId);
     if(late){await run(this.db,`INSERT INTO aqex_audit(event_type,entity_id,actor_id,at,code) VALUES('job_reconciled',?,?,?,?)`,jobId,deviceId,now,outcome.state);return jobRow(late);}
   }
   const old=await this.readJob(jobId);
   // Idempotent re-post of the same final result (lost response) returns the stored job.
   if(old&&old.leaseToken===leaseToken&&old.leaseDevice===deviceId&&old.state===(outcome.state==='uncertain'?'failed':outcome.state)&&body(old.result)===(result??'null'))return old;
   throw new ApiError('INVALID_LEASE',409);
 }
 async failLeased(jobId,deviceId,leaseToken,code,now){
   const r=await first(this.db,`UPDATE aqex_jobs SET state='failed',error=?,updated_at=? WHERE job_id=? AND state='running' AND lease_token=? AND lease_device=? AND ack_at IS NULL RETURNING *`,code,now,jobId,leaseToken,deviceId);
   if(!r)throw new ApiError('INVALID_LEASE',409);return jobRow(r);
 }
 async lockConversation(userId,conversationId,requestId,now,ttl=30){
   const r=await first(this.db,`INSERT INTO aqex_conversation_locks(user_id,conversation_id,request_id,expires_at) VALUES(?,?,?,?)
     ON CONFLICT(user_id,conversation_id) DO UPDATE SET request_id=excluded.request_id,expires_at=excluded.expires_at
     WHERE aqex_conversation_locks.expires_at<=? OR aqex_conversation_locks.request_id=excluded.request_id RETURNING request_id`,userId,conversationId,requestId,now+ttl,now);
   return r?.request_id===requestId;
 }
 async unlockConversation(userId,conversationId,requestId){
   await run(this.db,'DELETE FROM aqex_conversation_locks WHERE user_id=? AND conversation_id=? AND request_id=?',userId,conversationId,requestId);
 }
 async createLiveSession(s){
   // device_id exists only after migration 008; sessions without a device keep the original statement.
   if(s.deviceId)await run(this.db,`INSERT INTO aqsa_live_sessions(sid,user_id,role,company_id,secret_fp,created_at,last_seen,device_id) VALUES(?,?,?,?,?,?,?,?)`,
     s.sid,s.userId,s.role,s.companyId,s.secretFp,s.createdAt,s.createdAt,s.deviceId);
   else await run(this.db,`INSERT INTO aqsa_live_sessions(sid,user_id,role,company_id,secret_fp,created_at,last_seen) VALUES(?,?,?,?,?,?,?)`,
     s.sid,s.userId,s.role,s.companyId,s.secretFp,s.createdAt,s.createdAt);
   await run(this.db,`INSERT INTO aqex_audit(event_type,entity_id,actor_id,at,code) VALUES('session_login',?,?,?,?)`,s.sid.slice(0,12),s.userId,s.createdAt,s.role);
 }
 async readLiveSession(sid){
   const r=await first(this.db,'SELECT * FROM aqsa_live_sessions WHERE sid=?',sid);
   return r?{sid:r.sid,userId:r.user_id,role:r.role,companyId:r.company_id,secretFp:r.secret_fp,createdAt:r.created_at,lastSeen:r.last_seen,revokedAt:r.revoked_at,
     deviceId:r.device_id??null,stepUpAt:r.step_up_at??null}:null;
 }
 /** Fresh PIN proof on one live session (migration 010). Only an active session can be stepped up. */
 async setLiveSessionStepUp(sid,now,actor){
   const r=await first(this.db,'UPDATE aqsa_live_sessions SET step_up_at=?,last_seen=? WHERE sid=? AND revoked_at IS NULL RETURNING sid',now,now,sid);
   if(!r)throw new ApiError('UNAUTHENTICATED',401);
   await run(this.db,`INSERT INTO aqex_audit(event_type,entity_id,actor_id,at,code) VALUES('step_up',?,?,?,'')`,sid.slice(0,12),String(actor||'session').slice(0,40),now);
 }
 // ---- trusted devices (aqsa_executor_008_trusted_devices_REVIEW_ONLY.sql)
 async createTrustedDevice(d){
   await this.db.batch([
    this.db.prepare(`INSERT INTO aqsa_trusted_devices(device_id,user_id,role,company_id,secret_fp,label,token_hash,created_at,last_used_at,expires_at)
      VALUES(?,?,?,?,?,?,?,?,?,?)`).bind(d.deviceId,d.userId,d.role,d.companyId,d.secretFp,d.label,d.tokenHash,d.createdAt,d.createdAt,d.expiresAt),
    this.db.prepare(`INSERT INTO aqex_audit(event_type,entity_id,actor_id,at,code) VALUES('device_enrolled',?,?,?,?)`).bind(d.deviceId,d.userId,d.createdAt,d.role)]);
 }
 async readTrustedDevice(deviceId){
   const r=await first(this.db,'SELECT * FROM aqsa_trusted_devices WHERE device_id=?',deviceId);
   return r?{deviceId:r.device_id,userId:r.user_id,role:r.role,companyId:r.company_id,secretFp:r.secret_fp,label:r.label,tokenHash:r.token_hash,
     prevTokenHash:r.prev_token_hash,rotatedAt:r.rotated_at,createdAt:r.created_at,lastUsedAt:r.last_used_at,expiresAt:r.expires_at,
     revokedAt:r.revoked_at,revokedReason:r.revoked_reason}:null;
 }
 /** Compare-and-swap on the current token hash: two concurrent resumes cannot both rotate. */
 async rotateTrustedDevice({deviceId,oldHash,newHash,now,expiresAt}){
   const r=await first(this.db,`UPDATE aqsa_trusted_devices SET prev_token_hash=token_hash,token_hash=?,rotated_at=?,last_used_at=?,expires_at=?
     WHERE device_id=? AND token_hash=? AND revoked_at IS NULL RETURNING user_id`,newHash,now,now,expiresAt,deviceId,oldHash);
   if(r)await run(this.db,`INSERT INTO aqex_audit(event_type,entity_id,actor_id,at,code) VALUES('device_resume',?,?,?,'')`,deviceId,r.user_id,now);
   return !!r;
 }
 /** Device and every live session it minted are revoked in one transaction. */
 async revokeTrustedDevice(deviceId,{reason,actor,now}){
   const [dev]=await this.db.batch([
    this.db.prepare(`UPDATE aqsa_trusted_devices SET revoked_at=?,revoked_reason=? WHERE device_id=? AND revoked_at IS NULL`).bind(now,String(reason).slice(0,40),deviceId),
    this.db.prepare(`UPDATE aqsa_live_sessions SET revoked_at=? WHERE device_id=? AND revoked_at IS NULL`).bind(now,deviceId)]);
   const changed=(dev?.meta?.changes??0)>0;
   if(changed)await run(this.db,`INSERT INTO aqex_audit(event_type,entity_id,actor_id,at,code) VALUES(?,?,?,?,?)`,
    reason==='token_reuse'?'device_token_reuse':'device_revoked',deviceId,String(actor||'system').slice(0,40),now,String(reason).slice(0,40));
   return changed;
 }
 /** «اطلع من كل الأجهزة»: also ends live sessions opened by PIN without a remembered device. */
 async revokeLiveSessionsFor({userId=null,exceptSid=null,actor,now}){
   const r=await run(this.db,`UPDATE aqsa_live_sessions SET revoked_at=? WHERE revoked_at IS NULL AND (? IS NULL OR user_id=?) AND sid<>?`,
     now,userId,userId,exceptSid??'');
   await run(this.db,`INSERT INTO aqex_audit(event_type,entity_id,actor_id,at,code) VALUES('sessions_revoked',?,?,?,?)`,
     userId??'everyone',String(actor||'system').slice(0,40),now,String(r?.meta?.changes??0));
   return r?.meta?.changes??0;
 }
 async listTrustedDevices({userId=null}={}){
   const rows=await all(this.db,`SELECT device_id,user_id,role,company_id,label,created_at,last_used_at,expires_at,revoked_at,revoked_reason
     FROM aqsa_trusted_devices WHERE (? IS NULL OR user_id=?) ORDER BY last_used_at DESC LIMIT 100`,userId,userId);
   return rows.map(r=>({deviceId:r.device_id,userId:r.user_id,role:r.role,companyId:r.company_id,label:r.label,createdAt:r.created_at,
     lastUsedAt:r.last_used_at,expiresAt:r.expires_at,revokedAt:r.revoked_at,revokedReason:r.revoked_reason}));
 }
 /** Owner audit view: codes and ids only (aqex_audit never holds PINs, tokens, prompts or document text). */
 async readAudit({limit=100,before=null}={}){
   const rows=await all(this.db,`SELECT event_id,event_type,entity_id,actor_id,at,code FROM aqex_audit
     WHERE (? IS NULL OR event_id<?) ORDER BY event_id DESC LIMIT ?`,before,before,Math.min(Math.max(1,limit|0),200));
   return rows.map(r=>({eventId:r.event_id,eventType:r.event_type,entityId:r.entity_id,actorId:r.actor_id,at:r.at,code:r.code}));
 }
 async touchLiveSession(sid,now){await run(this.db,'UPDATE aqsa_live_sessions SET last_seen=? WHERE sid=? AND revoked_at IS NULL',now,sid);}
 async setLiveSessionCompany(sid,companyId,now){
   const r=await first(this.db,'UPDATE aqsa_live_sessions SET company_id=?,last_seen=? WHERE sid=? AND revoked_at IS NULL RETURNING sid',companyId,now,sid);
   if(!r)throw new ApiError('UNAUTHENTICATED',401);
   await run(this.db,`INSERT INTO aqex_audit(event_type,entity_id,actor_id,at,code) VALUES('session_company',?,?,?,?)`,sid.slice(0,12),'session',now,companyId);
 }
 async revokeLiveSession(sid,now){
   await run(this.db,'UPDATE aqsa_live_sessions SET revoked_at=? WHERE sid=? AND revoked_at IS NULL',now,sid);
   await run(this.db,`INSERT INTO aqex_audit(event_type,entity_id,actor_id,at,code) VALUES('session_logout',?,?,?,?)`,sid.slice(0,12),'session',now,'revoked');
 }
 /** Atomic failed-login counter per bucket and window. Returns failures in the current window after the call. */
 async loginFailures(bucket,now,windowSeconds,{increment}){
   if(!increment){
     const r=await first(this.db,'SELECT failures,window_start FROM aqsa_login_attempts WHERE bucket=?',bucket);
     return r&&r.window_start>now-windowSeconds?r.failures:0;
   }
   const r=await first(this.db,`INSERT INTO aqsa_login_attempts(bucket,window_start,failures) VALUES(?,?,1)
     ON CONFLICT(bucket) DO UPDATE SET failures=CASE WHEN aqsa_login_attempts.window_start<=? THEN 1 ELSE aqsa_login_attempts.failures+1 END,
       window_start=CASE WHEN aqsa_login_attempts.window_start<=? THEN excluded.window_start ELSE aqsa_login_attempts.window_start END
     RETURNING failures`,bucket,now,now-windowSeconds,now-windowSeconds);
   return r.failures;
 }
 async monthTotal(month){
   const budget=await first(this.db,'SELECT * FROM aqex_budget WHERE month=?',month);
   const r=await first(this.db,'SELECT COALESCE(SUM(charged_micros),0) AS cost,COALESCE(SUM(calls),0) AS calls,COALESCE(SUM(CASE WHEN provider_error IS NOT NULL THEN 1 ELSE 0 END),0) AS errors FROM aqex_usage WHERE month=?',month);
   return {month,limitMicros:budget?.limit_micros??null,reservedMicros:budget?.reserved_micros??null,
    estimatedActualMicros:r.cost,apiCalls:r.calls,providerErrors:r.errors,warning:budget?budget.reserved_micros>=budget.limit_micros*0.8:false};
 }
 async provisionBudget(month,limitMicros){
   await run(this.db,'INSERT INTO aqex_budget(month,limit_micros) VALUES(?,?)',month,limitMicros);
 }
 async reserveAI({month,requestId,estimateMicros,provider,model,now}){
   if(!Number.isSafeInteger(estimateMicros)||estimateMicros<=0)throw new ApiError('INVALID_ESTIMATE');
   const old=await first(this.db,'SELECT * FROM aqex_usage WHERE request_id=?',requestId);
   if(old)return {invoke:false,record:old};
   if(!await first(this.db,'SELECT month FROM aqex_budget WHERE month=?',month))throw new ApiError('BUDGET_NOT_CONFIGURED',503);
   try{
     // D1 meta.changes includes the budget trigger's UPDATE. RETURNING identifies
     // the winning insert without mistaking that second write for a replay.
     const inserted=await first(this.db,`INSERT OR IGNORE INTO aqex_usage(request_id,month,estimate_micros,provider,model,created_at) VALUES(?,?,?,?,?,?) RETURNING *`,requestId,month,estimateMicros,provider,model,now);
     if(!inserted)return {invoke:false,record:await first(this.db,'SELECT * FROM aqex_usage WHERE request_id=?',requestId)};
   }catch(e){throw new ApiError('BUDGET_EXCEEDED',429);}
   return {invoke:true,record:await first(this.db,'SELECT * FROM aqex_usage WHERE request_id=?',requestId)};
 }
 /** Phase 2 cost ledger (aqsa_executor_003_REVIEW_ONLY.sql). Idempotent per request_id. */
 async recordTenderCost(record){
   const r=normalizeCostRecord(record);
   await run(this.db,`INSERT OR IGNORE INTO aqsa_tender_costs(request_id,month,tender_id,recipe_id,entity,tier,task,model,
     input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,estimated_cost_micros,batch,created_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,r.requestId,r.month,r.tenderId,r.recipeId,r.entity,r.tier,r.task,r.model,
     r.inputTokens,r.outputTokens,r.cacheReadTokens,r.cacheWriteTokens,r.estimatedCostMicros,r.batch?1:0,r.createdAt);
 }
 /** Per-tender cap hold (audit #1, only with SUHAIL_TENDER_BUDGET_CAPS): one statement inserts this call's row at its
  *  worst-case estimate only if the tender's month spend (settled rows + other open holds) plus the estimate fits the cap.
  *  Two concurrent calls can no longer both pass. Returns true when the row is (or already was) there. */
 async holdTenderCost(record,capMicros){
   const r=normalizeCostRecord(record);
   if(!Number.isSafeInteger(capMicros)||capMicros<=0)throw new ApiError('TENDER_BUDGET_CAPS_INVALID',503);
   await run(this.db,`INSERT INTO aqsa_tender_costs(request_id,month,tender_id,recipe_id,entity,tier,task,model,
     input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,estimated_cost_micros,batch,created_at)
     SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?
     WHERE (SELECT COALESCE(SUM(estimated_cost_micros),0) FROM aqsa_tender_costs WHERE month=? AND tender_id=?)+?<=?
     ON CONFLICT(request_id) DO NOTHING`,r.requestId,r.month,r.tenderId,r.recipeId,r.entity,r.tier,r.task,r.model,
     r.inputTokens,r.outputTokens,r.cacheReadTokens,r.cacheWriteTokens,r.estimatedCostMicros,r.batch?1:0,r.createdAt,
     r.month,r.tenderId,r.estimatedCostMicros,capMicros);
   return !!await first(this.db,'SELECT 1 AS x FROM aqsa_tender_costs WHERE request_id=?',r.requestId);
 }
 /** Replaces a hold with the real usage of that call (or writes it when there was no hold). */
 async settleTenderCost(record){
   const r=normalizeCostRecord(record);
   await run(this.db,`INSERT INTO aqsa_tender_costs(request_id,month,tender_id,recipe_id,entity,tier,task,model,
     input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,estimated_cost_micros,batch,created_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(request_id) DO UPDATE SET recipe_id=excluded.recipe_id,entity=excluded.entity,
     input_tokens=excluded.input_tokens,output_tokens=excluded.output_tokens,cache_read_tokens=excluded.cache_read_tokens,
     cache_write_tokens=excluded.cache_write_tokens,estimated_cost_micros=excluded.estimated_cost_micros`,
     r.requestId,r.month,r.tenderId,r.recipeId,r.entity,r.tier,r.task,r.model,
     r.inputTokens,r.outputTokens,r.cacheReadTokens,r.cacheWriteTokens,r.estimatedCostMicros,r.batch?1:0,r.createdAt);
 }
 /** Drops a hold whose call was never sent (e.g. the monthly cap refused it). Only an untouched hold row matches. */
 async releaseTenderCost(requestId){
   await run(this.db,'DELETE FROM aqsa_tender_costs WHERE request_id=? AND input_tokens=0 AND output_tokens=0',requestId);
 }
 /** Real recorded spend of one tender in one month (per-tender cap). */
 async tenderSpentMicros(month,tenderId){
   const r=await first(this.db,'SELECT COALESCE(SUM(estimated_cost_micros),0) AS s FROM aqsa_tender_costs WHERE month=? AND tender_id=?',month,tenderId);
   return Number(r?.s??0);
 }
 async tenderCostReport(month){
   const rows=await all(this.db,'SELECT * FROM aqsa_tender_costs WHERE month=? ORDER BY created_at LIMIT 5000',month);
   return summarizeCosts(rows.map(x=>({requestId:x.request_id,month:x.month,tenderId:x.tender_id,recipeId:x.recipe_id,
     entity:x.entity,tier:x.tier,task:x.task,model:x.model,inputTokens:x.input_tokens,outputTokens:x.output_tokens,
     cacheReadTokens:x.cache_read_tokens,cacheWriteTokens:x.cache_write_tokens,estimatedCostMicros:x.estimated_cost_micros,
     batch:x.batch===1,createdAt:x.created_at})),month);
 }
 async startAI(requestId){
   const r=await first(this.db,'UPDATE aqex_usage SET started=1,calls=1 WHERE request_id=? AND started=0 RETURNING *',requestId);
   if(!r)throw new ApiError('AI_REQUEST_REPLAY',409);return r;
 }
 /** provisional:true records an interim charge (e.g. a batch at its estimate) without spending the one-time
  *  reconciliation (reconciled_at): the later final report reconciles against the real cost (audit #2). */
 async reportAI(requestId,{inputTokens=0,outputTokens=0,chargedMicros=0,audioSeconds=0,providerError=null,provisional=false}){
   const r=await first(this.db,`UPDATE aqex_usage SET input_tokens=?,output_tokens=?,charged_micros=?,audio_seconds=?,provider_error=?
     WHERE request_id=? AND started=1 RETURNING *`,inputTokens,outputTokens,chargedMicros,audioSeconds,providerError,requestId);
   if(!r)throw new ApiError('NOT_FOUND',404);
   // A failed call keeps its full reservation (the provider may still bill it). Once only: reconciled_at guards replays.
   if(this.reconcileBudget&&provisional!==true&&!providerError&&Number.isSafeInteger(chargedMicros)&&chargedMicros>=0){
     // Best effort: the paid answer is already in hand; a reconciliation problem (e.g. migration 009 missing)
     // only leaves the old, more conservative reservation in place.
     try{await this.db.batch([
      this.db.prepare(`UPDATE aqex_budget SET reserved_micros=MAX(0,reserved_micros-?+?) WHERE month=?
        AND EXISTS(SELECT 1 FROM aqex_usage WHERE request_id=? AND reconciled_at IS NULL)`).bind(r.estimate_micros,chargedMicros,r.month,requestId),
      this.db.prepare('UPDATE aqex_usage SET reconciled_at=? WHERE request_id=? AND reconciled_at IS NULL').bind(Math.floor(Date.now()/1000),requestId)]);}
     catch(e){console.warn('SUHAIL_BUDGET_RECONCILE_FAILED',e?.message);}
   }
   return r;
 }
}
