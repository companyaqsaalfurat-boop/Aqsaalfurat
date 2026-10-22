import {D1Store} from '../aqsa-executor/d1-store.mjs';
import {createOptInOpenAIClassifier} from '../aqsa-executor/openai-classifier.mjs';
import {sha256} from '../aqsa-executor/crypto.mjs';
import {DEVICE_OPERATIONS,ApiError} from '../aqsa-executor/validation.mjs';
import {createReferencePorts} from '../../aqsa-core/src/index.mjs';
import {AQSA_REFERENCE} from '../../aqsa-core/reference/aqsa-reference.mjs';
import {createLiveService} from './service.mjs';
import {json} from './session.mjs';
import {verifyPackageAuthorization,cachedTender} from './decisions.mjs';
export {SuhailDecisionGate} from './decision-gate.mjs';
import {gateStub,readGateState} from './decision-gate.mjs';
import {createSuhailV2Routes} from './suhail-v2.mjs';
import {createApprovedSuhailAI} from '../suhail-brain/approved-ai.mjs';
import {createMemoryStore} from '../suhail-memory/store.mjs';
import {createCompanyKnowledge} from '../suhail-memory/knowledge.mjs';
import {D1NotificationStore} from '../suhail-notifications/src/d1-store.mjs';
import {createSuhailNotificationEngine} from '../suhail-notifications/src/engine.mjs';
import {createExecutorJobResolver,notifyJobTransition} from '../suhail-notifications/src/executor-adapter.mjs';
import {jobResultModel} from '../aqsa-live/src/insight.mjs';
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
// Telegram owner buttons («💻 حالة اللابتوب») ride the signed D1 path, never the legacy KV queue.
// Only read-only operations the owner already enabled in AQSA_DEVICE_OPS; the result is posted back by telegramJobResult.
const TG_REQUEST='tg-',TG_DEVICE_OPS=['device_status','printer_list'];
export async function queueOwnerDeviceJob(env,type){
 if(env.AQSA_LIVE_ENABLED!=='1'||!env.AQSA_LIVE_DB)return {ok:false,error:'LIVE_DISABLED'};
 if(!Object.keys(deviceConfig(env)).length)return {ok:false,error:'DEVICE_NOT_CONFIGURED'};
 if(!TG_DEVICE_OPS.includes(type)||!deviceOps(env).includes(type))return {ok:false,error:'OP_DISABLED'};
 const store=new D1Store(env.AQSA_LIVE_DB),now=Math.floor(Date.now()/1000);
 const title=type==='printer_list'?'قائمة الطابعات من اللابتوب (تلغرام)':'تقرير حالة اللابتوب (تلغرام)';
 const {job}=await store.newJob({userId:'harith',requestId:TG_REQUEST+crypto.randomUUID(),action:'device_report',type,params:{},title,now});
 const status=await store.deviceStatus(now);
 return {ok:true,jobId:job.jobId,online:status.online,lastSeen:status.lastSeen};
}
/** Message text for a finished Telegram-started job, or null for any other job. */
export function telegramJobText(job){
 if(!job||!String(job.requestId||'').startsWith(TG_REQUEST)||!['completed','failed'].includes(job.state))return null;
 const model=jobResultModel(job);
 if(!model)return '⚠️ اللابتوب ما كمّل «'+job.title+'»'+(job.error?' ('+job.error+')':'');
 const rows=model.rows.map(([k,v])=>'• '+k+': '+v);
 if(job.type==='device_status'&&job.result){
  const r=job.result,yes=v=>v?'✓':'✗';
  if(r.word!==undefined||r.python!==undefined||r.google_drive!==undefined)rows.push('• Word '+yes(r.word)+' · Python '+yes(r.python)+' · Drive '+yes(r.google_drive));
  if(r.print_waiting!==undefined)rows.push('• ينتظر طباعة: '+r.print_waiting);
 }
 return '💻 '+model.title+'\n'+(rows.length?rows.join('\n'):'ماكو بيانات');
}
async function telegramJobResult(env,job){
 const text=telegramJobText(job);
 if(!text||!env.TG_TOKEN||!env.OWNER_ID)return;
 await fetch('https://api.telegram.org/bot'+env.TG_TOKEN+'/sendMessage',{method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({chat_id:env.OWNER_ID,text:text.slice(0,4000)})});
}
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
 if(!res.ok){
  const problem=await res.json().catch(()=>null);
  if(res.status===422 && problem?.error==='MANAGER_REVIEWED_ANALYSIS_REQUIRED')
   throw new Error('MANAGER_REVIEWED_ANALYSIS_REQUIRED');
  throw new Error('STRONG_DECISION_GATE_FAILED');
 }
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
 // In-app notification feed is opt-in and authoritative: it derives events from
 // canonical D1 job rows. No client or model can directly publish events.
 let notificationEngine=null;
 if(env.SUHAIL_NOTIFICATIONS_V2_ENABLED==='1'){
  const resolveCompanyForUser=async userId=>
    ['harith','hussein'].includes(userId)?env.AQSA_COMPANY_ID:null;
  const resolveJobRecipients=async({job,companyId})=>[{
    userId:job.userId,role:job.userId==='harith'?'owner':'director',companyId
  }];
  notificationEngine=createSuhailNotificationEngine({
    store:new D1NotificationStore(db),
    resolveVerifiedRecord:createExecutorJobResolver({
      executorStore:store,resolveCompanyForUser,resolveJobRecipients
    })
  });
 }
 const onJobTransition=async job=>{
  if(!job||!['queued','completed','failed'].includes(job.state))return;
  await telegramJobResult(env,job).catch(()=>console.warn('TELEGRAM_JOB_RESULT_FAILED'));
  if(notificationEngine)await notifyJobTransition({engine:notificationEngine,job});
 };
 let classifyWithAI=null;
 try{classifyWithAI=createOptInOpenAIClassifier({env,store});}
 catch{classifyWithAI=null;}
 const service=createLiveService({store,businessPorts:{...cachedTenderPorts(kv,reference),
   verifyPackageAuthorization:async x=>verify({tender_id:x.tender_id,company_id:x.company_id})},
  secret:env.AQSA_SESSION_SECRET,origin,resolvePin,currentFp,companies,deviceSecrets:deviceConfig(env),enabledOperations:deviceOps(env),onJobTransition,
  verifyDraftStart:async({job,deviceId})=>{
    if(!env.AQSA_DECISION_GATE)return false;
    const stub=gateStub(env.AQSA_DECISION_GATE,{
      tender_id:job.params?.tender_id,company_id:job.params?.company_id});
    const res=await stub.fetch('https://gate.internal/start-state?job_id='+encodeURIComponent(job.jobId));
    if(!res.ok)return false;
    const v=await res.json().catch(()=>null);
    return v?.started===true&&v.job_id===job.jobId&&v.device_id===deviceId&&v.lease_token===job.leaseToken&&v.decision_id===job.params?.decision_id;
  },
  executorPorts:{...(classifyWithAI?{classifyWithAI}:{}),verifyPackageAuthorization:verify,
   startDraftViaGate:async({job,deviceId,leaseToken})=>{
    if(!env.AQSA_DECISION_GATE)throw new ApiError('STRONG_DEVICE_START_REQUIRED',503);
    const {tender_id:tenderId,company_id:companyId}=job.params||{};
    const stub=gateStub(env.AQSA_DECISION_GATE,{tender_id:tenderId,company_id:companyId});
    const res=await stub.fetch('https://gate.internal/start',{method:'POST',
     body:JSON.stringify({jobId:job.jobId,deviceId,leaseToken,tenderId,companyId})});
    const data=await res.json().catch(()=>null);
    if(!res.ok){
     if(res.status===409)throw new ApiError(data?.error==='START_ALREADY_RESERVED_RECONCILE'?
      'START_ALREADY_RESERVED_RECONCILE':'AUTHORIZATION_REVOKED_BEFORE_START',409);
     throw new ApiError('STRONG_DEVICE_START_NOT_CONFIRMED',503);
    }
    if(!data?.started||data.job_id!==job.jobId)
     throw new ApiError('STRONG_DEVICE_START_NOT_CONFIRMED',503);
    return {jobId:data.job_id,started:true};
   },
   ackDraftViaGate:async({job,deviceId,leaseToken})=>{
    if(!env.AQSA_DECISION_GATE)throw new ApiError('STRONG_DEVICE_ACK_REQUIRED',503);
    const {tender_id:tenderId,company_id:companyId}=job.params||{};
    const stub=gateStub(env.AQSA_DECISION_GATE,{tender_id:tenderId,company_id:companyId});
    const res=await stub.fetch('https://gate.internal/ack',{method:'POST',
     body:JSON.stringify({jobId:job.jobId,deviceId,leaseToken,tenderId,companyId})});
    const data=await res.json().catch(()=>null);
    if(!res.ok){
     if(res.status===409&&data?.error==='AUTHORIZATION_REVOKED_BEFORE_ACK')
      throw new ApiError('AUTHORIZATION_REVOKED_BEFORE_ACK',409);
     if(res.status===409&&data?.error==='INVALID_LEASE')
      throw new ApiError('INVALID_LEASE',409);
     throw new ApiError('STRONG_DEVICE_ACK_NOT_CONFIRMED',503);
    }
    if(!data?.acknowledged||data.job_id!==job.jobId)throw new ApiError('STRONG_DEVICE_ACK_NOT_CONFIRMED',503);
    return {jobId:data.job_id,state:data.state};
   },
draftRequestParams:async({identity,tenderId,authorization})=>{
   const item=await cachedTender(kv,tenderId),company=await reference.getCompany(identity.companyId);
   if(!item||!company||authorization.company_id!==company.id||authorization.tender_id!==String(tenderId))return null;
   const s=(v,n)=>String(v??'').trim().slice(0,n);
   return {tender_id:String(tenderId),company_id:company.id,company_key:company.factory_key,decision_id:authorization.decision_id,binding_hash:authorization.binding_hash,
    title:s(item.title,300)||'—',number:s(item.number,100),entity:s(item.entity,300),closing:s(item.close,40)};
  }},
  addonFactory:({auth,store,businessPorts})=>{
   const paid=env.SUHAIL_BRAIN_V2_ENABLED==='1'?createApprovedSuhailAI({env,store}):{provider:null,reasoner:null};
   return createSuhailV2Routes({
   verifySession:auth.verify,store,businessPorts,
   enabledBrain:env.SUHAIL_BRAIN_V2_ENABLED==='1',provider:paid.provider,reasoner:paid.reasoner,
   memoryStore:env.SUHAIL_MEMORY_V2_ENABLED==='1'?createMemoryStore(db):null,
   knowledgeStore:env.SUHAIL_KNOWLEDGE_V2_ENABLED==='1'?createCompanyKnowledge(db):null,
   bridgeToExistingUi:env.SUHAIL_ASSISTANT_V2_BRIDGE_ENABLED==='1',
   enabledNotifications:env.SUHAIL_NOTIFICATIONS_V2_ENABLED==='1',
   notificationEngine
   // Apply optional D1 migrations in isolated staging before enabling.
   // No external Telegram/WebPush delivery is activated here.
   // Draft requests remain OFF in Brain until dispatch authorization is verified.
  });}});
 return service.fetch(request);
}
