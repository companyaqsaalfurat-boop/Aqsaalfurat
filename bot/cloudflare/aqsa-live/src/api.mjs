import {createMockAdapter} from './mock.mjs';
import {normalizeTurn,normalizeTenderList,normalizeJob} from './model.mjs';

export class AuthRequired extends Error { constructor(){super('يلزم تسجيل دخول موثّق لعرض معلومات المكتب.');this.name='AuthRequired';} }
export class ApiFailure extends Error { constructor(message){super(message);this.name='ApiFailure';} }
const routes={turn:'/api/aqsa/v1/assistant/turn',tenders:'/api/aqsa/v1/tenders',job:id=>'/api/aqsa/v1/jobs/'+encodeURIComponent(id)};
export const isLocalPreview = location => ['localhost','127.0.0.1','[::1]'].includes(location.hostname) || location.protocol==='file:';
export function createApi({mode='real',fetchImpl=fetch,useSessionCsrf=false}={}){
  if(mode==='mock') {
    const mock=createMockAdapter();
    return {...mock,async getTenders(){const data=await mock.getTenders();return {...data,items:normalizeTenderList(data)};},
      async turn(request){return normalizeTurn(await mock.turn(request));},
      async job(id){return normalizeJob(await mock.job(id));},
      scenario(type,request){return normalizeTurn(mock.scenario(type,request));}};
  }
  const load=async(url,opts={})=>{
    let res;
    try {res=await fetchImpl(url,{...opts,credentials:'same-origin',cache:'no-store',headers:{'Accept':'application/json',...(opts.body?{'Content-Type':'application/json'}:{}),...(opts.headers||{})}});}
    catch(e){if(e?.name==='AbortError')throw e;throw new ApiFailure('الاتصال بالخادم غير متوفر.');}
    if(res.status===401||res.status===403)throw new AuthRequired();
    if(!res.ok)throw new ApiFailure(`الخادم رجع خطأ HTTP ${res.status}`);
    const type=res.headers?.get?.('content-type')||'';
    if(!type.toLowerCase().includes('application/json'))throw new ApiFailure('الخادم رجّع محتوى غير متوقع.');
    try {return await res.json();}catch{throw new ApiFailure('تعذّر قراءة استجابة الخادم.');}
  };
  return {
    mode:'real',
    async getTenders(signal){const data=await load(routes.tenders,{signal});return {items:normalizeTenderList(data),updated_at:data.updated_at??null,mode:'real'};},
    async turn(request,signal){
      let headers={};
      if(useSessionCsrf){const session=await load('/api/aqsa/v1/session',{signal});if(typeof session.csrf_token!=='string'||!session.csrf_token)throw new AuthRequired();headers={'X-Aqsa-Csrf':session.csrf_token};}
      const data=await load(routes.turn,{method:'POST',body:JSON.stringify(request),signal,headers});return normalizeTurn(data);},
    async job(id,signal){if(!id)throw new ApiFailure('رقم المهمة غير معروف');const data=await load(routes.job(id),{signal});const job=normalizeJob(data);if(!job||job.job_id!==id)throw new ApiFailure('معرّف المهمة غير مطابق');return job;}
  };
}
