import {createExecutor} from '../aqsa-executor/executor.mjs';
import {createRoutes} from '../aqsa-executor/routes.mjs';
import {runBusinessTool} from '../../aqsa-core/src/index.mjs';
import {createSessionAuth,json} from './session.mjs';
import {safeError} from '../aqsa-executor/validation.mjs';
import {briefingFetch} from './briefing.mjs';
export function createLiveService({store,businessPorts,secret,origin,resolvePin,currentFp,companies,secure=true,deviceSecrets={},enabledOperations=null,development=false,executorPorts={},now,telegramConfigured=false}){
 const auth=createSessionAuth({secret,origin,resolvePin,currentFp,companies,store,secure,...(now?{now}:{})});
 const ops=enabledOperations??(development?['mock_noop']:[]);
 const executor=createExecutor({store,ports:{runBusinessTool,businessPorts,...executorPorts},enabledOperations:ops,...(now?{now}:{})});
 const routes=createRoutes({executor,store,verifyHumanRequest:auth.verify,deviceSecrets,enabledOperations:ops,...(now?{now}:{})});
 return {executor,auth,async fetch(req){
  try{
   const path=new URL(req.url).pathname;
   if(path==='/api/aqsa/v1/briefing')return await briefingFetch(req,{auth,store,businessPorts,telegramConfigured,...(now?{now:()=>now()*1000}:{})});
   if(path==='/api/aqsa/v1/session/login'&&req.method==='POST')return await auth.login(req);
   if(path==='/api/aqsa/v1/session'&&req.method==='GET')return await auth.refresh(req);
   if(path==='/api/aqsa/v1/session/logout'&&req.method==='POST')return await auth.logout(req);
   if(path==='/api/aqsa/v1/session/company'&&req.method==='POST')return await auth.switchCompany(req);
   // Existing approvals stay canonical (Telegram for laptop commands, /office/decide for tender entry). No browser approvals.
   if(path.includes('/approvals/'))return json({error:'EXISTING_APPROVAL_CHANNEL_REQUIRED'},403);
   return await routes.fetch(req);
  }catch(e){const {code,status}=safeError(e);return json({error:code},status);}
 }};
}
