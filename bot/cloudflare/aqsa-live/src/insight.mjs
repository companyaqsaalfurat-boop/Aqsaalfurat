// Pure view-model for assistant results. Text only (rendered with textContent). Never authorizes anything.
import {limited} from './model.mjs';
const T=Object.freeze({
 document_requirements_unknown:'متطلبات الوثائق غير معروفة من الإعلان',eligibility_not_documented:'شروط الأهلية مو مذكورة بالإعلان',
 missing_boq:'ماكو جدول كميات',expired_deadline:'موعد الغلق فات',missing_mandatory_document:'وثيقة إلزامية ناقصة',
 qualification_not_verified:'تأهيل غير موثّق',company_identity_mismatch:'هوية الشركة ما تطابق',sector_qualification_unverified:'تأهيل القطاع غير موثّق',
 similar_work:'العمل المماثل',liquidity:'السيولة',manufacturer_authorization:'تخويل المصنع',certificates:'الشهادات',grade_cost_ceiling:'سقف كلفة الدرجة',
 payment_terms:'شروط الدفع',penalties:'الغرامات',duration:'المدة',guarantees:'الضمانات',document_contradictions:'التناقضات بالوثيقة',
 boq:'جدول الكميات',selected_prices:'اختيار الأسعار',labor:'كلفة العمل',transport:'النقل',overhead_percent:'نسبة المصاريف الإدارية',
 contingency_percent:'نسبة الاحتياط',profit_margin_percent:'نسبة الربح',stamps_rate_not_documented:'نسبة الطوابع غير موثّقة',
 other_deductions_not_documented:'استقطاعات ثانية غير موثّقة',estimated_cost_missing:'السعر التخميني مو مذكور',tax_rate_not_documented:'نسبة الضريبة غير موثّقة',
 no_recorded_supplier_for_this_tender:'ماكو مورد محفوظ لمواد هالمناقصة',not_configured:'ربط القرارات غير مفعّل',no_management_decision:'ماكو قرار من المدير',
 management_decided_not_to_enter:'المدير قرر «لا ندخل»',decision_expired:'القرار انتهت مدته',decision_record_altered:'سجل القرار تغيّر',
 decision_without_analysis:'القرار انسجل قبل التحليل',tender_no_longer_in_source:'المناقصة ما عادت بالمصدر',tender_changed_since_decision:'المناقصة تغيّرت بعد القرار',
 analysis_changed_since_decision:'التحليل تغيّر بعد القرار',items:'المواد والكميات',prices_or_percent:'الأسعار أو نسبة الزيادة',
 'aqsa-alfurat':'أقصى الفرات',company:'الشركة',entity:'الجهة',number:'رقم المناقصة',title:'العنوان',closing:'موعد الغلق'
});
export const label=code=>T[code]||limited(String(code??''),80)||'غير معروف';
const money=(v,c)=>typeof v==='string'&&/^\d+(?:\.\d+)?$/.test(v)?v.replace(/\B(?=(\d{3})+(?!\d))/g,',')+' '+(c==='USD'?'دولار':'دينار'):'غير متوفر';
const list=(a,n=30)=>Array.isArray(a)?a.slice(0,n):[];
export function insightModel(data){
 if(!data||typeof data!=='object')return null;
 const kind=data.kind,out={kind,title:'',notes:[],rows:[],lists:[],tone:'info'};
 const add=(t,items)=>{const xs=items.filter(Boolean);if(xs.length)out.lists.push({title:t,items:xs});};
 if(kind==='analyze_tender'||kind==='get_tender_details'){
  const d=data.details||{};const t=d.tender||{};
  out.title=kind==='analyze_tender'?'قراءة أولية للمناقصة — مو حكم أهلية':'تفاصيل المناقصة من المصدر';
  if(t.title)out.rows.push(['العنوان',limited(t.title,300)],['الجهة',limited(t.issuer,200)],['الغلق',limited(t.deadline,20)]);
  if(d.company_id)out.rows.push(['الشركة',label(d.company_id)]);
  if(d.eligibility_verdict)out.rows.push(['الحكم','ما ينحسم من الإعلان — يحتاج وثيقة المناقصة وقرار المدير']);
  add('نواقص وتنبيهات',list(d.flags).map(f=>label(f.code)+(f.severity==='blocker'?' (مانع)':'')));
  add('قائمة الدراسة',list(d.study_checklist).map(x=>label(x.code)+': '+(x.status==='not_in_announcement'?'مو بالإعلان':'مسجّل ويحتاج مراجعة')));
  out.notes.push('القراءة من حقول الإعلان المختصرة بس. ما نعطي «مؤهل» أو «ندخل» من هنا.');
  out.tone='review';
 }else if(kind==='estimate_cost'){
  const r=data.result||{};out.title=r.completeness==='incomplete'?'الكلفة ناقصة — ماكو مجموع نهائي':'حسبة كلفة تحتاج مراجعة';
  if(r.estimated_bid_total)out.rows.push(['المجموع الحسابي',money(r.estimated_bid_total,r.currency)]);
  const dd=r.deductions;if(dd){out.rows.push(['التخميني المعلن',money(dd.estimated_cost,dd.currency||'IQD')]);
   for(const l of list(dd.lines))out.rows.push(['ضريبة '+limited(l.percent,8)+'%',money(l.amount,dd.currency||'IQD')]);}
  if(r.fx_reference)out.rows.push(['سعر الصرف المرجعي',limited(r.fx_reference.usd_iqd,12)+' دينار للدولار']);
  add('الناقص',list(r.missing_inputs).map(label).concat(list(dd?.unknown).map(label)));
  add('مراجع أسعار حارث (مرجع، مو عرض سعر)',list(r.reference_prices,10).map(p=>`${limited(p.spec,120)} — ${money(p.unit_price,p.currency)} / ${limited(p.unit,20)} (${limited(p.context,80)} · ${limited(p.observation_date,10)})`));
  if(!list(r.reference_prices).length)out.notes.push('ما لكيت سعر مرجعي محفوظ يطابق عنوان المناقصة.');
  out.tone=r.completeness==='incomplete'?'warn':'review';
 }else if(kind==='search_suppliers'){
  const r=data.result||{};out.title='الموردون المحفوظين';
  add('الموردون',list(r.results,20).map(s=>`${limited(s.name,120)} — ${limited(s.location,120)}${s.warnings?.length?' · ⚠ '+list(s.warnings,4).join('، '):''}`));
  for(const m of list(r.missing))out.notes.push(label(m));
  out.notes.push('من السجلات المحفوظة بس. ما بحثنا بالإنترنت ولا راسلنا أحد.');
 }else if(kind==='draft_spec'){
  const s=data.spec||{};out.title='مواصفات مسودة — ما انسوى ملف';
  out.rows.push(['النوع',limited(s.document_type,60)],['جاهزة للمصنع',s.ready_to_route_to_factory?'نعم':'لا']);
  add('حقول ناقصة',list(s.missing_fields).map(label));add('تنبيهات',list(s.warnings).map(label));
  out.notes.push('هاي مواصفات بس. الملف ينسوى بالمصنع على اللابتوب بعد قرار المدير.');out.tone='warn';
 }else if(kind==='package_blocked'||kind==='requirements'||kind==='draft_job'){
  const a=data.authorization||{};
  out.title=kind==='package_blocked'?'تجهيز الحزمة موقوف':kind==='draft_job'?'طلب مسودة غير مرقّمة انسجل':'القرار صالح — المتطلبات للمراجعة';
  out.rows.push(['قرار المدير',a.authorized?'«ندخل» صالح لهالمناقصة وهالشركة':label(a.reason)]);
  if(a.expires_at)out.rows.push(['صالح لحد',new Date(a.expires_at*1000).toLocaleString('ar-IQ',{timeZone:'Asia/Baghdad'})]);
  const req=data.requirements||data.result||{};
  if(Array.isArray(req.checklist))out.notes.push(req.checklist.length?'':'متطلبات الوثائق غير معروفة من الإعلان؛ تحتاج وثيقة المناقصة.');
  out.notes=out.notes.filter(Boolean);
  if(kind==='draft_job')out.notes.push('بدون رقم صادر، بدون طباعة، بدون إرسال. النتيجة تظهر بصفحة المهام لمّا اللابتوب يأكدها.');
  out.tone=kind==='package_blocked'?'warn':'info';
 }else if(kind==='decision_channel'||kind==='voice_approval_rejected'){
  out.title='القرار للمدير بس';out.tone='warn';
  out.notes.push('الكلام والصوت ما يسجّلون قرار ولا يخوّلون تنفيذ. المدير يقرر من شاشة القرارات بالتطبيق بعد التحليل.');
  if(kind==='decision_channel'&&data.tender_id)out.rows.push(['حالة القرار',data.package_authorized?'«ندخل» صالح':label(data.reason||'no_management_decision')]);
 }else if(kind==='device_status'){
  out.title='آخر إشارة من اللابتوب';out.rows.push(['متصل',data.online?'نعم (إشارة حديثة)':'لا']);
  out.notes.push('هاي إشارة اتصال، مو تأكيد تنفيذ أي مهمة.');
 }else return null;
 return out;
}
/** Device job results (confirmed by the server) → rows. */
export function jobResultModel(job){
 if(!job||job.state!=='completed'||!job.result||typeof job.result!=='object')return null;
 const r=job.result,rows=[];
 if(job.type==='device_status'){
  for(const [k,l] of [['computer','الجهاز'],['version','نسخة البرنامج'],['battery','البطارية'],['charger','الشاحن'],['default_printer','الطابعة الافتراضية'],['up_since','شغّال من']])if(r[k])rows.push([l,limited(r[k],120)]);
  for(const d of list(r.disks,12))rows.push(['مساحة '+limited(d.drive,4),String(d.free_gb)+' GB']);
  return {title:'حالة اللابتوب (قراءة من الجهاز)',rows};
 }
 if(job.type==='printer_list')return {title:'الطابعات على اللابتوب',rows:list(r.printers,20).map(p=>[limited(p.name,120),`${p.default?'افتراضية · ':''}${limited(p.status,60)} · ${p.jobs} بالطابور`])};
 if(job.type==='draft_tender_request')return {title:'مسودة انكتبت على اللابتوب — بدون رقم ولا طباعة',
  rows:[['الملف',limited(r.file,160)],['المجلد',limited(r.folder,160)],['مرقّمة','لا'],['انطبعت','لا'],['الناقص',list(r.missing).map(label).join('، ')||'—']]};
 return null;
}
