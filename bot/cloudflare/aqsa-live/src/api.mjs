import {createMockAdapter} from './mock.mjs';
import {normalizeTurn,normalizeTenderList,normalizeJob,limited,MAX_TENDERS} from './model.mjs';

export class AuthRequired extends Error { constructor(){super('يلزم تسجيل دخول موثّق لعرض معلومات المكتب.');this.name='AuthRequired';} }
export class ApiFailure extends Error { constructor(message){super(message);this.name='ApiFailure';} }
const ERROR_TEXT=Object.freeze({
  AI_PROVIDER_NOT_APPROVED:'الخدمة المختارة مو مفعّلة حالياً. افتح إعدادات الذكاء واختار خدمة متاحة.',
  AI_PROVIDER_UNAVAILABLE:'خدمة الذكاء غير متاحة حالياً. طلبك ما تحوّل لخدمة ثانية.',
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
    return {...mock,async getTenders(){const data=await mock.getTenders();return {...data,items:normalizeTenderList(data)};},
      async getTenderPage({page=0,pageSize=25,query='',governorate=''}={}){
        if(!Number.isSafeInteger(page)||page<0||page>9999||
           !Number.isSafeInteger(pageSize)||pageSize<1||pageSize>100||
           typeof query!=='string'||query.length>200||
           typeof governorate!=='string'||governorate.length>80)
          throw new ApiFailure('معايير صفحة المناقصات غير صالحة.');
        const data=await mock.getTenders(),items=normalizeTenderList(data);
        const norm=x=>String(x??'').normalize('NFKC').replace(/[أإآ]/g,'ا').replace(/ى/g,'ي').toLowerCase();
        const text=norm(query.trim()),gov=norm(governorate.trim());
        const filtered=items.filter(x=>(!gov||norm(x.governorate)===gov)&&
          (!text||[x.id,x.title,x.governorate,x.sector,x.issuer].some(v=>norm(v).includes(text))));
        const offset=page*pageSize;
        return {items:filtered.slice(offset,offset+pageSize),total:filtered.length,
          page,page_size:pageSize,next_page:offset+pageSize<filtered.length?page+1:null,
          governorates:[...new Set(items.map(x=>x.governorate).filter(Boolean))].sort(),mode:'mock'};
      },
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
    async getTenderPage({page=0,pageSize=25,query='',governorate='',signal}={}){
      if(!Number.isSafeInteger(page)||page<0||page>9999||
         !Number.isSafeInteger(pageSize)||pageSize<1||pageSize>100||
         typeof query!=='string'||query.length>200||
         typeof governorate!=='string'||governorate.length>80)
        throw new ApiFailure('معايير صفحة المناقصات غير صالحة.');
      const qs=new URLSearchParams({page:String(page),page_size:String(pageSize)});
      if(query.trim())qs.set('query',query.trim());
      if(governorate)qs.set('governorate',governorate);
      const data=await load(routes.tenders+'?'+qs,{signal});
      if(!Array.isArray(data.items)||data.page!==page||data.page_size!==pageSize||
         !Number.isSafeInteger(data.total)||data.total<0||
         data.items.length>pageSize||data.items.length>data.total||
         (data.next_page!==null&&data.next_page!==undefined&&data.next_page!==page+1))
        throw new ApiFailure('بيانات صفحة المناقصات غير متطابقة.');
      return {...data,items:normalizeTenderList(data.items)};
    },
    async getTenders(signal){
      const data=await load(routes.tenders,{signal});
      const items=[...(Array.isArray(data.items)?data.items:[])];
      let next=data.next_page??null;
      const visited=new Set([0]);
      // Load every server page; never silently hide a missing page.
      while(next!==null){
        if(!Number.isSafeInteger(next)||next<1||next>9999||visited.has(next))throw new ApiFailure('فهرس صفحات المناقصات غير صالح.');
        visited.add(next);
        const page=await load(routes.tenders+'?page='+next,{signal});
        if(!Array.isArray(page.items)||page.page!==next)throw new ApiFailure('صفحة مناقصات ناقصة أو غير متطابقة.');
        items.push(...page.items);
        next=page.next_page??null;
      }
      if(Number.isSafeInteger(data.total)&&data.total>items.length)throw new ApiFailure('بعض صفحات المناقصات لم تصل؛ حاول تحديث المصدر.');
      if(items.length>MAX_TENDERS)throw new ApiFailure('عدد المناقصات أكبر من قدرة العرض القديم؛ استخدم العرض بالصفحات.');
      return {items:normalizeTenderList(items),updated_at:data.updated_at??null,mode:'real',total:data.total??items.length};
    },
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
