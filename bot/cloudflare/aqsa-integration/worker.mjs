import {createPricingApi} from '../suhail-pricing/api.mjs';
import {createIraqiCatalogueSearch} from '../suhail-pricing/sources.mjs';
import {createWebPriceFinder} from '../suhail-pricing/web-search.mjs';
import {D1Store} from '../aqsa-executor/d1-store.mjs';
import {createOptInOpenAIClassifier} from '../aqsa-executor/openai-classifier.mjs';
import {sha256} from '../aqsa-executor/crypto.mjs';
import {createOutgoing} from '../aqsa-executor/outgoing.mjs';
import {DEVICE_OPERATIONS,ApiError,sensitiveOps} from '../aqsa-executor/validation.mjs';
import {createReferencePorts} from '../../aqsa-core/src/index.mjs';
import {AQSA_REFERENCE} from '../../aqsa-core/reference/aqsa-reference.mjs';
import {createLiveService} from './service.mjs';
import {json} from './session.mjs';
import {createAppHomeApi} from './app-home.mjs';
import {notifyEvent as notifyCore,createAppNotifyApi,addNotifySink as addPushSink} from './app-notify.mjs';
import {createAppPrintApi,listPrintReady} from './print-ready.mjs';
// One module instance for worker.js too (notify sinks, e.g. Web Push, are registered on this same list).
export {registerPackage,printReadyPackage} from './print-ready.mjs';
export {notifyEvent,notifyEnabled,addNotifySink} from './app-notify.mjs';
import {verifyPackageAuthorization,cachedTender} from './decisions.mjs';
export {SuhailDecisionGate} from './decision-gate.mjs';
import {gateStub,readGateState} from './decision-gate.mjs';
import {createSuhailV2Routes} from './suhail-v2.mjs';
import {createArchiveApi} from './archive.mjs';
import {driveGate} from '../aqsa-bot/drive.mjs';
import {createApprovedSuhailAI} from '../suhail-brain/approved-ai.mjs';
import {createDocumentLane} from '../suhail-brain/document-lane.mjs';
import {createD1ResultCache} from '../suhail-brain/result-cache.mjs';
import {createBatchLane,parseBatchConfig} from '../suhail-brain/batch-lane.mjs';
import {createBatchQueue,batchSchedule} from '../suhail-brain/batch-queue.mjs';
import {healthSnapshot} from './health.mjs';
import {observe} from './obs.mjs';
import {createTenderRegister} from '../aqsa-executor/tender-register.mjs';
import {trustedDeviceConfig} from './trusted-devices.mjs';
import {filesR2Enabled,createR2FilesStore} from './files-store.mjs';
import {createEvidenceApi} from './evidence-api.mjs';
import {createTenderWorkspaceApi} from './tender-workspace.mjs';
import {createAppV3Api,makeStudyPersister} from './app-v3.mjs';
import {createAppPushApi,sendPushTickle} from './app-push.mjs';
// V3 (حارث 2026-11-16 «كل وظائف التلغرام تروح للتطبيق»): أي إشعار ينكتب بالجرس يوصل للموبايل كمان «تكّة» بدون محتوى
// (الموبايل يجيب النص بجلسته). يشتغل بس إذا AQSA_APP_PUSH=1؛ sendPushTickle ما يرمي أبداً. الإداري يروح لحارث بس (scopes=['owner']).
addPushSink((env,item,{scopes})=>sendPushTickle(env,{audience:scopes.length===1?'owner':(item.audience==='both'?'both':'manager'),
 latest:{title:item.title,body:item.body,link:item.link}}));
