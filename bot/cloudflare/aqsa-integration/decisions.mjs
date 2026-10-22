import {fingerprint,sha256,randomId} from '../aqsa-executor/crypto.mjs';
// Binds the EXISTING management decision (/office/decide, MANAGER_PIN) to the exact tender record,
// company, purpose and analysis it was taken on. This is not a second approval channel: nothing here
// can create a decision; it only records the one /office/decide already accepted and verifies it later.
export const PACKAGE_PURPOSE='prepare_package';
const DAY=86400;
const MAX_VALID=14*DAY;

/** Version of a cached ITP tender record. Any change to these fields voids old decisions. */
export async function tenderVersion(item){
 if(!item||typeof item!=='object')return null;
 const s=v=>v===undefined||v===null?'':String(v).slice(0,400);
 return fingerprint({id:s(item.id),number:s(item.number),title:s(item.title),entity:s(item.entity),close:s(item.close),cost:s(item.cost),cur:s(item.cur)});
}
/**
 * Candidate tender evaluation. A generic finished AI job is NOT evidence of a reviewed
 * analysis. Only a tender-analysis job named explicitly by a manager is eligible.
 * The manager must still attest to having reviewed the result in /office/decide.
 * Result quality itself cannot be proven automatically.
 */
export async function latestAnalysis(kv,tenderId,{jobId}={}){
  if(typeof jobId!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(jobId))return null;
  const jobs=JSON.parse((await kv.get('ai:jobs'))||'[]');
  if(!Array.isArray(jobs))return null;
  const j=jobs.find(x=>x&&String(x.id)===jobId&&x.purpose==='tender_analysis'
    &&x.ref&&String(x.ref.tender)===String(tenderId)&&x.status==='done'
    &&typeof x.result==='string'&&x.result.trim().length>=100);
  if(!j)return null;
  return {ref:String(j.id),hash:await sha256(j.result)};
}
/** A skip must block package preparation even if binding it in D1 fails.
 * KV is eventually consistent: this guard is defence in depth, NOT an instant
 * globally linearizable revocation. Operational fail-closed requires an outage
 * freeze/strongly consistent decision gate before production.
 */
