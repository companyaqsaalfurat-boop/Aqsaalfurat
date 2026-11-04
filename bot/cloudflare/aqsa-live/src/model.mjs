// AQSA LIVE v1 — pure, dependency-free presentation model. Never authorizes actions.
export const SCREENS = new Set(['tenders', 'assistant', 'work']);
export const STATUSES = new Set(['ok', 'clarification', 'approval_required', 'error']);
export const JOB_STATES = new Set(['received', 'approval_required', 'queued', 'running', 'completed', 'failed', 'offline']);
export const MAX_TENDERS = 10000; // Legacy full-feed callers only. Suhail screen fetches server pages instead.
export const limited = (v, max = 240) => typeof v === 'string' ? v.trim().slice(0, max) : '';
export const validIsoDate = v => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0, 10) === v;
};
export const httpsLink = url => {
  if (typeof url !== 'string') return '';
  try {
    const x = new URL(url);
    return x.protocol === 'https:' && !x.username && !x.password ? x.href : '';
  } catch { return ''; }
};
// الخادم يرجّع المحافظة بمعرّف إنكليزي للتحليل؛ العرض بالعربي
const GOV_AR = Object.freeze({Kirkuk:'كركوك',Baghdad:'بغداد',Nineveh:'نينوى','Salah al-Din':'صلاح الدين',Basra:'البصرة'});
export function normalizeTender(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = limited(String(raw.id ?? raw.tender_id ?? ''), 128);
  if (!id) return null;
  return {
    id,
    rating: ['green','yellow','red'].includes(raw.rating?.color) ? {color:raw.rating.color,reasons:Array.isArray(raw.rating.reasons)?raw.rating.reasons.filter(r=>typeof r==='string').slice(0,8).map(r=>limited(r,160)):[]} : null,
    governorate: (Object.hasOwn(GOV_AR,raw.governorate)?GOV_AR[raw.governorate]:limited(raw.governorate, 50)) || 'محافظة غير محددة',
    title: limited(raw.title, 260) || 'عنوان غير متوفر',
    issuer: limited(raw.issuer, 200) || '',
    closing_date: validIsoDate(raw.closing_date) ? raw.closing_date : null,
    sector: limited(raw.sector ?? raw.company_sector ?? raw.relevant_company, 90) || 'قطاع غير محدد',
    source_name: limited(raw.source_name ?? raw.source?.name, 90) || '',
    source_url: httpsLink(raw.source_url ?? raw.source?.url),
    // Optional original document links, preserved only when the backend actually supplies HTTPS URLs.
    // Never replace a missing file with the tender announcement or a generated placeholder.
    document_url: httpsLink(raw.document_url),
    attachment_url: httpsLink(raw.attachment_url),
    file_url: httpsLink(raw.file_url),
    source_verified: raw.source_verified === true || raw.source?.verified === true,
    is_mock: raw.is_mock === true,
  };
}
export function normalizeTenderList(payload) {
  const values = Array.isArray(payload) ? payload :
    Array.isArray(payload?.items) ? payload.items :
    Array.isArray(payload?.data?.items) ? payload.data.items : [];
  const seen = new Set();
  const normalized = [];
  for (const value of values) {
    if (normalized.length >= MAX_TENDERS) break;
    const x = normalizeTender(value);
    if (!x || seen.has(x.id)) continue;
    seen.add(x.id); normalized.push(x);
  }
  return normalized;
}
export function deadline(tender, now = new Date()) {
  if (!tender?.closing_date || !validIsoDate(tender.closing_date)) return {label:'موعد غير متوفر',tone:'unknown',days:null};
  // Tender deadlines follow the Iraqi office's calendar, not UTC near local midnight.
  const parts = new Intl.DateTimeFormat('en-US', {year:'numeric',month:'2-digit',day:'2-digit',timeZone:'Asia/Baghdad'}).formatToParts(now);
  const part = key => Number(parts.find(x => x.type === key)?.value);
  const today = Date.UTC(part('year'), part('month')-1, part('day'));
  const [y,m,d] = tender.closing_date.split('-').map(Number);
  const days = Math.round((Date.UTC(y,m-1,d)-today)/86400000);
  if (days < 0) return {label:'انتهى التقديم',tone:'expired',days};
  if (days === 0) return {label:'يغلق اليوم',tone:'urgent',days};
  if (days <= 3) return {label:`باقي ${days} يوم`,tone:'urgent',days};
  if (days <= 7) return {label:`باقي ${days} أيام`,tone:'soon',days};
  return {label:`باقي ${days} يوم`,tone:'normal',days};
}
export const readableDate = value => validIsoDate(value) ?
  new Intl.DateTimeFormat('ar-IQ', {year:'numeric',month:'long',day:'numeric', timeZone:'UTC'}).format(new Date(value+'T00:00:00Z')) : 'غير متوفر';
