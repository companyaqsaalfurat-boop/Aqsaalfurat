import {D1Store} from '../aqsa-executor/d1-store.mjs';
import {createD1ReadPorts} from '../../aqsa-core/src/index.mjs';
import {createLiveService} from './service.mjs';
import {json} from './session.mjs';
// Cached projection only. Never crawls, calls AI, invents qualifications or manufactures prices.
export function cachedTenderPorts(kv,corePorts={}){
 const rows=async()=>{
  const raw=await kv.get('itp');if(!raw)throw new Error('TENDER_CACHE_UNAVAILABLE');
  const cache=JSON.parse(raw);if(!Array.isArray(cache.items)||!Number.isFinite(cache.at))throw new Error('INVALID_TENDER_CACHE');
  return cache.items.map(x=>{
   const p={source:'https://itp.iq/BUSINESS/tenders/'+encodeURIComponent(x.id),observed_at:new Date(cache.at).toISOString(),validation_status:'unverified'};
   const gov={كركوك:'Kirkuk',بغداد:'Baghdad',البصرة:'Basra'}[x.gov]??x.gov;
   return {id:String(x.id),title:x.title,issuer:x.entity||'الجهة غير مذكورة بالمصدر',governorate:gov||'غير محددة',sector:x.category||'غير محدد',deadline:String(x.close||'').slice(0,10),requirements:[],eligibility:[],amendments:[],provenance:p};
  });
 };
 return {...corePorts,listTenders:rows,async getTender(id){return (await rows()).find(x=>x.id===id)??null;}};
}
export async function liveWorkerFetch(request,env,assets){
 const path=new URL(request.url).pathname;
 if(env.AQSA_LIVE_ENABLED!=='1')return json({error:'LIVE_DISABLED'},503);
 if(path==='/aqsa-live')return Response.redirect(new URL('/aqsa-live/',request.url),302);
 if(path.startsWith('/aqsa-live/')){
  const asset=assets[path];if(!asset||request.method!=='GET')return json({error:'NOT_FOUND'},404);
  return new Response(asset.body,{headers:{'content-type':asset.type,'cache-control':'no-store','x-content-type-options':'nosniff','x-frame-options':'DENY','referrer-policy':'no-referrer','permissions-policy':'camera=(), microphone=(self), geolocation=()','content-security-policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"}});
 }
 if(!env.AQSA_LIVE_DB||!env.OFFICE_KV||!env.AQSA_SESSION_SECRET||!env.AQSA_COMPANY_ID||!env.AQSA_LIVE_ORIGIN)return json({error:'LIVE_NOT_CONFIGURED'},503);
 if(new URL(request.url).origin!==env.AQSA_LIVE_ORIGIN)return json({error:'ORIGIN_REQUIRED'},403);
 const resolvePin=async(pin,req)=>{
  const ip=req.headers.get('cf-connecting-ip')||'unknown';const key='aqsa-live:bad:'+ip;
  const count=Number(await env.OFFICE_KV.get(key)||0);if(count>=10)return null;
  const role=env.OFFICE_PIN&&pin===env.OFFICE_PIN?'owner':env.MANAGER_PIN&&pin===env.MANAGER_PIN?'director':null;
  if(!role){await env.OFFICE_KV.put(key,String(count+1),{expirationTtl:900});return null;}
  return {userId:role==='owner'?'harith':'hussein',role,companyId:env.AQSA_COMPANY_ID};
 };
 const service=createLiveService({store:new D1Store(env.AQSA_LIVE_DB),businessPorts:cachedTenderPorts(env.OFFICE_KV,createD1ReadPorts(env.AQSA_LIVE_DB)),secret:env.AQSA_SESSION_SECRET,origin:env.AQSA_LIVE_ORIGIN,resolvePin});
 return service.fetch(request);
}
