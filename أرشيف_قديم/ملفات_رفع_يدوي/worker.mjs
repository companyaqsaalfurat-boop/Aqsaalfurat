import {D1Store} from '../aqsa-executor/d1-store.mjs';
import {sha256} from '../aqsa-executor/crypto.mjs';
import {DEVICE_OPERATIONS} from '../aqsa-executor/validation.mjs';
import {createReferencePorts} from '../../aqsa-core/src/index.mjs';
import {AQSA_REFERENCE} from '../../aqsa-core/reference/aqsa-reference.mjs';
import {createLiveService} from './service.mjs';
import {json} from './session.mjs';
import {verifyPackageAuthorization,recordBoundDecision,cachedTender} from './decisions.mjs';
const GOV={كركوك:'Kirkuk',بغداد:'Baghdad',البصرة:'Basra',نينوى:'Nineveh','صلاح الدين':'Salah al-Din'};
const ID=/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}$/;
// Cached projection only. Never crawls, calls AI, invents qualifications or manufactures prices.
export function cachedTenderPorts(kv,corePorts={}){
 const rows=async()=>{
  const raw=await kv.get('itp');if(!raw)throw new Error('TENDER_CACHE_UNAVAILABLE');
  const cache=JSON.parse(raw);if(!Array.isArray(cache.items)||!Number.isFinite(cache.at))throw new Error('INVALID_TENDER_CACHE');
  // A record without an id, title or closing date cannot be analysed; it is left out rather than guessed.
  return cache.items.filter(x=>x&&ID.test(String(x.id??''))&&String(x.title||'').trim()&&/^\d{4}-\d{2}-\d{2}/.test(String(x.close||''))).map(x=>{
   const p={source:'https://itp.iq/BUSINESS/tenders/'+encodeURIComponent(x.id),observed_at:new Date(cache.at).toISOString(),validation_status:'unverified'};
   return {id:String(x.id),title:String(x.title).trim().slice(0,400),issuer:String(x.entity||'').trim().slice(0,300)||'الجهة غير مذكورة بالمصدر',
    sub:String(x.sub||'').slice(0,80)||null,governorate:GOV[x.gov]??(String(x.gov||'').slice(0,80)||'غير محددة'),sector:String(x.category||x.type||'').slice(0,80)||'غير محدد',
    deadline:String(x.close).slice(0,10),number:String(x.number||'').slice(0,100),subject:String(x.subject||'').slice(0,300),
    estimated_cost:String(x.cost??'').trim()||null,currency:String(x.cur||'').slice(0,3)||null,
    requirements:[],eligibility:[],amendments:[],provenance:p};
  });
 };
 return {...corePorts,listTenders:rows,async getTender(id){return (await rows()).find(x=>x.id===id)??null;}};
}
const pinFp=(role,pin)=>sha256('aqsa-live-pin:'+role+':'+pin);
function companyList(env){
 const known=new Set(AQSA_REFERENCE.companies.map(c=>c.id));
 const list=String(env.AQSA_COMPANY_IDS||env.AQSA_COMPANY_ID||'').split(',').map(x=>x.trim()).filter(x=>known.has(x));
 return list.includes(env.AQSA_COMPANY_ID)?list:[];
}
function deviceConfig(env){
 const id=env.AQSA_DEVICE_ID,secret=env.AQSA_DEVICE_SECRET;
 if(typeof id!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(id)||typeof secret!=='string'||secret.length<32)return {};
 // A device key must be independent of every browser/bot credential.
 if(['OFFICE_PIN','MANAGER_PIN','PC_KEY','CODEX_KEY','AQSA_SESSION_SECRET','TG_SECRET','TG_TOKEN','API_KEY','UPDATE_KEY'].some(k=>env[k]&&env[k]===secret))return {};
 return {[id]:secret};
}
const deviceOps=env=>String(env.AQSA_DEVICE_OPS||'').split(',').map(x=>x.trim()).filter(x=>DEVICE_OPERATIONS.has(x));
/** Shared by /office/decide: copies the manager's accepted decision into the bound D1 record (no-op if LIVE is off). */
export async function bindManagerDecision(env,{tenderId,decision,companyId}){
 if(env.AQSA_LIVE_ENABLED!=='1'||!env.AQSA_LIVE_DB||!env.OFFICE_KV)return null;
 const companies=companyList(env),company=companyId||env.AQSA_COMPANY_ID;
 if(!companies.includes(company))return {bindable:false,reason:'company_not_configured'};
 return recordBoundDecision(env.AQSA_LIVE_DB,env.OFFICE_KV,{tenderId,companyId:company,decision,now:Math.floor(Date.now()/1000)});
}
export async function liveWorkerFetch(request,env,assets){
 const path=new URL(request.url).pathname;
 if(env.AQSA_LIVE_ENABLED!=='1')return json({error:'LIVE_DISABLED'},503);
 if(path==='/aqsa-live')return Response.redirect(new URL('/aqsa-live/',request.url),302);
 if(path.startsWith('/aqsa-live/')){
  const asset=assets[path];if(!asset||request.method!=='GET')return json({error:'NOT_FOUND'},404);
  return new Response(asset.body,{headers:{'content-type':asset.type,'cache-control':'no-store','x-content-type-options':'nosniff','x-frame-options':'SAMEORIGIN','referrer-policy':'no-referrer','permissions-policy':'camera=(), microphone=(self), geolocation=()','content-security-policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; manifest-src 'self'; base-uri 'none'; frame-ancestors 'self'; form-action 'self'"}});
 }
 const companies=companyList(env);
 if(!env.AQSA_LIVE_DB||!env.OFFICE_KV||!env.AQSA_SESSION_SECRET||!env.AQSA_COMPANY_ID||!env.AQSA_LIVE_ORIGIN||!companies.length)return json({error:'LIVE_NOT_CONFIGURED'},503);
 // A too-short session secret must close the service with a clear reason, not crash the Worker (error 1101).
 if(String(env.AQSA_SESSION_SECRET).length<32)return json({error:'SESSION_SECRET_TOO_SHORT',need:'AQSA_SESSION_SECRET: 32+ characters'},503);
 // During the domain move both the workers.dev address and the custom domain may be listed (comma separated).
 // Each origin gets its own cookie and CSRF binding; a request from an unlisted origin is refused.
 const origin=new URL(request.url).origin;
 if(!String(env.AQSA_LIVE_ORIGIN).split(',').map(x=>x.trim()).filter(Boolean).includes(origin))return json({error:'ORIGIN_REQUIRED'},403);
 const resolvePin=async pin=>{
  const role=env.OFFICE_PIN&&pin===env.OFFICE_PIN?'owner':env.MANAGER_PIN&&pin===env.MANAGER_PIN?'director':null;
  if(!role)return null;
  return {userId:role==='owner'?'harith':'hussein',role,companyId:env.AQSA_COMPANY_ID,secretFp:await pinFp(role,pin)};
 };
 const currentFp=async role=>{const pin=role==='owner'?env.OFFICE_PIN:env.MANAGER_PIN;return pin?pinFp(role,pin):null;};
 const db=env.AQSA_LIVE_DB,kv=env.OFFICE_KV,now=()=>Math.floor(Date.now()/1000);
 const verify=ids=>verifyPackageAuthorization(db,kv,ids,now());
 const reference=createReferencePorts(AQSA_REFERENCE);
 const service=createLiveService({store:new D1Store(db),businessPorts:{...cachedTenderPorts(kv,reference),
   verifyPackageAuthorization:async x=>verify({tender_id:x.tender_id,company_id:x.company_id})},
  secret:env.AQSA_SESSION_SECRET,origin,resolvePin,currentFp,companies,deviceSecrets:deviceConfig(env),enabledOperations:deviceOps(env),telegramConfigured:Boolean(env.TG_TOKEN),
  executorPorts:{verifyPackageAuthorization:verify,draftRequestParams:async({identity,tenderId,authorization})=>{
   const item=await cachedTender(kv,tenderId),company=await reference.getCompany(identity.companyId);
   if(!item||!company||authorization.company_id!==company.id||authorization.tender_id!==String(tenderId))return null;
   const s=(v,n)=>String(v??'').trim().slice(0,n);
   return {tender_id:String(tenderId),company_id:company.id,company_key:company.factory_key,decision_id:authorization.decision_id,binding_hash:authorization.binding_hash,
    title:s(item.title,300)||'—',number:s(item.number,100),entity:s(item.entity,300),closing:s(item.close,40)};
  }}});
 return service.fetch(request);
}
