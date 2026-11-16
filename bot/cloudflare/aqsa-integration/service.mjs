import {createExecutor} from '../aqsa-executor/executor.mjs';
import {createRoutes} from '../aqsa-executor/routes.mjs';
import {runBusinessTool} from '../../aqsa-core/src/index.mjs';
import {createSessionAuth,json} from './session.mjs';
import {createDevicesApi} from './devices-api.mjs';
import {safeError,ApiError} from '../aqsa-executor/validation.mjs';
import {interpretDeterministic} from '../suhail-brain/interpret.mjs';
// Existing operations retain their canonical authorization and result contracts.
// Only the deterministic parser can select this path; model output cannot do so.
const CANONICAL_TURNS=new Set(['prepare_tender_package','search_suppliers','search_documents',
 'create_authorization_letter_draft','create_extension_request_draft','voice_approval',
 'enter_tender','request_print','get_laptop_status','check_laptop_connection','device_report']);
export function createLiveService({store,businessPorts,secret,origin,resolvePin,currentFp,companies,secure=true,deviceSecrets={},deviceRoles={},enabledOperations=null,development=false,executorPorts={},now,addonFactory=null,archiveFactory=null,homeFactory=null,appNotifyFactory=null,onJobTransition=null,verifyDraftStart=null,blobs=null,r19Factory=null,outgoing=null,outgoingCompanyId=null,r2CancelPilot=false,pricingFactory=null,evidenceFactory=null,workspaceFactory=null,appV3Factory=null,trustedDevices=null,policyEnv={},stepUp=false}){
 const auth=createSessionAuth({secret,origin,resolvePin,currentFp,companies,store,secure,trustedDevices,policyEnv,stepUp,...(now?{now}:{})});
 const devicesApi=createDevicesApi({verifySession:auth.verify,store,policyEnv,enabled:auth.trustedDevicesEnabled,...(now?{now}:{})});
 const ops=enabledOperations??(development?['mock_noop']:[]);
 const executor=createExecutor({store,ports:{runBusinessTool,businessPorts,...executorPorts},enabledOperations:ops,deviceRoles,policyEnv,...(now?{now}:{})});
 const routes=createRoutes({executor,store,verifyHumanRequest:auth.verify,deviceSecrets,enabledOperations:ops,verifyDraftStart,blobs,outgoing,outgoingCompanyId,factoryDeviceIds:Object.keys(deviceRoles).filter(k=>deviceRoles[k]==='factory'),allowCancellation:r2CancelPilot===true,policyEnv,...(now?{now}:{})});
 const addons=typeof addonFactory==='function'?addonFactory({auth,store,businessPorts,executor}):null;
 const r19=typeof r19Factory==='function'?r19Factory({auth,store}):null;
 const archive=typeof archiveFactory==='function'?archiveFactory({auth}):null;
 const pricing=typeof pricingFactory==='function'?pricingFactory({auth,store}):null;
 const evidence=typeof evidenceFactory==='function'?evidenceFactory({auth}):null;
 const workspace=typeof workspaceFactory==='function'?workspaceFactory({auth}):null;
 const appV3=typeof appV3Factory==='function'?appV3Factory({auth}):null;
 const home=typeof homeFactory==='function'?homeFactory({auth}):null;
 const appNotify=typeof appNotifyFactory==='function'?appNotifyFactory({auth}):null;
 return {executor,auth,async fetch(req){
  try{
   const path=new URL(req.url).pathname;
   if(path.startsWith('/api/aqsa/v1/archive/'))return archive?await archive.fetch(req):json({error:'ARCHIVE_DISABLED'},503);
   if(path.startsWith('/api/aqsa/v1/pricing/'))return pricing?await pricing.fetch(req):json({error:'PRICING_DISABLED'},503);
   // Evidence memory: OFF (404, like any unknown route) unless SUHAIL_EVIDENCE_ENABLED=1.
   if(path.startsWith('/api/aqsa/v1/evidence/'))return evidence?(await evidence.fetch(req)??json({error:'NOT_FOUND'},404)):json({error:'EVIDENCE_DISABLED'},404);
   // «مشروع مناقصة» (قراءة فقط): OFF (404) unless SUHAIL_TENDER_WORKSPACE=1.
   if(path.startsWith('/api/aqsa/v1/tenders/')&&path.endsWith('/workspace'))return workspace?(await workspace.fetch(req)??json({error:'NOT_FOUND'},404)):json({error:'NOT_FOUND'},404);
   // V3-5b: home screen feed (read only). OFF (404) unless AQSA_APP_V3_ENABLED=1.
   if(path==='/api/aqsa/v1/app/home')return home?(await home.fetch(req)??json({error:'NOT_FOUND'},404)):json({error:'NOT_FOUND'},404);
   // TG-1/TG-2: bell + print-ready. Falls through to the other app routes (and their 404) when AQSA_APP_NOTIFY is off.
   if(appNotify&&(path.startsWith('/api/aqsa/v1/app/notifications')||path.startsWith('/api/aqsa/v1/app/print-ready'))){
    const r=await appNotify.fetch(req);if(r)return r;
   }
   // V3 app routes (manager decision): OFF (404 like any unknown route) unless AQSA_APP_V3_ENABLED=1.
   if(path.startsWith('/api/aqsa/v1/app/'))return appV3?(await appV3.fetch(req)??json({error:'NOT_FOUND'},404)):json({error:'NOT_FOUND'},404);
   if(path.startsWith('/api/aqsa/v1/r19/'))return r19?await r19.fetch(req):json({error:'R19_PILOT_DISABLED'},503);
   if(path==='/api/aqsa/v1/session/login'&&req.method==='POST')return await auth.login(req);
   if(path==='/api/aqsa/v1/session'&&req.method==='GET'){
    // The login page uses trusted_devices to show «تذكّر هذا الجهاز» only when the feature is really on.
    try{return await auth.refresh(req);}
    catch(e){if(e?.code==='UNAUTHENTICATED')return json({error:'UNAUTHENTICATED',trusted_devices:auth.trustedDevicesEnabled===true},401);throw e;}
   }
   if(path==='/api/aqsa/v1/session/logout'&&req.method==='POST')return await auth.logout(req);
   if(path==='/api/aqsa/v1/session/company'&&req.method==='POST')return await auth.switchCompany(req);
   if(path==='/api/aqsa/v1/session/resume'&&req.method==='POST')return await auth.resume(req);
   if(path==='/api/aqsa/v1/session/step-up'&&req.method==='POST')return await auth.stepUp(req);
   if(path.startsWith('/api/aqsa/v1/session/devices')||path==='/api/aqsa/v1/admin/audit'){
    return await devicesApi.fetch(req)??json({error:'NOT_FOUND'},404);
   }
   // Optional compatibility bridge is OFF unless explicitly enabled and audited.
   // Existing action requests continue through the canonical validated executor.
   if(path==='/api/aqsa/v1/assistant/turn'&&req.method==='POST'&&addons?.bridgeToExistingUi){
    let submitted;try{submitted=await req.clone().json();}catch{submitted=null;}
    const plan=typeof submitted?.text==='string'?interpretDeterministic(submitted.text):null;
    const canonical=plan?.length===1&&CANONICAL_TURNS.has(plan[0].intent);
    if(canonical&&(Object.hasOwn(submitted,'ai_provider')||Object.hasOwn(submitted,'ai_mode'))){
     if((submitted.ai_provider!==undefined&&!['claude','openai','gemini'].includes(submitted.ai_provider))||
       (submitted.ai_mode!==undefined&&submitted.ai_mode!=='single'))throw new ApiError('INVALID_BRAIN_INPUT',400);
     const clean={...submitted};delete clean.ai_provider;delete clean.ai_mode;
     const headers=new Headers(req.headers);headers.delete('content-length');
     req=new Request(req,{headers,body:JSON.stringify(clean)});
    }
    if(submitted&&typeof submitted==='object'&&!Object.hasOwn(submitted,'action')&&!canonical){
     const target=new URL(req.url);target.pathname='/api/aqsa/v1/suhail/turn';
     target.search='?format=live';
     return await addons.fetch(new Request(target,req));
    }
   }
   // Additive, opt-in endpoints. Disabled by default; never replace canonical authorization.
   if(path.startsWith('/api/aqsa/v1/suhail/')||path==='/api/aqsa/v1/owner/health'||path.startsWith('/api/aqsa/v1/owner/tender-register')){
    if(!addons)return json({error:'SUHAIL_V2_NOT_ENABLED'},503);
    const response=await addons.fetch(req);
    if(response)return response;
    return json({error:'NOT_FOUND'},404);
   }
   // Existing approvals stay canonical (Telegram for laptop commands, /office/decide for tender entry). No browser approvals.
   if(path.includes('/approvals/'))return json({error:'EXISTING_APPROVAL_CHANNEL_REQUIRED'},403);
   const result=await routes.fetch(req);
   // Best-effort after canonical D1 write. A failed feed hook cannot turn a
   // successful device receipt into a failed business operation.
   if(onJobTransition&&result.ok){
    try{
     let jobId=null;
     if(path==='/api/aqsa/v1/agent/result'||path==='/api/aqsa/v1/assistant/turn'){
      const response=await result.clone().json();
      jobId=response?.job_id??response?.job?.job_id??null;
     }
     if(jobId&&typeof store.readJob==='function'){
      const canonical=await store.readJob(jobId);
      if(canonical)await onJobTransition(canonical);
     }
    }catch(e){console.warn('SUHAIL_NOTIFICATION_PENDING_RECONCILIATION',e?.code||'FAILED');}
   }
   return result;
  }catch(e){const {code,status}=safeError(e);return json({error:code},status);}
 }};
}
