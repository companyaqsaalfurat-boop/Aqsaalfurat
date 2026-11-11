import {ApiError,isRecord,validateOperation} from '../aqsa-executor/validation.mjs';
import {requireUser} from '../aqsa-executor/policy.mjs';
import {can} from '../aqsa-integration/policy.mjs';
import {runBusinessTool as coreTool} from '../../aqsa-core/src/index.mjs';

export const TOOL_NAMES=Object.freeze([
 'tender_search','tender_filter','tender_detail','tender_analysis','cost_calculation','company_knowledge',
 'document_draft_request','job_status','laptop_execution_request','notification_create',
 'application_screen_action'
]);
const ALLOWED=new Set(TOOL_NAMES);
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]+(?:[.][A-Za-z0-9_-]+)*$/.test(x)&&x.length<=128;
const unavailable=(tool,error='TOOL_NOT_CONNECTED')=>({tool,status:'unavailable',data:null,evidence:[],missing:[],error});
const blocked=(tool,error,missing=[])=>({tool,status:'blocked',data:null,evidence:[],missing,error});
const ok=(tool,data,evidence=[],more={})=>({tool,status:'ok',data,evidence:Array.isArray(evidence)?evidence.slice(0,10):[],missing:[],...more});
const map={
 tender_search:'search_tenders',tender_detail:'get_tender_details',
 tender_analysis:'analyze_tender',cost_calculation:'estimate_cost'
};
/**
 * Only this registry may call business ports. Injected ports are authenticated server dependencies,
 * never supplied by a model, a request body or tender document.
 */
