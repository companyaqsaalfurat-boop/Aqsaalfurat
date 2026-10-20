import {createExecutor} from '../aqsa-executor/executor.mjs';
import {createRoutes} from '../aqsa-executor/routes.mjs';
import {runBusinessTool} from '../../aqsa-core/src/index.mjs';
import {createSessionAuth,json} from './session.mjs';
import {safeError} from '../aqsa-executor/validation.mjs';
export function createLiveService({store,businessPorts,secret,origin,resolvePin,secure=true,deviceSecrets={},development=false,now}){
 const auth=createSessionAuth({secret,origin,resolvePin,secure,...(now?{now}:{})});
 const enabledOperations=development?['mock_noop']:[];
 const executor=createExecutor({store,ports:{runBusinessTool,businessPorts},enabledOperations,...(now?{now}:{})});
 const routes=createRoutes({executor,store,verifyHumanRequest:auth.verify,deviceSecrets,enabledOperations,...(now?{now}:{})});
 return {executor,async fetch(req){
  try{
   const path=new URL(req.url).pathname;
   if(path==='/api/aqsa/v1/session/login'&&req.method==='POST')return await auth.login(req);
   if(path==='/api/aqsa/v1/session'&&req.method==='GET'){
    const who=await auth.verify(req);return json({csrf_token:who.csrfToken});
   }
   // Existing Telegram approvals remain canonical. No new browser approval authority.
   if(path.includes('/approvals/'))return json({error:'EXISTING_APPROVAL_CHANNEL_REQUIRED'},403);
   return await routes.fetch(req);
  }catch(e){const {code,status}=safeError(e);return json({error:code},status);}
 }};
}