import {createD1EvidenceStore} from '../suhail-memory/evidence.mjs';
// إعداد مسار الوثائق الغلط (مفتاح ناقص أو إعداد خربان) يطفي المسار بس، ما يوكّف بقية سُهيل
function safeDocumentLane(env,store,resultCache=null){
 try{return createDocumentLane({env,store,staticContext:env.SUHAIL_DOCUMENT_LANE_CONTEXT??'',resultCache});}
 catch(e){console.error('SUHAIL_DOCUMENT_LANE_OFF',e?.message);return null;}
}
// Exact AI result cache: OFF unless SUHAIL_AI_RESULT_CACHE=1 AND migration 007 is applied (a missing table is a miss).
function aiResultCache(env){
 if(env.SUHAIL_AI_RESULT_CACHE!=='1'||!env.AQSA_LIVE_DB)return null;
 try{return createD1ResultCache(env.AQSA_LIVE_DB);}catch{return null;}
}
// «ادرسها الليلة» (Batch): OFF unless SUHAIL_BATCH_ENABLED=1 (+ config, key, migration 014). A bad config switches only this lane off.
export function batchQueueFor(env,{resultCache=null,now}={}){
 if(env.SUHAIL_BATCH_ENABLED!=='1'||!env.AQSA_LIVE_DB||!env.AQSA_COMPANY_ID)return null;
 try{
  const cfg=parseBatchConfig(env);
  return createBatchQueue({db:env.AQSA_LIVE_DB,companyId:env.AQSA_COMPANY_ID,maxRequests:cfg.maxRequests,schedule:batchSchedule(env),resultCache,...(now?{now}:{})});
 }catch(e){console.error('SUHAIL_BATCH_OFF',e?.message);return null;}
}
/** Called from the Worker's scheduled(): never throws, never touches anything while the flag is off. */
export async function runBatchCron(env,{fetchImpl,now}={}){
 if(env.SUHAIL_BATCH_ENABLED!=='1')return {skipped:'disabled'};
 try{
  const queue=batchQueueFor(env,{resultCache:aiResultCache(env),now});
  if(!queue)return {skipped:'not_configured'};
  const store=new D1Store(env.AQSA_LIVE_DB,{reconcileBudget:env.SUHAIL_BUDGET_RECONCILE==='1'});
  const lane=createBatchLane({env,store,...(fetchImpl?{fetchImpl}:{}),...(now?{now}:{})});
  return await queue.tick(lane);
 }catch(e){console.error('SUHAIL_BATCH_CRON_FAILED',e?.code??e?.message);return {error:'BATCH_CRON_FAILED'};}
}
import {createMemoryStore} from '../suhail-memory/store.mjs';
import {createCompanyKnowledge} from '../suhail-memory/knowledge.mjs';
import {createApprovedProcedures} from '../suhail-r20/procedures.mjs';
import {D1NotificationStore} from '../suhail-notifications/src/d1-store.mjs';
import {createSuhailNotificationEngine} from '../suhail-notifications/src/engine.mjs';
import {createExecutorJobResolver,notifyJobTransition} from '../suhail-notifications/src/executor-adapter.mjs';
import {jobResultModel} from '../aqsa-live/src/insight.mjs';
import {R19D1Store} from '../suhail-r19/store.mjs';
import {createR19Routes} from '../suhail-r19/routes.mjs';
import {ReviewStore,ReviewWorkflow} from '../suhail-r19/review-workflow.mjs';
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
    estimated_cost:String(x.cost??'').trim()||null,currency:String(x.cur||'').slice(0,3)||null,ministry:String(x.ministry||'').slice(0,300),place:String(x.place||'').slice(0,200),document_price:String(x.doc??'').trim()||null,publish_date:String(x.publish||'').slice(0,40),pdf_url:/^https:\/\//.test(String(x.pdf||''))?String(x.pdf).slice(0,500):null,
    rating:x.rating&&['green','yellow','red'].includes(x.rating.color)?{color:x.rating.color,reasons:Array.isArray(x.rating.reasons)?x.rating.reasons.slice(0,8):[]}:null,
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
const OTHER_SECRETS=['OFFICE_PIN','MANAGER_PIN','PC_KEY','CODEX_KEY','AQSA_SESSION_SECRET','TG_SECRET','TG_TOKEN','API_KEY','UPDATE_KEY'];
function oneDevice(env,id,secret,other){
 if(typeof id!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(id)||typeof secret!=='string'||secret.length<32)return null;
 // A device key must be independent of every browser/bot credential and of the other device.
 if(OTHER_SECRETS.some(k=>env[k]&&env[k]===secret)||(other&&other===secret))return null;
 return [id,secret];
}
/** The office laptop (printing): AQSA_DEVICE_ID/SECRET. */
function deviceConfig(env){
 const d=oneDevice(env,env.AQSA_DEVICE_ID,env.AQSA_DEVICE_SECRET,env.AQSA_FACTORY_DEVICE_SECRET);
 return d?{[d[0]]:d[1]}:{};
}
/** Harith's laptop (the factory): AQSA_FACTORY_DEVICE_ID/SECRET. Never the same id or key as the office one. */
function factoryConfig(env){
 const d=oneDevice(env,env.AQSA_FACTORY_DEVICE_ID,env.AQSA_FACTORY_DEVICE_SECRET,env.AQSA_DEVICE_SECRET);
 return d&&d[0]!==env.AQSA_DEVICE_ID?{[d[0]]:d[1]}:{};
}
const allDevices=env=>({...deviceConfig(env),...factoryConfig(env)});
const deviceRoles=env=>Object.fromEntries(Object.keys(factoryConfig(env)).map(id=>[id,'factory']));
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
// ---------------------------------------------------------------- laptop commands (moved off the old KV queue)
// Every laptop command is a signed D1 job of type laptop_command: the bot, the site and Claude/Codex (bridge.py pc)
// only add jobs; the laptop claims them over HMAC-signed requests and runs fixed functions of its own program.
// Sensitive ones wait for the owner's ✅ in Telegram (the only approval channel; the web approval route is closed).
const LAPTOP_SOURCES=['tg','site','pc'];
const LAPTOP_RESULT_TTL=24*3600;
/** null when laptop commands can be queued, otherwise the reason. */
export function laptopLiveError(env,target='office'){
 if(env.AQSA_LIVE_ENABLED!=='1'||!env.AQSA_LIVE_DB)return 'LIVE_DISABLED';
 if(target==='factory')return Object.keys(factoryConfig(env)).length?null:'FACTORY_NOT_CONFIGURED';
 if(!Object.keys(deviceConfig(env)).length)return 'DEVICE_NOT_CONFIGURED';
 if(!deviceOps(env).includes('laptop_command'))return 'OP_DISABLED';
 return null;
}
export async function queueLaptopCommand(env,{op,args={},source,title,summary='',target='office'}){
 const why=laptopLiveError(env,target);
 if(why)return {ok:false,error:why};
 if(!LAPTOP_SOURCES.includes(source))return {ok:false,error:'BAD_SOURCE'};
 const store=new D1Store(env.AQSA_LIVE_DB),now=Math.floor(Date.now()/1000);
 const sensitive=sensitiveOps(target).has(op);
 try{
  const {job,approval}=await store.newJob({userId:'harith',requestId:source+'-'+crypto.randomUUID(),
   action:sensitive?'laptop_sensitive':'laptop_command',type:'laptop_command',params:target==='factory'?{op,args,target}:{op,args},
   title:String(title||op).slice(0,120),approvalRequired:sensitive,summary:sensitive?String(summary||op):'',ttl:3600,now});
  const status=await store.deviceStatus(now);
  return {ok:true,jobId:job.jobId,approvalId:approval?.approvalId??null,online:status.online,lastSeen:status.lastSeen};
 }catch(e){return {ok:false,error:e instanceof ApiError?e.code:'LIVE_ERROR'};}
}
const LAPTOP_ERRORS={REJECTED:'صاحب البوت رفض الأمر',APPROVAL_EXPIRED:'انتهت مهلة الموافقة (ساعة)',OPERATION_DISABLED:'laptop_command مو مضاف لـ AQSA_DEVICE_OPS',
 ATTEMPTS_EXHAUSTED:'اللابتوب سحب الأمر وما بداه',UNCERTAIN_AFTER_LEASE:'اللابتوب ما رد خلال 15 دقيقة (ما معروف إذا تنفّذ)',
 OPERATION_NOT_INSTALLED:'برنامج اللابتوب قديم وما يعرف هذا الأمر (نصّب النسخة الجديدة)',INVALID_PARAMS:'اللابتوب رفض قيم الأمر'};
