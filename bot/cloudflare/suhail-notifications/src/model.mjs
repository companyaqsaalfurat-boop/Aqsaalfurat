/** Public contract for trusted, structured notification events. No LLM generation. */
export const EVENT_KIND=Object.freeze({
  new_tender:'tender',
  high_priority_tender:'tender',
  tender_closing_soon:'tender',
  tender_deadline_changed:'tender',
  tender_awaiting_manager_review:'tender',
  participation_decision_recorded:'participation',
  approval_pending:'approval',
  job_queued:'job',
  job_completed:'job',
  job_failed:'job',
  laptop_offline:'device',
  laptop_reconnected:'device',
  document_ready:'document',
  printing_result_confirmed:'printing',
  company_system_error:'system'
});
export const EVENT_TYPES=Object.freeze(Object.keys(EVENT_KIND));
export const CLASSIFICATIONS=Object.freeze(['company','sensitive','owner']);
export const SEVERITIES=Object.freeze(['info','important','urgent']);
const ID=/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/;
export const validId=x=>typeof x==='string'&&ID.test(x);
export function invariant(ok,code){if(!ok){const e=new Error(code);e.code=code;throw e;}}
export function requireIdentity(identity){
 invariant(identity?.verified===true&&validId(identity.userId)&&validId(identity.companyId)&&['owner','director'].includes(identity.role),'UNAUTHENTICATED');
 return identity;
}
export function allowed(identity,entry){
 return identity.companyId===entry.companyId&&identity.userId===entry.userId&&
   identity.role===entry.role&&(entry.classification!=='owner'||identity.role==='owner');
}
export function textFor(type){
 const templates={
  new_tender:'وصلت مناقصة جديدة موثّقة.',
  high_priority_tender:'توجد فرصة مناقصة مهمة تحتاج مراجعة.',
  tender_closing_soon:'موعد غلق مناقصة قريب، راجع التفاصيل.',
  tender_deadline_changed:'تغيّر موعد غلق مناقصة، راجع الموعد الجديد.',
  tender_awaiting_manager_review:'توجد مناقصة تنتظر مراجعة المدير.',
  participation_decision_recorded:'تم تسجيل قرار المشاركة في المناقصة.',
  approval_pending:'توجد موافقة معلّقة تحتاج مراجعة بالصلاحيات المعتمدة.',
  job_queued:'تم وضع المهمة بالطابور، وما اكتملت بعد.',
  job_completed:'المهمة اكتملت حسب سجل التنفيذ المؤكّد.',
  job_failed:'فشلت مهمة، راجع سجل الخطأ.',
  laptop_offline:'جهاز العمل صار غير متصل.',
  laptop_reconnected:'جهاز العمل رجع متصل.',
  document_ready:'المستند جاهز حسب سجل الملفات.',
  printing_result_confirmed:'تم تأكيد نتيجة الطباعة من سجل الجهاز.',
  company_system_error:'يوجد خطأ بنظام الشركة يحتاج متابعة.'
 };
 invariant(Boolean(templates[type]),'UNKNOWN_EVENT_TYPE');
 return templates[type];
}
export const discreetText='عندك إشعار عمل يحتاج مراجعة داخل النظام.';
export const severityFor=type=>
 ['company_system_error','job_failed','laptop_offline','tender_closing_soon'].includes(type)?'urgent':
 ['high_priority_tender','approval_pending','tender_awaiting_manager_review','tender_deadline_changed'].includes(type)?'important':'info';
export const publicNotification=e=>({
  id:e.id,event_id:e.eventId,type:e.type,subject_id:e.classification==='company'?e.subjectId:null,
  created_at:e.createdAt,severity:e.severity,text:e.text,
  classification:e.classification,read_at:e.readAt??null,delivery:e.delivery??{}
});
