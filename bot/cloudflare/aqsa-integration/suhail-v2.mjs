/**
 * SUHAIL V2 isolated integration boundary (OFF by default).
 * Reuses canonical auth, D1-backed session/request store and real business ports.
 * No paid AI, draft side effect, notification fanout, or migration activation.
 */
import {createSuhailBrain} from '../suhail-brain/controller.mjs';
import {createToolRegistry} from '../suhail-brain/registry.mjs';
import {toAqsaLiveTurn} from '../suhail-brain/legacy-bridge.mjs';
import {createSuhailNotificationApi} from '../suhail-notifications/src/api.mjs';
import {ApiError,safeError} from '../aqsa-executor/validation.mjs';
import {runBusinessTool} from '../../aqsa-core/src/index.mjs';
import {createMemoryApi} from '../suhail-memory/api.mjs';
import {createKnowledgeApi} from '../suhail-memory/knowledge-api.mjs';
import {createR20Api} from '../suhail-r20/api.mjs';
import {DOCUMENT_LANE_LIMITS,recordRulesRun} from '../suhail-brain/document-lane.mjs';
import {canSession} from './policy.mjs';

const json=(obj,status=200)=>new Response(JSON.stringify(obj),{status,headers:{
 'content-type':'application/json; charset=utf-8','cache-control':'private, no-store',
 'x-content-type-options':'nosniff','referrer-policy':'no-referrer'
}});
export function createSuhailV2Routes({verifySession,store,businessPorts,
 enabledBrain=false,enabledNotifications=false,bridgeToExistingUi=false,notificationEngine=null,now,memoryStore=null,knowledgeStore=null,procedureStore=null,provider=null,reasoner=null,aiCapabilities=null,wording=null,documentLane=null,resultCache=null,healthProvider=null,registerProvider=null,filesStore=null,batchQueue=null,studyPersist=null,policyEnv={}}={}){
 if(typeof verifySession!=='function'||!store)throw new Error('CANONICAL_AUTH_AND_STORE_REQUIRED');
 const registry=enabledBrain?createToolRegistry({
  store,businessPorts,runBusinessTool,
  ...(knowledgeStore?{readCompanyKnowledge:({companyId,userId,role,query})=>knowledgeStore.search({companyId,userId,role,verified:true},query)}:{}),
  // Fail closed: sensitive package creation isn't enabled until dispatch-time gating
  // has been proven; no user or AI can force this.
  canRevalidateOnDispatch:false,policyEnv,
  ...(now?{now}:{})
 }):null;
 const brain=enabledBrain?createSuhailBrain({
    store,registry,provider,reasoner,...(now?{now}:{}),
    ...(memoryStore?{readMemoryPreference:identity=>memoryStore.getPreference(identity)}:{})
  }):null;
  const memoryApi=memoryStore?createMemoryApi({store:memoryStore,verifySession}):null;
 const knowledgeApi=knowledgeStore?createKnowledgeApi({knowledge:knowledgeStore,verifySession}):null;
 const procedureApi=procedureStore?createR20Api({procedures:procedureStore,verifySession,policyEnv}):null;
 const inbox=enabledNotifications&&notificationEngine?
  createSuhailNotificationApi({engine:notificationEngine,verifySession}):null;
 return {bridgeToExistingUi:enabledBrain&&bridgeToExistingUi,async fetch(request){
  const path=new URL(request.url).pathname;
  if(path==='/api/aqsa/v1/owner/health'){
   if(request.method!=='GET')return json({error:'METHOD_NOT_ALLOWED'},405);
   try{
    const who=await verifySession(request,{mutation:false});
    if(!canSession(who,'admin.health',policyEnv))return json({error:'NOT_AUTHORIZED'},403);
    return healthProvider?json(await healthProvider()):json({error:'HEALTH_UNAVAILABLE'},503);
   }catch{return json({error:'HEALTH_UNAVAILABLE'},503);}
  }
  // «ادرسها الليلة»: كله ورا SUHAIL_BATCH_ENABLED (batchQueue=null = المسار غير موجود). الجدول الناقص = BATCH_NOT_READY.
  if(batchQueue&&path==='/api/aqsa/v1/suhail/batch/queue'){
   const mutation=request.method==='POST';
   if(request.method!=='GET'&&!mutation)return json({error:'METHOD_NOT_ALLOWED'},405);
   try{
    const who=await verifySession(request,{mutation});
    if(!canSession(who,'op.tenders.batch',policyEnv)||!who.companyId)return json({error:'NOT_AUTHORIZED'},403);
    if(!mutation)return json({enabled:true,items:await batchQueue.status()});
    if(request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()!=='application/json')return json({error:'JSON_REQUIRED'},415);
    const raw=await request.text();
    if(raw.length>1024)return json({error:'PAYLOAD_TOO_LARGE'},413);
    let body;try{body=JSON.parse(raw);}catch{return json({error:'BAD_JSON'},400);}
    if(!body||Array.isArray(body)||typeof body!=='object'||typeof body.tender_id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(body.tender_id))
     return json({error:'INVALID_TENDER'},400);
    const tender=await businessPorts?.getTender?.(body.tender_id).catch(()=>null);
    if(!tender)return json({error:'TENDER_NOT_FOUND'},404);
    return json(await batchQueue.add({tender,userId:who.userId||who.role}));
   }catch(e){const {code,status}=safeError(e);return json({error:code},status);}
  }
  if(path==='/api/aqsa/v1/owner/tender-register'||path==='/api/aqsa/v1/owner/tender-register/outcome'||path==='/api/aqsa/v1/owner/tender-register/expiry'){
   if(!registerProvider)return json({error:'REGISTER_DISABLED'},503);
   const mutation=path!=='/api/aqsa/v1/owner/tender-register';
   if(request.method!==(mutation?'POST':'GET'))return json({error:'METHOD_NOT_ALLOWED'},405);
   try{
    const who=await verifySession(request,{mutation});
    if(!canSession(who,'op.register',policyEnv)||!who.companyId)return json({error:'NOT_AUTHORIZED'},403);
    if(!mutation)return json(await registerProvider.summary(who.companyId));
    if(request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()!=='application/json')
     return json({error:'JSON_REQUIRED'},415);
    const raw=await request.text();
    if(raw.length>4096)return json({error:'PAYLOAD_TOO_LARGE'},413);
    let payload;try{payload=JSON.parse(raw);}catch{return json({error:'BAD_JSON'},400);}
    if(!payload||Array.isArray(payload)||typeof payload!=='object')return json({error:'BAD_PAYLOAD'},400);
    const result=path.endsWith('/outcome')
      ?await registerProvider.outcome(who.companyId,payload,who.userId||'owner')
      :await registerProvider.expiry(who.companyId,payload);
    return json(result);
   }catch(e){
    const allowed=['INVALID_TENDER_OUTCOME','INVALID_EXPIRY','LOSS_WINNER_DETAILS_REQUIRED','TENDER_NOT_FOUND'];
    if(allowed.includes(e?.message))return json({error:e.message},e.message==='TENDER_NOT_FOUND'?404:422);
    const {code,status}=safeError(e);return json({error:code},status);
   }
  }
  if(path==='/api/aqsa/v1/suhail/ai/providers'){
   if(request.method!=='GET')return json({error:'METHOD_NOT_ALLOWED'},405);
   try{
    const who=await verifySession(request,{mutation:false});
    if(!['owner','director'].includes(who?.role))return json({error:'FORBIDDEN'},403);
    const list=Array.isArray(aiCapabilities?.available)?aiCapabilities.available:[];
    return json({enabled:enabledBrain&&list.length>0,available:list,
     default:aiCapabilities?.default??null,
     compare_enabled:canSession(who,'admin.ai.compare',policyEnv)&&aiCapabilities?.compareEnabled===true,
     wording_enabled:enabledBrain&&wording?.enabled===true,
     wording_available:wording?.available??[],wording_default:wording?.name??null,
     note:'Model choice only controls approved paid read-only interpretation. Deterministic tasks use no model.'});
   }catch(e){const {code,status}=safeError(e);return json({error:code},status);}
  }
  if(path==='/api/aqsa/v1/suhail/wording/suggest'){
   if(request.method!=='POST')return json({error:'METHOD_NOT_ALLOWED'},405);
   try{
    const who=await verifySession(request,{mutation:true});
    if(!['owner','director'].includes(who?.role))throw new ApiError('FORBIDDEN',403);
    if(!enabledBrain||!wording?.enabled)throw new ApiError('WORDING_NOT_CONFIGURED',503);
    if(request.headers.get('content-type')?.split(';')[0]?.trim()!=='application/json')throw new ApiError('JSON_REQUIRED',415);
    const raw=await request.text();if(new TextEncoder().encode(raw).length>8192)throw new ApiError('PAYLOAD_TOO_LARGE',413);
    let body;try{body=JSON.parse(raw);}catch{throw new ApiError('BAD_JSON',400);}
    if(!body||Array.isArray(body)||Object.keys(body).some(k=>!['request_id','text','consent','purpose','provider'].includes(k))||
     typeof body.request_id!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(body.request_id)||
     body.consent!=='I_APPROVE_PAID_AI_REQUEST'||body.purpose!=='wording_only'||typeof body.text!=='string'||body.text.trim().length<20||body.text.length>1800)
      throw new ApiError('AI_CONSENT_OR_TEXT_REQUIRED',422);
    let lane;try{lane=wording.select(body.provider);}catch{throw new ApiError('AI_PROVIDER_NOT_APPROVED',403);}
    const suggestion=await lane.suggest({text:body.text,requestId:'word-'+who.userId+'-'+body.request_id,userId:who.userId});
    return json({suggestion,provider:lane.name,requires_human_approval:true,warning:'VERIFY_FACTS_AND_LEGAL_MEANING'});
   }catch(e){const {code,status}=safeError(e);return json({error:code},status);}
  }
  if(path==='/api/aqsa/v1/suhail/ai/tender-costs'){
   if(request.method!=='GET')return json({error:'METHOD_NOT_ALLOWED'},405);
   try{
    const who=await verifySession(request,{mutation:false});
    if(!canSession(who,'admin.ai.budget',policyEnv))return json({error:'OWNER_ONLY'},403);
    if(typeof store.tenderCostReport!=='function')return json({error:'COST_LEDGER_UNAVAILABLE'},503);
    const seconds=typeof now==='function'?now():Math.floor(Date.now()/1000);
    const month=new URL(request.url).searchParams.get('month')??new Date(seconds*1000).toISOString().slice(0,7);
    if(!/^20[2-9][0-9]-(0[1-9]|1[0-2])$/.test(month))throw new ApiError('INVALID_MONTH',400);
    return json(await store.tenderCostReport(month));
   }catch(e){const {code,status}=safeError(e);return json({error:code},status);}
  }
  if(path==='/api/aqsa/v1/suhail/documents/rules-note'){
   // The laptop's rules-only study cost nothing; log it so the entity average is honest.
   if(request.method!=='POST')return json({error:'METHOD_NOT_ALLOWED'},405);
   try{
    const who=await verifySession(request,{mutation:true});
    if(!canSession(who,'op.tenders.study',policyEnv))throw new ApiError('OWNER_ONLY',403);
    if(request.headers.get('content-type')?.split(';')[0]?.trim()!=='application/json')throw new ApiError('JSON_REQUIRED',415);
    const raw=await request.text();if(raw.length>2048)throw new ApiError('PAYLOAD_TOO_LARGE',413);
    let b;try{b=JSON.parse(raw);}catch{throw new ApiError('BAD_JSON',400);}
    if(!b||Array.isArray(b)||Object.keys(b).some(k=>!['request_id','tender_id','recipe_id','entity'].includes(k)))
     throw new ApiError('INVALID_SCHEMA',400);
    const ok=await recordRulesRun(store,{requestId:'rules-'+String(b.request_id),tenderId:b.tender_id,recipeId:b.recipe_id??null,
     entity:b.entity??null,...(typeof now==='function'?{now}:{})});
    if(!ok)throw new ApiError('COST_LEDGER_UNAVAILABLE',503);
    return json({recorded:true});
   }catch(e){const {code,status}=safeError(e);return json({error:code},status);}
  }
  if(path==='/api/aqsa/v1/suhail/documents/study'){
   if(request.method!=='POST')return json({error:'METHOD_NOT_ALLOWED'},405);
   try{
    const who=await verifySession(request,{mutation:true});
    if(!canSession(who,'op.tenders.study',policyEnv))throw new ApiError('OWNER_ONLY',403);
    if(!documentLane?.enabled)throw new ApiError('SUHAIL_DOCUMENT_LANE_DISABLED',503);
    if(request.headers.get('content-type')?.split(';')[0]?.trim()!=='application/json')throw new ApiError('JSON_REQUIRED',415);
    const max=Math.ceil(DOCUMENT_LANE_LIMITS.maxPdfBytes*4/3)+8192;
    const declared=Number(request.headers.get('content-length')??0);
    if(declared>max)throw new ApiError('PAYLOAD_TOO_LARGE',413);
    const raw=await request.text();if(raw.length>max)throw new ApiError('PAYLOAD_TOO_LARGE',413);
    let b;try{b=JSON.parse(raw);}catch{throw new ApiError('BAD_JSON',400);}
    // STORE-R2: file_id (a committed R2 upload) is accepted only when the files store is enabled.
    const allowed=['request_id','tender_id','name','task','pdf_base64','recipe','missing_fields','base_study','entity','consent','condensed','first_page_text','dry_run',...(filesStore?['file_id']:[])];
    if(!b||Array.isArray(b)||Object.keys(b).some(k=>!allowed.includes(k)))throw new ApiError('INVALID_SCHEMA',400);
    if(b.dry_run!==undefined&&typeof b.dry_run!=='boolean')throw new ApiError('INVALID_SCHEMA',400);
    const dryRun=b.dry_run===true; // estimate only: spends nothing, so it needs no paid-call consent
    if(!dryRun&&b.consent!=='I_APPROVE_PAID_AI_REQUEST')throw new ApiError('AI_CONSENT_REQUIRED',422);
    let pdf,pdfBase64=null;
    if(b.file_id!==undefined){
     if(b.pdf_base64!==undefined)throw new ApiError('INVALID_SCHEMA',400);
     if(typeof b.file_id!=='string'||!/^f[a-z0-9]{8,24}$/.test(b.file_id))throw new ApiError('INVALID_FILE_ID',400);
     // Bounded read + SHA-256 check against the pointer; another company's file reads as not found.
     try{pdf=(await filesStore.readVerified(b.file_id,{maxBytes:DOCUMENT_LANE_LIMITS.maxPdfBytes,companyId:who.companyId})).bytes;}
     catch(e){if(e instanceof ApiError)throw e;throw new ApiError(e?.code&&/^[A-Z_]+$/.test(e.code)?e.code:'FILE_READ_FAILED',e?.status||500);}
    }else{
     if(typeof b.pdf_base64!=='string'||!/^[A-Za-z0-9+/]+={0,2}$/.test(b.pdf_base64))throw new ApiError('INVALID_PDF',400);
     const bin=atob(b.pdf_base64);pdf=new Uint8Array(bin.length);
     for(let i=0;i<bin.length;i++)pdf[i]=bin.charCodeAt(i);
     pdfBase64=b.pdf_base64;
    }
    // companyId scopes the exact-result cache (never shared across companies); pdfBase64 avoids re-encoding 20 MB.
    const result=await documentLane.run({requestId:'doc-'+String(b.request_id),tenderId:b.tender_id,task:b.task,pdf,
     name:b.name,recipe:b.recipe??null,entity:b.entity??null,missingFields:b.missing_fields??[],baseStudy:b.base_study??null,condensed:b.condensed??null,firstPageText:b.first_page_text??null,
     companyId:who.companyId,pdfBase64,dryRun});
    // Never an authorisation: the study only goes to the manager, whose «ندخل» is a separate, bound decision.
    // V3-7c (only when AQSA_APP_V3_ENABLED supplies studyPersist): a real, paid new_study is saved where the manager's app reads it.
    // A save failure never loses the study for the caller: it is returned with persisted:false.
    let persisted;
    if(studyPersist&&!dryRun&&result?.ok&&result.study&&typeof result.study==='object'&&typeof b.tender_id==='string'&&/^[\w-]{1,64}$/.test(b.tender_id)){
     try{persisted=await studyPersist({requestId:'doc-'+String(b.request_id),tenderId:b.tender_id,companyId:who.companyId,study:result.study});}
     catch(e){console.warn('STUDY_PERSIST_FAILED',e?.message);persisted={persisted:false};}
    }
    return json({...result,requires_human_approval:true,...(persisted?{persisted:persisted.persisted===true,...(persisted.job_id?{job_id:persisted.job_id}:{})}:{})});
   }catch(e){const {code,status}=safeError(e);return json({error:code},status);}
  }
  if(path==='/api/aqsa/v1/suhail/drive/config'){
   // طريق Drive الوحيد صار /api/aqsa/v1/archive/drive-*؛ ماكو OAuth ولا client id.
   if(request.method!=='GET')return json({error:'METHOD_NOT_ALLOWED'},405);
   return json({enabled:false,reason:'USE_ARCHIVE_DRIVE'},200);
  }
  // الصوت انلغى كامل (حارث 2026-11-12): أي نسخة قديمة بالمتصفح تاخذ جواب واضح بدل خطأ غامض.
  if(path.startsWith('/api/aqsa/v1/suhail/voice/'))return json({error:'VOICE_REMOVED'},410);
  if(path.startsWith('/api/aqsa/v1/suhail/memory/')){
   if(!memoryApi)return json({error:'SUHAIL_MEMORY_NOT_ENABLED'},503);
   return await memoryApi.fetch(request)??json({error:'NOT_FOUND'},404);
  }
  if(path==='/api/aqsa/v1/suhail/knowledge'||path.startsWith('/api/aqsa/v1/suhail/knowledge/')){
   if(!knowledgeApi)return json({error:'SUHAIL_KNOWLEDGE_NOT_ENABLED'},503);
   return await knowledgeApi.fetch(request)??json({error:'NOT_FOUND'},404);
  }
  if(path==='/api/aqsa/v1/r20/procedures'||path.startsWith('/api/aqsa/v1/r20/procedures/')){
   if(!procedureApi)return json({error:'SUHAIL_R20_DISABLED'},503);
   return await procedureApi.fetch(request)??json({error:'NOT_FOUND'},404);
  }
  if(path==='/api/aqsa/v1/suhail/ai/budget'){
   if(request.method!=='GET')return json({error:'METHOD_NOT_ALLOWED'},405);
   try{
    const who=await verifySession(request,{mutation:false});
    if(!canSession(who,'admin.ai.budget',policyEnv))return json({error:'OWNER_ONLY'},403);
    if(typeof store.monthTotal!=='function')return json({error:'BUDGET_STORE_UNAVAILABLE'},503);
    const seconds=typeof now==='function'?now():Math.floor(Date.now()/1000);
    if(!Number.isFinite(seconds))return json({error:'CLOCK_UNAVAILABLE'},503);
    const month=new Date(seconds*1000).toISOString().slice(0,7);
    const usage=await store.monthTotal(month);
    // Saving from exact-result reuse (estimated from the original calls' charged cost); absent when the cache is off.
    let cache=null;
    if(typeof resultCache?.stats==='function'){try{cache=await resultCache.stats(who.companyId);}catch{cache=null;}}
    // Values are integer micro-USD; no personal prompts, API credentials or raw company data.
    return json({month,limit_micros:usage.limitMicros,
     reserved_micros:usage.reservedMicros,estimated_actual_micros:usage.estimatedActualMicros,
     api_calls:usage.apiCalls,provider_errors:usage.providerErrors,
     near_limit:usage.warning===true,
     ...(cache?{result_cache:{entries:cache.entries,hits:cache.hits,saved_micros:cache.savedMicros}}:{}),
     note:'Estimated provider usage; verify against provider invoice. Missing budget blocks paid calls.'});
   }catch(e){const {code,status}=safeError(e);return json({error:code},status);}
  }
  if(path==='/api/aqsa/v1/suhail/turn'){
   if(!brain)return json({error:'SUHAIL_BRAIN_DISABLED'},503);
   if(request.method!=='POST')return json({error:'METHOD_NOT_ALLOWED'},405);
   try{
    const identity=await verifySession(request,{mutation:true});
    if(request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()!=='application/json')
     throw new ApiError('JSON_REQUIRED',415);
    const raw=await request.text();
    if(new TextEncoder().encode(raw).byteLength>4096)throw new ApiError('PAYLOAD_TOO_LARGE',413);
    let payload;try{payload=JSON.parse(raw);}catch{throw new ApiError('BAD_JSON',400);}
    const format=new URL(request.url).searchParams.get('format');
    if(format!==null&&format!=='live')throw new ApiError('INVALID_FORMAT',400);
    const result=await brain.turn(payload,identity);
    return json(format==='live'?
     toAqsaLiveTurn(result,{request_id:payload.request_id,conversation_id:payload.conversation_id}):result);
   }catch(e){const {code,status}=safeError(e);return json({error:code},status);}
  }
  if(path==='/api/aqsa/v1/suhail/notifications'||
     path.startsWith('/api/aqsa/v1/suhail/notifications/')){
   // No trusted source/recipient resolver or applied D1 schema => no imaginary feed.
   if(!inbox)return json({error:'SUHAIL_NOTIFICATIONS_NOT_CONFIGURED'},503);
   return inbox.fetch(request);
  }
  return null;
 }};
}