export function createToolRegistry({runBusinessTool=coreTool,businessPorts,store,
 verifyPackageAuthorization,draftRequestParams,createNotification,readCompanyKnowledge,
 canRevalidateOnDispatch=false,policyEnv={},now=()=>Math.floor(Date.now()/1000)}={}){
 async function execute(tool,args={},identity,requestId){
  if(!ALLOWED.has(tool)||!isRecord(args))throw new ApiError('BRAIN_TOOL_NOT_ALLOWED',403);
  requireUser(identity);
  if(!id(requestId))throw new ApiError('INVALID_REQUEST_ID');
  if(!id(identity.companyId))return blocked(tool,'VERIFIED_COMPANY_REQUIRED',['company_identity']);
  if(tool==='tender_filter'){
   // Filter only the current server-side result IDs. Never expand to other
   // governorates or manufacture filtered results from client/model IDs.
   if(!businessPorts||typeof businessPorts.getTender!=='function')return unavailable(tool);
   if(!Array.isArray(args.tender_ids)||args.tender_ids.length>20||
      args.tender_ids.some(x=>!id(x))||args.sector!=='electricity'||
      Object.keys(args).some(k=>!['tender_ids','sector'].includes(k)))return blocked(tool,'INVALID_FILTER');
   const rows=[];
   for(const tenderId of args.tender_ids){
    const record=await businessPorts.getTender(tenderId);
    if(!record||record.id!==tenderId)return blocked(tool,'SOURCE_RESULTS_CHANGED');
    if(/electric|كهرب|power/i.test(String(record.sector||'')))rows.push(record);
   }
   return ok(tool,{items:rows});
  }
  if(map[tool]){
   if(!businessPorts||typeof runBusinessTool!=='function')return unavailable(tool);
   if(tool!=='tender_search'&&!id(args.tender_id))return blocked(tool,'CURRENT_TENDER_REQUIRED');
   if(tool==='tender_search'&&Object.keys(args).some(k=>!['governorate','sector','query'].includes(k)))throw new ApiError('INVALID_TOOL_ARGUMENTS');
   if(tool!=='tender_search'&&Object.keys(args).some(k=>k!=='tender_id'))throw new ApiError('INVALID_TOOL_ARGUMENTS');
   const output=await runBusinessTool({tool:map[tool],args,
     context:{user_id:identity.userId,request_id:requestId,company_id:identity.companyId}},businessPorts);
   if(output?.success!==true)return blocked(tool,output?.error?.code??'BUSINESS_TOOL_FAILED');
   if(!isRecord(output.data))return blocked(tool,'BUSINESS_RESULT_MISSING');
   return ok(tool,output.data,output.evidence);
  }
  if(tool==='job_status'){
   if(!store?.readJob||!id(args.job_id)||Object.keys(args).some(k=>k!=='job_id'))return unavailable(tool,'JOB_STORE_UNAVAILABLE');
   const job=await store.readJob(args.job_id);
   if(!job||job.userId!==identity.userId)return blocked(tool,'JOB_NOT_ACCESSIBLE');
   return ok(tool,{job_id:job.jobId,state:job.state,title:job.title,
     type:job.type,uncertain:job.uncertain===true,error:job.error??null});
  }
  if(tool==='document_draft_request'){
   if(!id(args.tender_id)||Object.keys(args).some(k=>k!=='tender_id'))throw new ApiError('INVALID_TOOL_ARGUMENTS');
   if(!can(identity,'op.package.build',policyEnv))return blocked(tool,'OWNER_ONLY');
   if(!store?.newJob||typeof verifyPackageAuthorization!=='function'||
      typeof draftRequestParams!=='function'||canRevalidateOnDispatch!==true)return unavailable(tool,'SAFE_DRAFT_EXECUTION_NOT_CONNECTED');
   // Server-side latest decision + analysis + company + stronger gate. NEVER infer from speech.
   let proof;
   try{proof=await verifyPackageAuthorization({tender_id:args.tender_id,company_id:identity.companyId});}
   catch{return blocked(tool,'DECISION_DATABASE_UNAVAILABLE',['decision']);}
   if(proof?.authorized!==true||!id(proof.decision_id)||!/^[a-f0-9]{64}$/.test(proof.binding_hash??''))
    return blocked(tool,proof?.reason??'DECISION_NOT_AUTHORIZED',['approved_decision','reviewed_analysis']);
   if(!store?.readJob)return unavailable(tool,'JOB_STORE_UNAVAILABLE');
   let params;
   try{params=await draftRequestParams({identity,tenderId:args.tender_id,authorization:proof});}
   catch{return blocked(tool,'DRAFT_PARAMETER_RESOLUTION_FAILED');}
   if(!params||params.tender_id!==args.tender_id||params.company_id!==identity.companyId||
      params.decision_id!==proof.decision_id||params.binding_hash!==proof.binding_hash)return blocked(tool,'DRAFT_BINDING_MISMATCH');
   // validateOperation prohibits printing, submission, finalized documents and shell access.
   const parsed=validateOperation('draft_tender_request',params);
   let second;
   try{second=await verifyPackageAuthorization({tender_id:args.tender_id,company_id:identity.companyId});}
   catch{return blocked(tool,'DECISION_DATABASE_UNAVAILABLE',['decision']);}
   if(second?.authorized!==true||second.decision_id!==proof.decision_id||second.binding_hash!==proof.binding_hash)
    return blocked(tool,'DECISION_REVOKED_OR_CHANGED');
   const {job}=await store.newJob({userId:identity.userId,requestId,action:'prepare_tender_package',
     type:'draft_tender_request',params:parsed.params,title:'مسودة طلب مناقصة — بدون طباعة أو إصدار',
     approvalRequired:false,now:now()});
   if(!job||!id(job.jobId))throw new ApiError('JOB_CREATION_UNCONFIRMED',503);
   // Execution adapter MUST use existing executor.claimForDevice, which rechecks
   // decision binding after queuing and before the laptop receives any job.
   return ok(tool,{job_id:job.jobId,state:job.state,decision_id:proof.decision_id,
     note:'DRAFT_ONLY_NO_PRINT_NO_SUBMISSION'});
  }
  if(tool==='company_knowledge'){
   if(Object.keys(args).some(k=>k!=='query')||typeof args.query!=='string'||args.query.length>200)return blocked(tool,'INVALID_QUERY');
   if(typeof readCompanyKnowledge!=='function')return unavailable(tool);
   const result=await readCompanyKnowledge({companyId:identity.companyId,userId:identity.userId,role:identity.role,query:args.query});
   return ok(tool,{items:Array.isArray(result)?result.slice(0,10):[]});
  }
  if(tool==='laptop_execution_request'){
   if(!can(identity,'op.laptop.basic',policyEnv))return blocked(tool,'OWNER_ONLY');
   if(!store?.newJob||!['device_status','printer_list'].includes(args.operation)||
      Object.keys(args).some(k=>k!=='operation'))return unavailable(tool,'LAPTOP_OPERATION_NOT_CONNECTED');
   const op=validateOperation(args.operation,{});
   const {job}=await store.newJob({userId:identity.userId,requestId,action:'device_report',
      type:op.type,params:op.params,title:'فحص الجهاز — قراءة فقط',now:now()});
   return ok(tool,{job_id:job.jobId,state:job.state});
  }
  if(tool==='notification_create'){
   // Reserved for a typed Agent 3 notification adapter, never a free-form model instruction.
   if(!can(identity,'admin.integrations',policyEnv)||typeof createNotification!=='function')return unavailable(tool);
   if(!id(args.event_id)||Object.keys(args).some(k=>k!=='event_id'))return blocked(tool,'NOTIFICATION_EVENT_REQUIRED');
   const result=await createNotification({eventId:args.event_id,companyId:identity.companyId,userId:identity.userId,
      idempotencyKey:requestId});
   if(!id(result?.notification_id))return blocked(tool,'NOTIFICATION_NOT_CONFIRMED');
   return ok(tool,{notification_id:result.notification_id,state:result.state??'created'});
  }
  if(tool==='application_screen_action'){
   if(args.action!=='return_to_idle'||Object.keys(args).some(k=>k!=='action'))return blocked(tool,'SCREEN_ACTION_UNSUPPORTED');
   return ok(tool,{action:'return_to_idle'});
  }
  return unavailable(tool);
 }
 return Object.freeze({names:TOOL_NAMES,execute});
}
