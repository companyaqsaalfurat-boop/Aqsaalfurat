import {createMockAdapter} from './mock.mjs';
import {normalizeTurn,normalizeTenderList,normalizeJob,limited} from './model.mjs';

export class AuthRequired extends Error { constructor(){super('يلزم تسجيل دخول موثّق لعرض معلومات المكتب.');this.name='AuthRequired';} }
export class ApiFailure extends Error { constructor(message){super(message);this.name='ApiFailure';} }
const ERROR_TEXT=Object.freeze({
  CONVERSATION_BUSY:'طلبك السابق بعده دا ينعالج. انتظر ثواني وعيد.',REQUEST_PROCESSING:'نفس الطلب بعده دا ينعالج.',
  LOGIN_LOCKED:'الدخول مقفول ربع ساعة بسبب محاولات غلط.',COMPANY_NOT_ALLOWED:'هالشركة مو مضبوطة لهالجلسة.',
  CSRF_VERIFICATION_REQUIRED:'انتهت صلاحية الصفحة. حدّثها.',ORIGIN_REQUIRED:'الطلب مو من صفحة المكتب.'
});
function validateRequestAction(request){
  const a=request?.action;if(a===undefined)return;
  if(!a||a.type!=='open_tender'||typeof a.tender_id!=='string'||!a.tender_id.trim()||a.tender_id.length>128||Object.keys(a).some(k=>!['type','tender_id'].includes(k)))throw new ApiFailure('إجراء الواجهة غير مسموح');
}
const routes={turn:'/api/aqsa/v1/assistant/turn',tenders:'/api/aqsa/v1/tenders',job:id=>'/api/aqsa/v1/jobs/'+encodeURIComponent(id)};
export const isLocalPreview = location => ['localhost','127.0.0.1','[::1]'].includes(location.hostname) || location.protocol==='file:';
export function createApi({mode='real',fetchImpl=fetch,useSessionCsrf=false}={}){
  if(mode==='mock') {
    const mock=createMockAdapter();
    return {...mock,async briefing(){return {morning:'تقرير تجريبي فقط. بيانات المهام والإشعارات ليست حقيقية.',role:'owner',sources:{jobs:false,tenders:false,telegram:'not_configured'},counts:{active_jobs:0,attention_jobs:0,pending_approvals:0,urgent_tenders:0},events:[]};},async getTenders(){const data=await mock.getTenders();return {...data,items:normalizeTenderList(data)};},
      async turn(request){validateRequestAction(request);return normalizeTurn(await mock.turn(request));},
      async job(id){return normalizeJob(await mock.job(id));},
      scenario(type,request){return normalizeTurn(mock.scenario(type,request));}};
  }
  const load=async(url,opts={})=>{
    let res;
    try {res=await fetchImpl(url,{...opts,credentials:'same-origin',cache:'no-store',headers:{'Accept':'application/json',...(opts.body?{'Content-Type':'application/json'}:{}),...(opts.headers||{})}});}
    catch(e){if(e?.name==='AbortError')throw e;throw new ApiFailure('الاتصال بالخادم غير متوفر.');}
    if(res.status===401)throw new AuthRequired();
    if(!res.ok){
      let code='';try{code=String((await res.json())?.error||'');}catch{}
      if(res.status===403&&!ERROR_TEXT[code])throw new AuthRequired();
      throw new ApiFailure(ERROR_TEXT[code]||`الخادم رجع خطأ HTTP ${res.status}`);
    }
    const type=res.headers?.get?.('content-type')||'';
    if(!type.toLowerCase().includes('application/json'))throw new ApiFailure('الخادم رجّع محتوى غير متوقع.');
    try {return await res.json();}catch{throw new ApiFailure('تعذّر قراءة استجابة الخادم.');}
  };
  return {
    mode:'real',
    async briefing(signal){return load('/api/aqsa/v1/briefing',{signal});},
    async getTenders(signal){const data=await load(routes.tenders,{signal});return {items:normalizeTenderList(data),updated_at:data.updated_at??null,mode:'real'};},
    async turn(request,signal){
      validateRequestAction(request);
      let headers={};
      if(useSessionCsrf){const session=await load('/api/aqsa/v1/session',{signal});if(typeof session.csrf_token!=='string'||!session.csrf_token)throw new AuthRequired();headers={'X-Aqsa-Csrf':session.csrf_token};}
      const data=await load(routes.turn,{method:'POST',body:JSON.stringify(request),signal,headers});return normalizeTurn(data);},
    async session(signal){const s=await load('/api/aqsa/v1/session',{signal});
      return {expires_in:Number.isFinite(s.expires_in)?s.expires_in:0,role:limited(s.role,20),company_id:limited(s.company_id,120),
        companies:Array.isArray(s.companies)?s.companies.slice(0,10).map(x=>limited(String(x),120)):[]};},
    async logout(){let csrf='';try{csrf=(await load('/api/aqsa/v1/session')).csrf_token||'';}catch{}
      try{await load('/api/aqsa/v1/session/logout',{method:'POST',body:'{}',headers:{'X-Aqsa-Csrf':csrf}});}catch(e){if(!(e instanceof AuthRequired))throw e;}},
    async switchCompany(companyId){const s=await load('/api/aqsa/v1/session');
      return load('/api/aqsa/v1/session/company',{method:'POST',body:JSON.stringify({company_id:companyId}),headers:{'X-Aqsa-Csrf':s.csrf_token}});},
    async job(id,signal){if(!id)throw new ApiFailure('رقم المهمة غير معروف');const data=await load(routes.job(id),{signal});const job=normalizeJob(data);if(!job||job.job_id!==id)throw new ApiFailure('معرّف المهمة غير مطابق');return job;}
  };
}
