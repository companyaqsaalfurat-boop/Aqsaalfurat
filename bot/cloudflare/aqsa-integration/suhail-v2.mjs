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

const json=(obj,status=200)=>new Response(JSON.stringify(obj),{status,headers:{
 'content-type':'application/json; charset=utf-8','cache-control':'private, no-store',
 'x-content-type-options':'nosniff','referrer-policy':'no-referrer'
}});
export function createSuhailV2Routes({verifySession,store,businessPorts,
 enabledBrain=false,enabledNotifications=false,bridgeToExistingUi=false,notificationEngine=null,now,memoryStore=null,knowledgeStore=null,procedureStore=null,provider=null,reasoner=null,voiceApi=null,driveClientId=null,aiCapabilities=null,wording=null}={}){
 if(typeof verifySession!=='function'||!store)throw new Error('CANONICAL_AUTH_AND_STORE_REQUIRED');
 const registry=enabledBrain?createToolRegistry({
  store,businessPorts,runBusinessTool,
  ...(knowledgeStore?{readCompanyKnowledge:({companyId,userId,role,query})=>knowledgeStore.search({companyId,userId,role,verified:true},query)}:{}),
  // Fail closed: sensitive package creation isn't enabled until dispatch-time gating
  // has been proven; no user or AI can force this.
  canRevalidateOnDispatch:false,
  ...(now?{now}:{})
 }):null;
 const brain=enabledBrain?createSuhailBrain({
    store,registry,provider,reasoner,...(now?{now}:{}),
    ...(memoryStore?{readMemoryPreference:identity=>memoryStore.getPreference(identity)}:{})
  }):null;
  const memoryApi=memoryStore?createMemoryApi({store:memoryStore,verifySession}):null;
 const knowledgeApi=knowledgeStore?createKnowledgeApi({knowledge:knowledgeStore,verifySession}):null;
 const procedureApi=procedureStore?createR20Api({procedures:procedureStore,verifySession}):null;
 const inbox=enabledNotifications&&notificationEngine?
  createSuhailNotificationApi({engine:notificationEngine,verifySession}):null;
 return {bridgeToExistingUi:enabledBrain&&bridgeToExistingUi,async fetch(request){
  const path=new URL(request.url).pathname;
  if(path==='/api/aqsa/v1/suhail/ai/providers'){
   if(request.method!=='GET')return json({error:'METHOD_NOT_ALLOWED'},405);
   try{
    const who=await verifySession(request,{mutation:false});
    if(!['owner','director'].includes(who?.role))return json({error:'FORBIDDEN'},403);
    const list=Array.isArray(aiCapabilities?.available)?aiCapabilities.available:[];
    return json({enabled:enabledBrain&&list.length>0,available:list,
     default:aiCapabilities?.default??null,
     compare_enabled:who.role==='owner'&&aiCapabilities?.compareEnabled===true,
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
  if(path==='/api/aqsa/v1/suhail/drive/config'){
   if(request.method!=='GET')return json({error:'METHOD_NOT_ALLOWED'},405);
   try{
    const identity=await verifySession(request,{mutation:false});
    if(!['owner','director'].includes(identity?.role))return json({error:'FORBIDDEN'},403);
    // OAuth client IDs are public, unlike Google client secrets or user access tokens.
    // No Google credentials or documents are stored in the Worker.
    const id=typeof driveClientId==='string'?driveClientId.trim():'';
    if(!/^\d{5,30}-[a-z0-9-]{8,100}\.apps\.googleusercontent\.com$/.test(id))
     return json({enabled:false,reason:'GOOGLE_DRIVE_NOT_CONFIGURED'},200);
    return json({enabled:true,client_id:id,scope:'https://www.googleapis.com/auth/drive.readonly'});
   }catch(e){const {code,status}=safeError(e);return json({error:code},status);}
  }
  if(path.startsWith('/api/aqsa/v1/suhail/voice/')){
   if(!voiceApi)return json({error:'SUHAIL_VOICE_NOT_CONFIGURED'},503);
   return await voiceApi.fetch(request)??json({error:'NOT_FOUND'},404);
  }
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
    if(who?.role!=='owner')return json({error:'OWNER_ONLY'},403);
    if(typeof store.monthTotal!=='function')return json({error:'BUDGET_STORE_UNAVAILABLE'},503);
    const seconds=typeof now==='function'?now():Math.floor(Date.now()/1000);
    if(!Number.isFinite(seconds))return json({error:'CLOCK_UNAVAILABLE'},503);
    const month=new Date(seconds*1000).toISOString().slice(0,7);
    const usage=await store.monthTotal(month);
    // Values are integer micro-USD; no personal prompts, API credentials or raw company data.
    return json({month,limit_micros:usage.limitMicros,
     reserved_micros:usage.reservedMicros,estimated_actual_micros:usage.estimatedActualMicros,
     api_calls:usage.apiCalls,provider_errors:usage.providerErrors,
     near_limit:usage.warning===true,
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