const laptopError=j=>j.result?.message||LAPTOP_ERRORS[j.result?.code]||LAPTOP_ERRORS[j.error]||j.result?.code||j.error||'فشل';
/** The bridge/site view of a laptop job: {pending} until it ends, then {ok,data} or {ok:false,error}. */
export async function laptopJobView(env,jobId){
 if(env.AQSA_LIVE_ENABLED!=='1'||!env.AQSA_LIVE_DB)return {ok:false,error:'LIVE_DISABLED'};
 const store=new D1Store(env.AQSA_LIVE_DB),now=Math.floor(Date.now()/1000);
 await store.expireApprovals(now);
 await store.sweepLeases(now);
 const j=await store.readJob(jobId);
 if(!j||j.type!=='laptop_command')return {ok:false,error:'NOT_FOUND'};
 if(!['completed','failed'].includes(j.state))return {ok:true,pending:true,state:j.state};
 if(j.state==='failed')return {ok:false,error:laptopError(j),code:j.result?.code||j.error||null};
 let data=j.result?.data??{};
 if(j.result?.blob){
  if(j.result.blob.name==='result.json'&&env.OFFICE_KV){
   // A long answer (big listing, factory report) travels as a file; the bridge gets it back as normal data.
   const t=await env.OFFICE_KV.get('lr:'+jobId);
   data=t?JSON.parse(t):{...data,blob_missing:true};
  }else if(env.OFFICE_KV){
   // A file (get, screenshot) comes back as b64 like the old queue did, so bridge.py and the site need no change.
   const buf=await env.OFFICE_KV.get('lr:'+jobId,{type:'arrayBuffer'});
   data=buf?{...data,b64:toB64(new Uint8Array(buf))}:{...data,blob_missing:true};
  }
 }
 return {ok:true,data};
}
/** Evidence memory: the canonical row of a factory job and its result data (a long result is kept as a file in KV). */
export async function factoryResultData(env,jobId){
 const j=await new D1Store(env.AQSA_LIVE_DB).readJob(jobId);
 if(!j)return null;
 let data=j.result?.data??null;
 if(j.result?.blob?.name==='result.json'){
  const t=env.OFFICE_KV?await env.OFFICE_KV.get('lr:'+jobId):null;
  try{data=t?JSON.parse(t):null;}catch{data=null;}
 }
 return {job:j,data};
}
function toB64(u8){
 let bin='';
 for(let i=0;i<u8.length;i+=0x8000)bin+=String.fromCharCode.apply(null,u8.subarray(i,i+0x8000));
 return btoa(bin);
}
/** ✅/❌ from the owner's Telegram on a sensitive laptop command. */
export async function decideLaptopApproval(env,approvalId,decision){
 if(env.AQSA_LIVE_ENABLED!=='1'||!env.AQSA_LIVE_DB)return {ok:false,error:'LIVE_DISABLED'};
 const store=new D1Store(env.AQSA_LIVE_DB),now=Math.floor(Date.now()/1000);
 try{
  await store.expireApprovals(now);
  const a=await store.readApproval(approvalId);
  if(!a)return {ok:false,error:'NOT_FOUND'};
  const j=await store.readJob(a.jobId);
  if(!j||j.type!=='laptop_command'||a.action!=='laptop_sensitive')return {ok:false,error:'NOT_A_LAPTOP_APPROVAL'};
  const ops=j.params?.target==='factory'?(laptopLiveError(env,'factory')?[]:['laptop_command']):deviceOps(env);
  const r=await store.decideApproval(approvalId,decision,'harith',now,ops);
  return {ok:true,state:r.job?.state??null,op:j.params?.op,target:j.params?.target??'office'};
 }catch(e){return {ok:false,error:e instanceof ApiError?e.code:'LIVE_ERROR'};}
}
/** The office files kept in KV (single value, or 16 MB parts with an m: record) as a stream for the laptop. */
async function officeBlob(kv,fileId,ctx){
 if(!kv||!/^f[a-z0-9]{8,24}$/.test(fileId))return null;
 const meta=await kv.get('m:'+fileId,{type:'json'});
 const headers={'content-type':'application/octet-stream','cache-control':'no-store'};
 if(!meta){
  const body=await kv.get(fileId,{type:'stream'});
  return body?new Response(body,{headers}):null;
 }
 const stream=typeof FixedLengthStream==='function'?new FixedLengthStream(meta.size):new TransformStream();
 const pump=(async()=>{
  const w=stream.writable.getWriter();
  try{
   for(let i=0;i<meta.parts;i++){
    const b=await kv.get(fileId+'.'+i,{type:'arrayBuffer'});
    if(!b)throw new Error('part '+i+' gone');
    await w.write(new Uint8Array(b));
   }
   await w.close();
  }catch(e){await w.abort(e);}
 })();
 if(ctx?.waitUntil)ctx.waitUntil(pump);
 return new Response(stream.readable,{headers});
}
/** Message text for a finished Telegram-started job, or null for any other job. */
export function telegramJobText(job){
 if(job?.type==='laptop_command'){
  // The laptop reports its own success messages; the server only speaks up when a button/site command failed.
  if(job.state!=='failed'||!/^(tg|site)-/.test(String(job.requestId||'')))return null;
  return '⚠️ اللابتوب ما نفّذ «'+job.title+'»: '+String(laptopError(job)).slice(0,500);
 }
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
 if(!text)return;
 // TG-0: same Telegram message as before, plus an in-app bell event (failures are owner-only: they can carry device details).
 await notifyCore(env,{kind:'laptop_result',audience:job.state==='failed'?'owner':'both',key:'job-'+(job.jobId||job.id||job.requestId)+'-'+job.state,
   title:job.state==='failed'?'اللابتوب ما نفّذ أمر':'اللابتوب خلّص أمر',body:text.slice(0,300),link:'#/'},
  {telegram:async()=>{
   if(!env.TG_TOKEN||!env.OWNER_ID)return;
   await fetch('https://api.telegram.org/bot'+env.TG_TOKEN+'/sendMessage',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({chat_id:env.OWNER_ID,text:text.slice(0,4000)})});
  }});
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
/** Card A: the bot owner's number counter (bridge.py number ...), reached with PC_KEY by worker.js only. Off unless AQSA_OUTGOING_COUNTER_ENABLED=1. */
export async function outgoingForOwner(env,body,who){
 if(env.AQSA_OUTGOING_COUNTER_ENABLED!=='1'||!env.AQSA_LIVE_DB||!env.AQSA_COMPANY_ID)return {status:503,body:{ok:false,error:'OUTGOING_COUNTER_DISABLED'}};
 try{
  const o=createOutgoing(env.AQSA_LIVE_DB),companyId=env.AQSA_COMPANY_ID;
  if(!body||typeof body!=='object')throw new ApiError('BAD_JSON',400);
  if(body.action==='next')return {status:200,body:{ok:true,...await o.next(companyId)}};
  if(body.action==='log')return {status:200,body:{ok:true,...await o.log(companyId,body.limit)}};
  if(body.action==='reserve')return {status:200,body:{ok:true,...await o.reserve({companyId,count:body.count,by:'owner:'+String(who||'pc'),meta:body})}};
  if(body.action==='seed')return {status:200,body:{ok:true,...await o.seed({companyId,nextNumber:body.next_number,skipped:body.skipped??[]})}};
  throw new ApiError('UNKNOWN_ACTION',400);
 }catch(e){
  const known=e instanceof ApiError;
  return {status:known?(e.status||400):500,body:{ok:false,error:known?e.code:'INTERNAL'}};
 }
}
// OBS wrapper: with SUHAIL_OBS_ENABLED!=='1' it returns the inner handler's result untouched.
export function liveWorkerFetch(request,env,assets,ctx=null,opts={}){
 return observe(()=>liveWorkerFetchInner(request,env,assets,ctx,opts),request,env,ctx,opts);
}
async function liveWorkerFetchInner(request,env,assets,ctx=null,opts={}){
 const path=new URL(request.url).pathname;
 if(env.AQSA_LIVE_ENABLED!=='1')return json({error:'LIVE_DISABLED'},503);
 // V3: التطبيق الجديد على /app/ (رابط تجربة) ورا AQSA_APP_V3_ENABLED؛ مطفي = 404 وماكو شي يتغير.
 if(path==='/app'||path.startsWith('/app/')){
  if(env.AQSA_APP_V3_ENABLED!=='1')return json({error:'NOT_FOUND'},404);
  if(path==='/app')return Response.redirect(new URL('/app/',request.url),302);
  const asset=assets[path];if(!asset||request.method!=='GET')return json({error:'NOT_FOUND'},404);
  return new Response(asset.encoding==='base64'?Uint8Array.from(atob(asset.body),c=>c.charCodeAt(0)):asset.body,{headers:{'content-type':asset.type,
   'cache-control':path.startsWith('/app/fonts/')?'public, max-age=31536000, immutable':'no-store','x-content-type-options':'nosniff','x-frame-options':'DENY',
   'referrer-policy':'no-referrer','permissions-policy':'camera=(), microphone=(), geolocation=()',
   'content-security-policy':"default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; img-src 'self' data:; manifest-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"}});
 }
 if(path==='/aqsa-live'||path==='/suhail-app')return Response.redirect(new URL(path+'/',request.url),302);
 if(path.startsWith('/aqsa-live/')||path.startsWith('/suhail-app/')){
  const asset=assets[path];if(!asset||request.method!=='GET')return json({error:'NOT_FOUND'},404);
  return new Response(asset.encoding==='base64'?Uint8Array.from(atob(asset.body),c=>c.charCodeAt(0)):asset.body,{headers:{'content-type':asset.type,'cache-control':'no-store','x-content-type-options':'nosniff','x-frame-options':'SAMEORIGIN','referrer-policy':'no-referrer','permissions-policy':'camera=(), microphone=(), geolocation=()','content-security-policy':path==='/suhail-app/finish.html'?
   "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' http://127.0.0.1:*; frame-src blob:; img-src 'self' data:; media-src 'self' blob:; base-uri 'none'; frame-ancestors 'self'; form-action 'self'":path==='/suhail-app/edit.html'||path==='/suhail-app/archive.html'?
   // the edit page shows the laptop's PDF preview in a blob: frame; nothing else is framed and it talks to this origin only
   "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-src blob:; img-src 'self' data:; manifest-src 'self'; base-uri 'none'; frame-ancestors 'self'; form-action 'self'":
   "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; media-src 'self' blob:; manifest-src 'self'; base-uri 'none'; frame-ancestors 'self'; form-action 'self'" }});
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
 // جدول الصلاحيات الموحّد (policy.mjs): نفس القيم لكل المصانع. العلمان مطفيان = السلوك القديم حرفياً.
 const policyEnv=Object.freeze({SUHAIL_RBAC_V2:env.SUHAIL_RBAC_V2,AQSA_STEP_UP_ENABLED:env.AQSA_STEP_UP_ENABLED,SUHAIL_DIRECTOR_FULL:env.SUHAIL_DIRECTOR_FULL});
 // Emergency suspension of package authorization during a management decision incident.
 const verify=ids=>env.AQSA_DECISIONS_FROZEN==='1'
  ?Promise.resolve({authorized:false,reason:'management_decisions_frozen',...ids})
  :verifyPackageAuthorization(db,kv,ids,now(),x=>readGateState(env.AQSA_DECISION_GATE,x));
 const reference=createReferencePorts(AQSA_REFERENCE);
 // AI stays off unless the owner explicitly enables it, sets a secret/model and
 // approves token prices. An absent monthly D1 budget still blocks all paid calls.
 // Budget reconciliation is OFF until SUHAIL_BUDGET_RECONCILE=1 (needs migration 009's reconciled_at column).
 const store=new D1Store(db,{reconcileBudget:env.SUHAIL_BUDGET_RECONCILE==='1'});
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
 const r19Factory=env.SUHAIL_R19_PILOT==='1'&&env.SUHAIL_R19_BUCKET?({auth})=>{
    const reviewId=env.SUHAIL_R19_REVIEW_DEVICE_ID,printerId=env.SUHAIL_R19_PRINTER_DEVICE_ID;
    const reviewSecret=env.SUHAIL_R19_REVIEW_SECRET,printerSecret=env.SUHAIL_R19_PRINTER_SECRET;
    if(!/^[A-Za-z0-9_-]{1,64}$/.test(reviewId||'')||!/^[A-Za-z0-9_-]{1,64}$/.test(printerId||'')||
       reviewId===printerId||reviewSecret===printerSecret||
       typeof reviewSecret!=='string'||reviewSecret.length<32||
       typeof printerSecret!=='string'||printerSecret.length<32||
       [reviewSecret,printerSecret].some(secret=>[env.OFFICE_PIN,env.MANAGER_PIN,env.AQSA_DEVICE_SECRET,env.AQSA_SESSION_SECRET].includes(secret)))
      return null; // Keep all existing AQSA LIVE routes available; R19 remains disabled.
    const devices={[reviewId]:{role:'review',secret:reviewSecret,companyId:env.AQSA_COMPANY_ID},[printerId]:{role:'printer',secret:printerSecret,companyId:env.AQSA_COMPANY_ID}};
    return createR19Routes({store:new R19D1Store(db),auth:auth.verify,bucket:env.SUHAIL_R19_BUCKET,devices,
      reviewWorkflow:env.SUHAIL_REMOTE_REVIEW_PILOT==='1'?new ReviewWorkflow({store:new ReviewStore(db),bucket:env.SUHAIL_R19_BUCKET,now,devices}):null,policyEnv,now});
   }:null;
 const service=createLiveService({r19Factory,r2CancelPilot:env.SUHAIL_R2_CANCEL_PILOT==='1',store,businessPorts:{...cachedTenderPorts(kv,reference),
   verifyPackageAuthorization:async x=>verify({tender_id:x.tender_id,company_id:x.company_id})},
  // «تذكر هذا الجهاز» and the v2 permission table are both OFF until the owner sets their flags (and migration 008 for devices).
  trustedDevices:trustedDeviceConfig(env),policyEnv,
  stepUp:env.AQSA_STEP_UP_ENABLED==='1',
  secret:env.AQSA_SESSION_SECRET,origin,resolvePin,currentFp,companies,deviceSecrets:allDevices(env),deviceRoles:deviceRoles(env),enabledOperations:deviceOps(env),onJobTransition,
  outgoing:env.AQSA_OUTGOING_COUNTER_ENABLED==='1'?createOutgoing(db):null,outgoingCompanyId:env.AQSA_COMPANY_ID,
  blobs:{read:fileId=>officeBlob(kv,fileId,ctx),saveResult:(jobId,bytes)=>kv.put('lr:'+jobId,bytes,{expirationTtl:LAPTOP_RESULT_TTL})},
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
  archiveFactory:env.SUHAIL_ARCHIVE_ENABLED==='1'?({auth})=>createArchiveApi({verifySession:auth.verify,drive:driveGate(env),
   queuePrint:({path,name})=>queueLaptopCommand(env,{op:'printpath',args:{path},source:'site',title:'طباعة: '+name}),
   readJob:job=>laptopJobView(env,job),policyEnv}):null,
  // Evidence memory (page-indexed facts, rules only, no AI): OFF unless SUHAIL_EVIDENCE_ENABLED=1; needs migration 011
  // (without it every route answers EVIDENCE_DISABLED, never a 500).
  evidenceFactory:env.SUHAIL_EVIDENCE_ENABLED==='1'?({auth})=>createEvidenceApi({verifySession:auth.verify,store:createD1EvidenceStore(db),
   policyEnv,readFactoryResult:jobId=>factoryResultData(env,jobId)}):null,
  // «مشروع مناقصة» المرحلة 1 (قراءة فقط): OFF unless SUHAIL_TENDER_WORKSPACE=1. ماكو هجرة؛ الجداول الناقصة تطلع disabled.
  workspaceFactory:env.SUHAIL_TENDER_WORKSPACE==='1'?({auth})=>createTenderWorkspaceApi({verifySession:auth.verify,db,kv,gate:env.AQSA_DECISION_GATE,policyEnv,
   flags:{SUHAIL_TENDER_WORKSPACE:env.SUHAIL_TENDER_WORKSPACE,TENDER_REGISTER_ENABLED:env.TENDER_REGISTER_ENABLED,SUHAIL_FILES_R2_ENABLED:env.SUHAIL_FILES_R2_ENABLED,
    hasFilesBucket:!!env.SUHAIL_FILES_BUCKET,SUHAIL_EVIDENCE_ENABLED:env.SUHAIL_EVIDENCE_ENABLED,SUHAIL_PRICE_ENGINE_ENABLED:env.SUHAIL_PRICE_ENGINE_ENABLED,
    SUHAIL_ARCHIVE_ENABLED:env.SUHAIL_ARCHIVE_ENABLED,SUHAIL_BATCH_ENABLED:env.SUHAIL_BATCH_ENABLED,AQSA_LIVE_ENABLED:env.AQSA_LIVE_ENABLED,
    AQSA_DECISIONS_FROZEN:env.AQSA_DECISIONS_FROZEN}}):null,
  // V3 app: manager decision with a normal director session. OFF unless AQSA_APP_V3_ENABLED=1 (and worker.js supplies the shared core).
  appV3Factory:env.AQSA_APP_V3_ENABLED==='1'&&opts?.appV3?({auth})=>createAppV3Api({verifySession:auth.verify,policyEnv,kv,...opts.appV3,
   // TG-3/TG-4: push tickle + laptop approvals (each behind its own flag; null = routes 404). Approvals use the SAME core as Telegram lvok:/lvno:.
   extra:createAppPushApi({verifySession:auth.verify,policyEnv,kv,env:{AQSA_APP_PUSH:env.AQSA_APP_PUSH,AQSA_APP_LAPTOP_APPROVALS:env.AQSA_APP_LAPTOP_APPROVALS,VAPID_PRIVATE_JWK:env.VAPID_PRIVATE_JWK},decideApproval:(id,d)=>decideLaptopApproval(env,id,d)})}):null,
  // V3-5b: GET /api/aqsa/v1/app/home (read only), OFF unless AQSA_APP_V3_ENABLED=1.
  homeFactory:env.AQSA_APP_V3_ENABLED==='1'?({auth})=>createAppHomeApi({verifySession:auth.verify,kv,db,policyEnv,
   printReady:env.AQSA_APP_NOTIFY==='1'&&opts?.appNotify?async who=>listPrintReady(env,{who,managerChat:await opts.appNotify.managerChat()}):null,
   flags:{AQSA_APP_V3_ENABLED:env.AQSA_APP_V3_ENABLED,ITP_RATING_ENABLED:env.ITP_RATING_ENABLED,ITP_RATING_COMPUTE:env.ITP_RATING_COMPUTE,TENDER_REGISTER_ENABLED:env.TENDER_REGISTER_ENABLED}}):null,
  // TG-1/TG-2: bell + «جاهز للطباعة». OFF unless AQSA_APP_NOTIFY=1 (and worker.js supplies the print core ports).
  appNotifyFactory:env.AQSA_APP_NOTIFY==='1'&&opts?.appNotify?({auth})=>{
   const bell=createAppNotifyApi({verifySession:auth.verify,kv});
   const print=createAppPrintApi({env,verifySession:auth.verify,policyEnv,sendPrint:opts.appNotify.sendPrint,managerChat:opts.appNotify.managerChat,tellOwner:opts.appNotify.tellOwner});
   return {async fetch(req){return (await bell.fetch(req))??(await print.fetch(req));}};
  }:null,
  pricingFactory:({auth,store})=>createPricingApi({db,enabled:env.SUHAIL_PRICE_ENGINE_ENABLED==='1',verifySession:auth.verify,policyEnv,
   searchPricesFactory:env.SUHAIL_PRICING_SOURCES_ENABLED==='1'?()=>createIraqiCatalogueSearch():null,
   webPriceFinder:env.SUHAIL_PRICING_SOURCES_ENABLED==='1'?createWebPriceFinder({apiKey:env.ANTHROPIC_API_KEY,store}):null}),
  addonFactory:({auth,store,businessPorts})=>{
   const paid=env.SUHAIL_BRAIN_V2_ENABLED==='1'?createApprovedSuhailAI({env,store}):{provider:null,reasoner:null};
   return createSuhailV2Routes({
   verifySession:auth.verify,store,businessPorts,policyEnv,
    healthProvider:()=>healthSnapshot({env,db,kv}),
    registerProvider:env.TENDER_REGISTER_ENABLED==='1'?createTenderRegister(db):null,
   enabledBrain:env.SUHAIL_BRAIN_V2_ENABLED==='1',provider:paid.provider,reasoner:paid.reasoner,
   wording:paid.wording,
   // Phase 2 document lane: OFF unless SUHAIL_DOCUMENT_LANE_ENABLED=1 plus its Secret and approved config.
   documentLane:env.SUHAIL_DOCUMENT_LANE_ENABLED==='1'?safeDocumentLane(env,store,aiResultCache(env)):null,
   resultCache:aiResultCache(env),
   batchQueue:batchQueueFor(env,{resultCache:aiResultCache(env)}),
   studyPersist:env.AQSA_APP_V3_ENABLED==='1'&&opts?.appV3?.jobs?makeStudyPersister({kv,jobs:opts.appV3.jobs,notifyManager:opts.appV3.notifyManager}):null,
   filesStore:filesR2Enabled(env)?createR2FilesStore({bucket:env.SUHAIL_FILES_BUCKET,db}):null,
   aiCapabilities:{available:paid.provider?.available??[],default:paid.provider?.name??null,compareEnabled:paid.provider?.compareEnabled===true},
   memoryStore:env.SUHAIL_MEMORY_V2_ENABLED==='1'?createMemoryStore(db):null,
   knowledgeStore:env.SUHAIL_KNOWLEDGE_V2_ENABLED==='1'?createCompanyKnowledge(db,{policyEnv}):null,
   procedureStore:env.SUHAIL_R20_PROCEDURES_PILOT==='1'?createApprovedProcedures(db,{policyEnv}):null,
   bridgeToExistingUi:env.SUHAIL_ASSISTANT_V2_BRIDGE_ENABLED==='1',
   enabledNotifications:env.SUHAIL_NOTIFICATIONS_V2_ENABLED==='1',
   notificationEngine
   // Apply optional D1 migrations in isolated staging before enabling.
   // No external Telegram/WebPush delivery is activated here.
   // Draft requests remain OFF in Brain until dispatch authorization is verified.
  });}});
 return service.fetch(request);
}
