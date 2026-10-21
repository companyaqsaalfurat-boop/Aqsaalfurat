import {ApiError,isRecord} from '../aqsa-executor/validation.mjs';

export const ACTION_TYPES=Object.freeze([
  'show_tenders','filter_tenders','open_tender','show_analysis','show_cost_breakdown',
  'show_job_status','show_notification','return_to_idle'
]);
const ACTION_SET=new Set(ACTION_TYPES);
const exact=(obj,keys)=>isRecord(obj)&&Object.keys(obj).every(x=>keys.includes(x));
const ident=x=>typeof x==='string'&&/^[A-Za-z0-9_-]+(?:[.][A-Za-z0-9_-]+)*$/.test(x)&&x.length<=128;
const bounded=x=>typeof x==='string'&&x.length<=2000&&!/[\u0000-\u0008\u000b-\u001f]/u.test(x);
const bag=x=>exact(x,['governorate','sector','query'])&&Object.entries(x).every(([k,v])=>typeof v==='string'&&v.length>0&&v.length<=(k==='query'?200:80));
function validAction(a) {
 if(!isRecord(a)||!ACTION_SET.has(a.type))return false;
 switch(a.type){
  case 'show_tenders':return exact(a,['type','tenderIds'])&&Array.isArray(a.tenderIds)&&a.tenderIds.length<=20&&new Set(a.tenderIds).size===a.tenderIds.length&&a.tenderIds.every(ident);
  case 'open_tender':case 'show_analysis':case 'show_cost_breakdown':
   return exact(a,['type','tenderId'])&&ident(a.tenderId);
  case 'filter_tenders':return exact(a,['type','filters'])&&bag(a.filters);
  case 'show_job_status':return exact(a,['type','jobId'])&&ident(a.jobId);
  case 'show_notification':return exact(a,['type','notificationId'])&&ident(a.notificationId);
  default:return exact(a,['type']);
 }
}
function jsonSafe(x,depth=0){
 if(depth>12)return false;
 if(x===null||typeof x==='boolean'||typeof x==='string')return typeof x!=='string'||x.length<=20000;
 if(typeof x==='number')return Number.isFinite(x);
 if(Array.isArray(x))return x.length<=2000&&x.every(v=>jsonSafe(v,depth+1));
 return isRecord(x)&&Object.keys(x).length<=200&&Object.keys(x).every(k=>k.length<=100&&jsonSafe(x[k],depth+1));
}
/** Validate the entire public response; never trust model-produced responses or UI actions. */
export function validateBrainResponse(r) {
 if(!exact(r,['replyText','uiActions','contextPatch','toolResults','jobStatus','usage']))throw new ApiError('BRAIN_RESPONSE_INVALID',500);
 if(!bounded(r.replyText)||!Array.isArray(r.uiActions)||r.uiActions.length>3||!r.uiActions.every(validAction))throw new ApiError('BRAIN_ACTION_INVALID',500);
 if(!exact(r.contextPatch,['companyId','tenderIds','selectedTenderId','analyzedTenderId','lastJobId']) ||
   (r.contextPatch.companyId!==undefined&&r.contextPatch.companyId!==null&&!ident(r.contextPatch.companyId))||
   (r.contextPatch.tenderIds!==undefined&&(!Array.isArray(r.contextPatch.tenderIds)||r.contextPatch.tenderIds.length>20||!r.contextPatch.tenderIds.every(ident)))||
   ['selectedTenderId','analyzedTenderId','lastJobId'].some(k=>r.contextPatch[k]!==undefined&&r.contextPatch[k]!==null&&!ident(r.contextPatch[k])))throw new ApiError('BRAIN_CONTEXT_INVALID',500);
 if(!Array.isArray(r.toolResults)||r.toolResults.length>3||!r.toolResults.every(x=>exact(x,['tool','status','data','evidence','missing','error'])&&
   typeof x.tool==='string'&&/^[a-z_]{3,40}$/.test(x.tool)&&['ok','blocked','unavailable','error'].includes(x.status)&&
   (x.data===null||jsonSafe(x.data))&&Array.isArray(x.evidence)&&x.evidence.length<=10&&jsonSafe(x.evidence)&&
   Array.isArray(x.missing)&&x.missing.length<=30&&x.missing.every(v=>typeof v==='string'&&v.length<=120)&&
   (x.error===undefined||typeof x.error==='string'&&x.error.length<=100)))throw new ApiError('BRAIN_TOOL_RESULT_INVALID',500);
 if(r.jobStatus!==null&&(!exact(r.jobStatus,['jobId','state'])||!ident(r.jobStatus.jobId)||
   !['received','approval_required','queued','running','completed','failed','offline'].includes(r.jobStatus.state)))throw new ApiError('BRAIN_JOB_INVALID',500);
 if(!exact(r.usage,['provider','model','inputTokens','outputTokens','estimatedCostMicros','fallback','mode'])||
   !['deterministic','ai','mock','fallback'].includes(r.usage.mode)||typeof r.usage.fallback!=='boolean'||
   ['inputTokens','outputTokens','estimatedCostMicros'].some(k=>r.usage[k]!==null&&(!Number.isSafeInteger(r.usage[k])||r.usage[k]<0))||
   ['provider','model'].some(k=>r.usage[k]!==null&&(typeof r.usage[k]!=='string'||r.usage[k].length>100)))throw new ApiError('BRAIN_USAGE_INVALID',500);
 for(const a of r.uiActions){
   if(a.tenderId&&a.tenderId!==r.contextPatch.selectedTenderId)throw new ApiError('BRAIN_ACTION_CONTEXT_MISMATCH',500);
   if(a.type==='show_tenders'&&JSON.stringify(a.tenderIds)!==JSON.stringify(r.contextPatch.tenderIds))throw new ApiError('BRAIN_ACTION_CONTEXT_MISMATCH',500);
   if(a.type==='show_job_status'&&a.jobId!==r.jobStatus?.jobId)throw new ApiError('BRAIN_ACTION_CONTEXT_MISMATCH',500);
 }
 if(JSON.stringify(r).length>150000)throw new ApiError('BRAIN_RESPONSE_TOO_LARGE',500);
 return structuredClone(r);
}
export function freshResponse(){
 return {replyText:'',uiActions:[],contextPatch:{},toolResults:[],jobStatus:null,
  usage:{provider:null,model:null,inputTokens:null,outputTokens:null,estimatedCostMicros:null,fallback:false,mode:'deterministic'}};
}
