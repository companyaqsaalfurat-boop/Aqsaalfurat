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
/** Latest finished assistant evaluation for the tender (the company's «حللها أول» step), from ai:jobs. */
export async function latestAnalysis(kv,tenderId){
 const jobs=JSON.parse((await kv.get('ai:jobs'))||'[]');
 if(!Array.isArray(jobs))return null;
 const done=jobs.filter(j=>j&&j.ref&&String(j.ref.tender)===String(tenderId)&&j.status==='done'&&typeof j.result==='string'&&j.result.trim())
  .sort((a,b)=>(Number(b.upd)||0)-(Number(a.upd)||0));
 if(!done.length)return null;
 return {ref:String(done[0].id).slice(0,80),hash:await sha256(done[0].result)};
}
export async function cachedTender(kv,tenderId){
 const cache=JSON.parse((await kv.get('itp'))||'null');
 return Array.isArray(cache?.items)?cache.items.find(x=>x&&String(x.id)===String(tenderId))??null:null;
}
/** Baghdad closing time "YYYY-MM-DD HH:MM" → unix seconds (end of that minute), or null. */
export function closingSeconds(close){
 const m=/^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?/.exec(String(close||''));
 if(!m)return null;
 const t=Date.UTC(+m[1],+m[2]-1,+m[3],m[4]===undefined?23:+m[4],m[5]===undefined?59:+m[5])/1000-3*3600;
 return Number.isFinite(t)?t:null;
}
export async function bindingHash(row){
 return fingerprint({decision_id:row.decision_id,tender_id:row.tender_id,company_id:row.company_id,purpose:row.purpose,
  tender_version:row.tender_version,analysis_hash:row.analysis_hash??null});
}
/** Called by /office/decide AFTER its own checks passed (manager PIN). Returns the bound record. */
export async function recordBoundDecision(db,kv,{tenderId,companyId,decision,now}){
 if(!['enter','skip'].includes(decision))throw new Error('INVALID_DECISION');
 const item=await cachedTender(kv,tenderId);
 const version=await tenderVersion(item);
 const analysis=await latestAnalysis(kv,tenderId);
 const close=closingSeconds(item?.close);
 const row={decision_id:randomId('dec'),tender_id:String(tenderId),company_id:companyId,purpose:PACKAGE_PURPOSE,decision,
  tender_version:version??'tender-not-in-cache',analysis_ref:analysis?.ref??null,analysis_hash:analysis?.hash??null,
  decided_by:'manager',decided_at:now,expires_at:Math.min(now+MAX_VALID,close??now+MAX_VALID)};
 row.binding_hash=await bindingHash(row);
 await db.prepare(`INSERT INTO aqsa_decisions(decision_id,tender_id,company_id,purpose,decision,tender_version,analysis_ref,analysis_hash,
   binding_hash,decided_by,decided_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).bind(row.decision_id,row.tender_id,row.company_id,
   row.purpose,row.decision,row.tender_version,row.analysis_ref,row.analysis_hash,row.binding_hash,row.decided_by,row.decided_at,row.expires_at).run();
 await db.prepare(`INSERT INTO aqex_audit(event_type,entity_id,actor_id,at,code) VALUES('decision_bound',?,?,?,?)`)
  .bind(row.decision_id,'manager',now,decision+(analysis?'':':no_analysis')+(item?'':':no_tender')).run();
 return {...row,bindable:decision==='enter'&&!!analysis&&!!item};
}
/**
 * Package preparation is authorized only when the LATEST decision for (tender, company, purpose) is "enter",
 * unexpired, and still matches the current tender record and the current analysis. Fails closed.
 */
export async function verifyPackageAuthorization(db,kv,{tender_id,company_id},now){
 const deny=reason=>({authorized:false,reason,tender_id,company_id,action:PACKAGE_PURPOSE});
 if(!db||!kv||!tender_id||!company_id)return deny('not_configured');
 const row=await db.prepare(`SELECT * FROM aqsa_decisions WHERE tender_id=? AND company_id=? AND purpose=?
   ORDER BY decided_at DESC, rowid DESC LIMIT 1`).bind(String(tender_id),String(company_id),PACKAGE_PURPOSE).first();
 if(!row)return deny('no_management_decision');
 if(row.decision!=='enter')return deny('management_decided_not_to_enter');
 if(row.expires_at<=now)return deny('decision_expired');
 if(row.binding_hash!==await bindingHash(row))return deny('decision_record_altered');
 if(!row.analysis_hash)return deny('decision_without_analysis');
 const item=await cachedTender(kv,tender_id);
 if(!item)return deny('tender_no_longer_in_source');
 if(row.tender_version!==await tenderVersion(item))return deny('tender_changed_since_decision');
 const analysis=await latestAnalysis(kv,tender_id);
 if(!analysis||analysis.hash!==row.analysis_hash)return deny('analysis_changed_since_decision');
 return {authorized:true,tender_id:row.tender_id,company_id:row.company_id,action:PACKAGE_PURPOSE,
  decision_id:row.decision_id,binding_hash:row.binding_hash,expires_at:row.expires_at,tender_version:row.tender_version};
}
/** Read-only status for display (who/when/why), no secrets. */
export async function decisionStatus(db,kv,ids,now){
 const v=await verifyPackageAuthorization(db,kv,ids,now);
 return {package_authorized:v.authorized,reason:v.authorized?null:v.reason,decision_id:v.decision_id??null,expires_at:v.expires_at??null,
  channel:'/office/decide (المدير)'};
}
