import {EVENT_KIND,invariant,validId} from './model.mjs';
const DATE=/^\d{4}-\d{2}-\d{2}$/;
const fmt=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Baghdad',year:'numeric',month:'2-digit',day:'2-digit'});
export function baghdadDate(nowMs){
 const p=Object.fromEntries(fmt.formatToParts(new Date(nowMs)).filter(x=>x.type!=='literal').map(x=>[x.type,x.value]));
 return `${p.year}-${p.month}-${p.day}`;
}
function ordinal(d){
 invariant(DATE.test(d),'INVALID_DEADLINE');
 const ms=Date.parse(d+'T00:00:00Z');
 invariant(Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===d,'INVALID_DEADLINE');
 return ms/86400000;
}
export function daysUntilBaghdad(deadline,nowMs){
 const day=typeof deadline==='string'&&DATE.test(deadline)?deadline:
  (typeof deadline==='string'&&Number.isFinite(Date.parse(deadline))?baghdadDate(Date.parse(deadline)):null);
 invariant(Boolean(day),'INVALID_DEADLINE');
 return ordinal(day)-ordinal(baghdadDate(nowMs));
}
export const deadlineBucket=days=>days<0||days>7?null:days===0?'0':days<=1?'1':days<=3?'3':'7';
export function isHighPriority(record,{governorates=[],sectors=[]}={}){
 return record.priority==='high'||governorates.includes(record.governorate)||sectors.includes(record.sector);
}
const STATES={
 new_tender:['open','published'],
 high_priority_tender:['open','published'],
 tender_closing_soon:['open','published'],
 tender_deadline_changed:['open','published'],
 tender_awaiting_manager_review:['review_pending'],
 participation_decision_recorded:['decided'],
 approval_pending:['pending'],
 job_queued:['queued'],
 job_completed:['completed'],
 job_failed:['failed'],
 laptop_offline:['offline'],
 laptop_reconnected:['online'],
 document_ready:['ready'],
 printing_result_confirmed:['confirmed'],
 company_system_error:['active']
};
export function validateVerifiedRecord(type,subjectId,record,nowMs,preferences={}){
 invariant(Boolean(EVENT_KIND[type]),'UNKNOWN_EVENT_TYPE');
 invariant(record&&typeof record==='object'&&record.kind===EVENT_KIND[type]&&record.id===subjectId&&validId(subjectId),'SOURCE_KIND_MISMATCH');
 invariant(validId(record.companyId)&&validId(record.revision)&&STATES[type].includes(record.state),'UNVERIFIED_EVENT_STATE');
 invariant(record.source&&['d1','legacy-telegram','laptop-agent','tender-feed','decision-gate','document-store','system-monitor'].includes(record.source.system)
   &&validId(record.source.reference)&&Number.isFinite(record.source.verifiedAt)
   &&record.source.verifiedAt<=nowMs&&record.source.verifiedAt>0,'SOURCE_NOT_VERIFIED');
 invariant(Array.isArray(record.recipients)&&record.recipients.length>0&&record.recipients.length<=100,'RECIPIENTS_REQUIRED');
 if(type==='high_priority_tender')invariant(isHighPriority(record,preferences),'NOT_HIGH_PRIORITY');
 if(type==='tender_closing_soon'){
  const days=daysUntilBaghdad(record.deadline,nowMs);
  const bucket=deadlineBucket(days);
  invariant(bucket!==null,'NOT_NEAR_DEADLINE');
  return {key:`closing:${bucket}`,days};
 }
 if(type==='tender_deadline_changed')invariant(record.deadlineChanged===true&&record.previousDeadline&&record.deadline&&record.previousDeadline!==record.deadline,'NO_VERIFIED_DEADLINE_CHANGE');
 if(type==='job_completed'){
  // Neither queued nor simulated/mock success is ever treated as a completed task.
  invariant(record.mock!==true&&record.completionEvidence?.verified===true&&
    record.completionEvidence?.actualState==='completed'&&validId(record.completionEvidence?.reference),'JOB_COMPLETION_NOT_PROVEN');
 }
 if(type==='printing_result_confirmed')invariant(record.printEvidence?.verified===true&&record.printEvidence?.actualState==='confirmed','PRINT_NOT_CONFIRMED');
 if(type==='document_ready')invariant(record.artifactConfirmed===true,'DOCUMENT_NOT_CONFIRMED');
 if(type==='laptop_offline')invariant(Number.isFinite(record.lastHeartbeatAt)&&nowMs-record.lastHeartbeatAt>=120000,'DEVICE_NOT_PROVEN_OFFLINE');
 if(type==='laptop_reconnected')invariant(Number.isFinite(record.reconnectedAt)&&record.reconnectedAt>record.offlineSince,'RECONNECT_NOT_PROVEN');
 if(type==='company_system_error')invariant(record.requiresAttention===true,'ERROR_NOT_ACTIONABLE');
 return {key:'revision',days:null};
}