export function normalizeJob(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const state = JOB_STATES.has(raw.state) ? raw.state : 'received';
  return {
    job_id: limited(raw.job_id, 90),
    state,
    title: limited(raw.title, 200) || 'مهمة بدون عنوان',
    tender_title: limited(raw.tender_title ?? raw.tender?.title ?? raw.document_title, 200),
    progress: state === 'running' && typeof raw.progress === 'number' && Number.isFinite(raw.progress) ?
      Math.min(99, Math.max(0, Math.round(raw.progress))) : null,
    result: raw.result ?? null,
    error: limited(typeof raw.error === 'string' ? raw.error : raw.error?.message, 300),
    approval_required: state === 'approval_required' || raw.approval_required === true,
    type: limited(raw.type, 40),
    uncertain: raw.uncertain === true,
    reconciled: raw.reconciled === true,
  };
}
export function normalizeTurn(response) {
  if (!response || typeof response !== 'object' || !STATUSES.has(response.status) || !SCREENS.has(response.screen))
    throw new Error('استجابة المساعد غير مطابقة للعقد');
  const job = response.job == null ? null : normalizeJob(response.job);
  if (response.job != null && !job) throw new Error('بيانات المهمة غير صحيحة');
  return {
    request_id: limited(response.request_id, 100),
    conversation_id: limited(response.conversation_id, 100),
    status: response.status,
    screen: response.screen,
    speech_text: limited(response.speech_text, 1000),
    data: response.data && typeof response.data === 'object' && !Array.isArray(response.data) ? response.data : null,
    actions: validateDisplayActions(response.actions,response.data),
    job, approval: response.approval && typeof response.approval === 'object' ? response.approval : null,
  };
}
export const JOB_LABELS = Object.freeze({
  received:'تم استلام الطلب',approval_required:'تحتاج موافقة آمنة',queued:'بانتظار التنفيذ',
  running:'قيد التنفيذ',completed:'مكتملة حسب الخادم',failed:'فشلت المهمة',offline:'اللابتوب غير متصل'
});
export function renderableResult(result) {
  if (result == null) return {kind:'none'};
  if (typeof result === 'string') return {kind:'text',text:limited(result,3500)};
  if (!result || typeof result !== 'object' || Array.isArray(result)) return {kind:'none'};
  const kind = limited(result.kind, 60);
  if (kind === 'document_preview' && result.authorized === true)
    return {kind, title: limited(result.title,160), text:limited(result.text ?? result.preview,5000)};
  if (kind === 'costing_table' || kind === 'supplier_comparison') {
    const columns = Array.isArray(result.columns) ? result.columns.slice(0,7).map(v=>limited(v,70)) : [];
    const rows = Array.isArray(result.rows) ? result.rows.slice(0,30).map(row =>
      Array.isArray(row) ? row.slice(0,columns.length).map(v=>limited(String(v ?? ''),180)) : []) : [];
    return {kind,columns,rows};
  }
  return {kind:'none'};
}

// Display actions are instructions for bounded renderers, never executable tool names.
export const DISPLAY_ACTIONS=Object.freeze({show_tenders:'tender_list',open_tender:'get_tender_details',show_tender_analysis:'analyze_tender',show_cost_breakdown:'estimate_cost',return_to_idle:'idle'});
export function validateDisplayActions(actions,data){
  if(actions===undefined)return [];
  if(!Array.isArray(actions)||actions.length>5)throw new Error('تعليمات العرض غير صحيحة');
  return actions.map(a=>{
    if(!a||!Object.hasOwn(DISPLAY_ACTIONS,a.type)||DISPLAY_ACTIONS[a.type]!==data?.kind)throw new Error('تعليمات العرض ما تطابق النتيجة');
    const out={type:a.type};
    const identities=[data?.tender_id,data?.details?.tender_id,data?.details?.tender?.id,data?.details?.tender?.tender_id,data?.result?.tender_id].filter(x=>x!==undefined&&x!==null);
    const expected=identities[0]||'';
    if(['open_tender','show_tender_analysis','show_cost_breakdown'].includes(a.type)){
      if(typeof a.tender_id!=='string'||!a.tender_id.trim()||a.tender_id.length>128||!expected||identities.some(id=>typeof id!=='string'||id!==a.tender_id))throw new Error('معرّف المناقصة بالعرض غير مطابق');
      out.tender_id=a.tender_id;
    }else if(a.tender_id!==undefined)throw new Error('معرّف غير متوقع بتعليمات العرض');
    return out;
  });
}
export function updateTenderView(state,event){
  switch(event.type){
    case 'feed':return {...state,idleTenders:normalizeTenderList(event.items)};
    case 'search':return {...state,activeResults:normalizeTenderList(event.items).slice(0,20),selectedId:'',view:'results'};
    case 'select':if(!state.activeResults.some(x=>x.id===event.id))throw new Error('المناقصة مو ضمن نتائج المحادثة');return {...state,selectedId:event.id,view:'details'};
    case 'idle':return {...state,view:'idle'};
    default:return state;
  }
}
export function idleSeconds(value){
  const n=Number(value);return Number.isFinite(n)&&n>=20&&n<=600?Math.round(n):80;
}

export function abandonPendingView(state,conversationId){
  return {...state,conversationId,activeResults:[],selectedId:'',view:'idle'};
}
