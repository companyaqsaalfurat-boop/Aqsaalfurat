/**
 * Read-only adapter for existing AQSA executor job rows (Agent 5 hook).
 * Derives state from persisted job, not LLM speech or queued response.
 */
import {invariant,validId} from './model.mjs';
export function createExecutorJobResolver({executorStore,resolveCompanyForUser,resolveJobRecipients,now=()=>Date.now()}){
 invariant(typeof executorStore?.readJob==='function'&&typeof resolveCompanyForUser==='function'&&
  typeof resolveJobRecipients==='function','EXECUTOR_AUTHORITY_REQUIRED');
 return async function resolveVerifiedRecord(type,jobId){
  invariant(['job_queued','job_completed','job_failed'].includes(type)&&validId(jobId),'INVALID_EXECUTOR_EVENT');
  const job=await executorStore.readJob(jobId);
  invariant(job?.jobId===jobId&&validId(job.userId),'JOB_NOT_FOUND');
  const companyId=await resolveCompanyForUser(job.userId);
  invariant(validId(companyId),'JOB_COMPANY_UNVERIFIED');
  const recipients=await resolveJobRecipients({job,companyId});
  const hasRealDeviceReceipt=job.state==='completed'&&job.uncertain!==true&&
   job.type!=='mock_noop'&&validId(job.leaseDevice)&&
   Number.isFinite(job.ackAt)&&job.ackAt>0&&job.result!==null&&job.result!==undefined;
  return {
   kind:'job',id:job.jobId,companyId,revision:`${job.updatedAt}:${job.state}:${job.attempts}`,state:job.state,
   classification:'sensitive',recipients,
   source:{system:'d1',reference:job.jobId,verifiedAt:now()},
   failureCount:job.attempts,mock:job.type==='mock_noop',
   completionEvidence:hasRealDeviceReceipt?{
    verified:true,actualState:'completed',reference:`${job.jobId}.${job.leaseDevice}`
   }:null
  };
 };
}
/** Call AFTER canonical write returns success, never before. This does not alter the executor store. */
export async function notifyJobTransition({engine,job}){
 const types={queued:'job_queued',completed:'job_completed',failed:'job_failed'};
 if(!types[job?.state])return {skipped:'NOT_FINAL_OR_QUEUED_STATE'};
 return engine.publishSuhailEvent({type:types[job.state],subjectId:job.jobId});
}
