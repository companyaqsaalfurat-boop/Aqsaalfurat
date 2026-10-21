import {D1Store} from '../aqsa-executor/d1-store.mjs';
import {createOptInOpenAIClassifier} from '../aqsa-executor/openai-classifier.mjs';
import {sha256} from '../aqsa-executor/crypto.mjs';
import {DEVICE_OPERATIONS} from '../aqsa-executor/validation.mjs';
import {createReferencePorts} from '../../aqsa-core/src/index.mjs';
import {AQSA_REFERENCE} from '../../aqsa-core/reference/aqsa-reference.mjs';
import {createLiveService} from './service.mjs';
import {json} from './session.mjs';
import {verifyPackageAuthorization,cachedTender} from './decisions.mjs';
export {SuhailDecisionGate} from './decision-gate.mjs';
import {gateStub,readGateState} from './decision-gate.mjs';
import {createSuhailV2Routes} from './suhail-v2.mjs';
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
export async function bindManagerDecision(env,{tenderId,decision,companyId,analysisJobId,analysisReviewed}){
 if(env.AQSA_LIVE_ENABLED!=='1')return {bindable:false,reason:'legacy_mode_not_authoritative'};
 if(!env.AQSA_LIVE_DB||!env.OFFICE_KV||!env.AQSA_DECISION_GATE)
   throw new Error('LIVE_DECISION_AUTHORITY_NOT_CONFIGURED');
 const companies=companyList(env),company=companyId||env.AQSA_COMPANY_ID;
 if(!companies.includes(company))throw new Error('COMPANY_NOT_CONFIGURED');
 const stub=gateStub(env.AQSA_DECISION_GATE,{tender_id:tenderId,company_id:company});
 const res=await stub.fetch('https://gate.internal/decide',{method:'POST',
   body:JSON.stringify({tenderId,companyId:company,decision,now:Math.floor(Date.now()/1000),
     analysisJobId,analysisReviewed})});
 if(!res.ok)throw new Error('STRONG_DECISION_GATE_FAILED');
 const body=await res.json();
 if(!body?.ok||!body?.bound?.decision_id)throw new Error('STRONG_DECISION_GATE_UNCONFIRMED');
 return body.bound;
}
export async function liveWorkerFetch(request,env,assets){
 const path=new URL(request.url).pathname;
 if(env.AQSA_LIVE_ENABLED!=='1')return json({error:'LIVE_DISABLED'},503);
 if(path==='/aqsa-live'||path==='/suhail-app')return Response.redirect(new URL(path+'/',request.url),302);
 if(path.startsWith('/aqsa-live/')||path.startsWith('/suhail-app/')){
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
 // Emergency suspension of package authorization during a management decision incident.
 const verify=ids=>env.AQSA_DECISIONS_FROZEN==='1'
  ?Promise.resolve({authorized:false,reason:'management_decisions_frozen',...ids})
  :verifyPackageAuthorization(db,kv,ids,now(),x=>readGateState(env.AQSA_DECISION_GATE,x));
 const reference=createReferencePorts(AQSA_REFERENCE);
 // AI stays off unless the owner explicitly enables it, sets a secret/model and
 // approves token prices. An absent monthly D1 budget still blocks all paid calls.
 const store=new D1Store(db);
 let classifyWithAI=null;
 try{classifyWithAI=createOptInOpenAIClassifier({env,store});}
 catch{classifyWithAI=null;}
 const service=createLiveService({store,businessPorts:{...cachedTenderPorts(kv,reference),
   verifyPackageAuthorization:async x=>verify({tender_id:x.tender_id,company_id:x.company_id})},
  secret:env.AQSA_SESSION_SECRET,origin,resolvePin,currentFp,companies,deviceSecrets:deviceConfig(env),enabledOperations:deviceOps(env),
  executorPorts:{...(classifyWithAI?{classifyWithAI}:{}),verifyPackageAuthorization:verify,draftRequestParams:async({identity,tenderId,authorization})=>{
   const item=await cachedTender(kv,tenderId),company=await reference.getCompany(identity.companyId);
   if(!item||!company||authorization.company_id!==company.id||authorization.tender_id!==String(tenderId))return null;
   const s=(v,n)=>String(v??'').trim().slice(0,n);
   return {tender_id:String(tenderId),company_id:company.id,company_key:company.factory_key,decision_id:authorization.decision_id,binding_hash:authorization.binding_hash,
    title:s(item.title,300)||'—',number:s(item.number,100),entity:s(item.entity,300),closing:s(item.close,40)};
  }},
  addonFactory:({auth,store,businessPorts})=>createSuhailV2Routes({
   verifySession:auth.verify,store,businessPorts,
   enabledBrain:env.SUHAIL_BRAIN_V2_ENABLED==='1',
   bridgeToExistingUi:env.SUHAIL_ASSISTANT_V2_BRIDGE_ENABLED==='1',
   enabledNotifications:env.SUHAIL_NOTIFICATIONS_V2_ENABLED==='1'
   // No verified recipient/record resolver was supplied. Notification delivery remains OFF.
   // Draft requests remain OFF here until post-ACK authorization is independently verified.
  })});
 return service.fetch(request);
}