export const decisionGuardKey=(tenderId,companyId)=>`aqsa:decision:blocked:${companyId}:${tenderId}`;
export async function managementGuard(kv,tenderId,companyId){
  return await kv.get(decisionGuardKey(String(tenderId),String(companyId)));
}
export async function cachedTender(kv,tenderId){
 const cache=JSON.parse((await kv.get('itp'))||'null');
 return Array.isArray(cache?.items)?cache.items.find(x=>x&&String(x.id)===String(tenderId))??null:null;
}
/** Baghdad closing time "YYYY-MM-DD HH:MM" → unix seconds (end of that minute), or null. */
export function closingSeconds(close){
 const m=/^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?$/.exec(String(close??''));
 if(!m)return null;
 const [year,month,day]=m.slice(1,4).map(Number);
 const hour=m[4]===undefined?23:Number(m[4]),minute=m[5]===undefined?59:Number(m[5]);
 if(year<2000||year>2100||month<1||month>12||day<1||day>31||hour>23||minute>59)return null;
 // Date.UTC silently normalizes impossible days (e.g. February 31); reject those.
 const stamp=Date.UTC(year,month-1,day,hour,minute);
 const roundtrip=new Date(stamp);
 if(roundtrip.getUTCFullYear()!==year||roundtrip.getUTCMonth()!==month-1
    ||roundtrip.getUTCDate()!==day||roundtrip.getUTCHours()!==hour||roundtrip.getUTCMinutes()!==minute)return null;
 return stamp/1000-3*3600;
}
export async function bindingHash(row){
 return fingerprint({decision_id:row.decision_id,tender_id:row.tender_id,company_id:row.company_id,purpose:row.purpose,
  tender_version:row.tender_version,analysis_hash:row.analysis_hash??null});
}
/** Called by /office/decide AFTER its own checks passed (manager PIN). Returns the bound record. */
export async function recordBoundDecision(db,kv,{tenderId,companyId,decision,now,analysisJobId=null,analysisReviewed=false}){
 if(!['enter','skip'].includes(decision))throw new Error('INVALID_DECISION');
 const item=await cachedTender(kv,tenderId);
 const version=await tenderVersion(item);
 // Only an explicitly selected and manager-reviewed, typed evaluation can authorize enter.
 const analysis=decision==='enter'&&analysisReviewed===true
  ?await latestAnalysis(kv,tenderId,{jobId:analysisJobId}):null;
 if(decision==='enter'&&!analysis)throw new Error('MANAGER_REVIEWED_ANALYSIS_REQUIRED');
 // Block a pending skip before the D1 write, including when D1 is temporarily down.
 if(decision==='skip'){
  await kv.put(decisionGuardKey(tenderId,companyId),JSON.stringify({blocked:true,at:now}),
   {expirationTtl:16*DAY});
 }
 const close=closingSeconds(item?.close);
 // Reject malformed advertised closing dates for ENTER; SKIP must remain possible.
 if(decision==='enter'&&item?.close!=null&&String(item.close).trim()&&close===null)
   throw new Error('INVALID_TENDER_CLOSING_DATE');
 const row={decision_id:randomId('dec'),tender_id:String(tenderId),company_id:companyId,purpose:PACKAGE_PURPOSE,decision,
  tender_version:version??'tender-not-in-cache',analysis_ref:analysis?.ref??null,analysis_hash:analysis?.hash??null,
  decided_by:'manager',decided_at:now,expires_at:Math.min(now+MAX_VALID,close??now+MAX_VALID)};
 row.binding_hash=await bindingHash(row);
 // Cloudflare D1 batch is transactional: decision and audit commit or roll back together.
 if(!db || typeof db.batch!=='function')throw new Error('D1_ATOMIC_BATCH_REQUIRED');
 const decisionStmt=db.prepare(`INSERT INTO aqsa_decisions(decision_id,tender_id,company_id,purpose,decision,tender_version,analysis_ref,analysis_hash,
   binding_hash,decided_by,decided_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).bind(row.decision_id,row.tender_id,row.company_id,
   row.purpose,row.decision,row.tender_version,row.analysis_ref,row.analysis_hash,row.binding_hash,row.decided_by,row.decided_at,row.expires_at);
 const auditStmt=db.prepare(`INSERT INTO aqex_audit(event_type,entity_id,actor_id,at,code) VALUES('decision_bound',?,?,?,?)`)
   .bind(row.decision_id,'manager',now,decision+(analysis?'':':no_analysis')+(item?'':':no_tender'));
 const writes=await db.batch([decisionStmt,auditStmt]);
 if(!Array.isArray(writes)||writes.length!==2||writes.some(r=>r?.success!==true))
   throw new Error('DECISION_ATOMIC_BATCH_NOT_CONFIRMED');
 // Only a committed subsequent enter may remove an older skip guard.
 if(decision==='enter')await kv.delete(decisionGuardKey(tenderId,companyId));
 return {...row,bindable:decision==='enter'&&!!analysis&&!!item};
}
/**
 * Package preparation is authorized only when the LATEST decision for (tender, company, purpose) is "enter",
 * unexpired, and still matches the current tender record and the current analysis. Fails closed.
 */
export async function verifyPackageAuthorization(db,kv,{tender_id,company_id},now,strongGate=null){
 const deny=reason=>({authorized:false,reason,tender_id,company_id,action:PACKAGE_PURPOSE});
 if(!db||!kv||!tender_id||!company_id)return deny('not_configured');
 // No strong decision gate, no authorization. KV is not a revocation authority.
 if(typeof strongGate!=='function')return deny('strong_decision_gate_not_configured');
 const gate=await strongGate({tender_id,company_id});
 if(!gate||gate.decision!=='enter'||!gate.decision_id)
   return deny(gate?.decision==='skip'?'manager_skip_or_binding_pending':'strong_decision_gate_closed');
 if(await managementGuard(kv,tender_id,company_id))return deny('manager_skip_or_binding_pending');
 const row=await db.prepare(`SELECT * FROM aqsa_decisions WHERE tender_id=? AND company_id=? AND purpose=?
   ORDER BY decided_at DESC, rowid DESC LIMIT 1`).bind(String(tender_id),String(company_id),PACKAGE_PURPOSE).first();
 if(!row)return deny('no_management_decision');
 if(row.decision!=='enter')return deny('management_decided_not_to_enter');
 if(row.decision_id!==gate.decision_id)return deny('decision_gate_version_mismatch');
 if(row.expires_at<=now)return deny('decision_expired');
 if(row.binding_hash!==await bindingHash(row))return deny('decision_record_altered');
 if(!row.analysis_hash)return deny('decision_without_analysis');
 const item=await cachedTender(kv,tender_id);
 if(!item)return deny('tender_no_longer_in_source');
 if(item.close!=null&&String(item.close).trim()&&closingSeconds(item.close)===null)
   return deny('invalid_tender_deadline');
 if(row.tender_version!==await tenderVersion(item))return deny('tender_changed_since_decision');
 const analysis=await latestAnalysis(kv,tender_id,{jobId:row.analysis_ref});
 if(!analysis||analysis.hash!==row.analysis_hash)return deny('analysis_changed_since_decision');
 if(await managementGuard(kv,tender_id,company_id))return deny('manager_skip_or_binding_pending');
 return {authorized:true,tender_id:row.tender_id,company_id:row.company_id,action:PACKAGE_PURPOSE,
  decision_id:row.decision_id,binding_hash:row.binding_hash,expires_at:row.expires_at,tender_version:row.tender_version};
}
/** Read-only status for display (who/when/why), no secrets. */
export async function decisionStatus(db,kv,ids,now){
 const v=await verifyPackageAuthorization(db,kv,ids,now);
 return {package_authorized:v.authorized,reason:v.authorized?null:v.reason,decision_id:v.decision_id??null,expires_at:v.expires_at??null,
  channel:'/office/decide (المدير)'};
}
