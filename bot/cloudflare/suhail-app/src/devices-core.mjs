// دوال نقية لشاشة «الأجهزة وسجل التدقيق»: تنسيق وترجمة وفحص أخطاء، بدون DOM ولا شبكة (قابلة للاختبار).
// ما تمرّ هنا أي بصمة أو hash: الدوال تاخذ حقول معروفة بس وتتجاهل أي شي ثاني.
const MINUTE=60,HOUR=3600,DAY=86400;
const toSec=t=>{const n=Number(t);return Number.isFinite(n)&&n>0?(n>1e12?Math.floor(n/1000):Math.floor(n)):null;};
const unit=(n,one,two,few,many)=>n===1?one:n===2?two:n>=3&&n<=10?`${n} ${few}`:`${n} ${many}`;

export function relativeAr(ts,now){
 const t=toSec(ts),n=toSec(now);
 if(t===null||n===null)return '—';
 const d=n-t;
 if(d<45)return 'هسة';
 if(d<HOUR)return 'قبل '+unit(Math.round(d/MINUTE),'دقيقة','دقيقتين','دقايق','دقيقة');
 if(d<DAY)return 'قبل '+unit(Math.floor(d/HOUR),'ساعة','ساعتين','ساعات','ساعة');
 return 'قبل '+unit(Math.floor(d/DAY),'يوم','يومين','أيام','يوم');
}
export function untilAr(ts,now){
 const t=toSec(ts),n=toSec(now);
 if(t===null||n===null)return '—';
 const d=t-n;
 if(d<=0)return 'انتهى';
 if(d<HOUR)return 'بعد '+unit(Math.max(1,Math.round(d/MINUTE)),'دقيقة','دقيقتين','دقايق','دقيقة');
 if(d<DAY)return 'بعد '+unit(Math.floor(d/HOUR),'ساعة','ساعتين','ساعات','ساعة');
 return 'بعد '+unit(Math.floor(d/DAY),'يوم','يومين','أيام','يوم');
}
export function dateAr(ts){
 const t=toSec(ts);if(t===null)return '—';
 return new Date(t*1000).toISOString().slice(0,16).replace('T',' ');
}

export const ROLE_LABEL={owner:'المالك',director:'المدير'};
const REVOKE_REASON={'revoked_by_harith':'ألغاه حارث','revoked_by_hussein':'ألغاه المدير',pin_changed:'تغيّر الرمز',token_reuse:'اشتباه سرقة الرمز',logout:'تسجيل خروج'};

export function deviceView(d,now){
 const active=d.active===true&&!d.revoked_at;
 const state=d.revoked_at?'revoked':(!active?'expired':'active');
 return {
  id:String(d.device_id??''),
  label:String(d.label||'جهاز بدون اسم'),
  who:String(d.user_name||d.user||''),
  role:ROLE_LABEL[d.role]??'',
  lastUsed:relativeAr(d.last_used_at,now),
  expires:state==='active'?untilAr(d.expires_at,now):dateAr(d.expires_at),
  state,
  stateLabel:{active:'فعّال',revoked:'ملغي',expired:'منتهي'}[state],
  reason:d.revoked_at?(REVOKE_REASON[d.revoked_reason]??''):'',
  current:d.current===true,
  canRevoke:state==='active'
 };
}
export function devicesView(list,now){
 return (Array.isArray(list)?list:[]).map(d=>deviceView(d,now)).sort((a,b)=>
  (b.current-a.current)||((a.state==='active'?0:1)-(b.state==='active'?0:1)));
}

const EVENTS={
 session_login:['دخول','ok'],session_logout:['خروج','ok'],
 device_enrolled:['تذكّر جهاز','ok'],device_resume:['رجوع بدون رمز','ok'],device_revoked:['إلغاء جهاز','warn'],
 device_token_reuse:['⚠️ محاولة استعمال رمز مسروق — انلغى الجهاز','danger'],
 job_state:['تغيّر حالة مهمة','ok'],approval_decided:['قرار موافقة','ok'],decision_bound:['ربط قرار «ندخل»','ok'],
 job_reconciled:['مطابقة مهمة','ok'],session_company:['تغيير الشركة','ok'],sessions_revoked:['إنهاء جلسات','warn'],
 step_up:['تأكيد بالرمز','ok']
};
export function eventLabel(type){return (EVENTS[type]??[String(type||'حدث').slice(0,40),'ok'])[0];}
export function eventSeverity(type){return (EVENTS[type]??['','ok'])[1];}
export function auditView(e,now){
 return {
  id:e.id,
  label:eventLabel(e.type),
  severity:eventSeverity(e.type),
  who:String(e.actor_name||e.actor||''),
  when:relativeAr(e.at,now),
  exact:dateAr(e.at),
  // معرّف الجلسة (بصمة sid) ما ينعرض: بأحداث الجلسات نعرض الرمز بس.
  detail:[/^sessions?_/.test(String(e.type))?null:e.entity,e.code].filter(x=>x!==null&&x!==undefined&&x!=='').map(x=>String(x).slice(0,60)).join(' · ')
 };
}

export const canSeeAllDevices=caps=>Array.isArray(caps)&&caps.includes('admin.devices');
export const canSeeAudit=caps=>Array.isArray(caps)&&caps.includes('admin.audit');
export const canSeeOwnDevices=caps=>Array.isArray(caps)&&caps.includes('op.devices.self');

// نص الخطأ للمستخدم. ما نعرض كود الخادم الخام إلا إذا مجهول.
const ERRORS={
 TRUSTED_DEVICES_DISABLED:'ميزة «تذكّر الجهاز» مو مفعلة بعد.',
 STEP_UP_FAILED:'الرمز غلط.',STEP_UP_DISABLED:'التأكيد بالرمز مو مفعّل.',STEP_UP_REQUIRED:'هذا الإجراء يحتاج تأكيد بالرمز.',
 NOT_FOUND:'الجهاز ما انلگى (يمكن انلغى من قبل).',FORBIDDEN:'ما عندك صلاحية لهذا الإجراء.',UNAUTHENTICATED:'انتهت الجلسة. سجّل دخول من جديد.',
 AUDIT_UNAVAILABLE:'سجل التدقيق مو متاح هسة.',TOO_MANY_ATTEMPTS:'محاولات هواية. جرّب بعد شوي.',
 INVALID_DEVICE:'معرّف الجهاز غير صالح.',INVALID_CURSOR:'تعذّر تحميل الصفحة التالية.'
};
export const errorText=code=>ERRORS[code]??('تعذّر تنفيذ الطلب ('+String(code||'خلل').slice(0,40)+').');
