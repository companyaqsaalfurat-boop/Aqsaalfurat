import {ApiError} from './validation.mjs';
// Intentionally conservative. Production owner must approve matrix before enabling.
const MATRIX=Object.freeze({
  enter_tender: ['owner','director'],
  request_print: ['owner','director'],
  create_authorization_letter_draft: ['owner','director'],
  create_extension_request_draft: ['owner','director'],
  finalize_document: ['owner'],
  commit_document_number: ['owner'],
  send_email: ['owner'],
  contact_supplier: ['owner'],
  modify_company_records: ['owner'],
  sensitive_laptop_operation: ['owner']
});
const OWNER_ONLY=new Set(['sensitive_laptop_operation']);
export function requireUser(identity) {
 if(!identity || identity.verified!==true || typeof identity.userId!=='string' || !identity.userId || !['owner','director','staff'].includes(identity.role))throw new ApiError('UNAUTHENTICATED',401);
 return identity;
}
export function canRequest(identity,action,env={}) {
 // حارث 2026-11-16: SUHAIL_DIRECTOR_FULL=1 → المدير كالمالك بالإجراءات التشغيلية؛ الحساسة والإدارية (الموافقات) للمالك بس.
 if(env?.SUHAIL_DIRECTOR_FULL==='1'&&identity?.role==='director'&&MATRIX[action]?.includes('owner')&&!OWNER_ONLY.has(action))return true;
 return Boolean(MATRIX[action]?.includes(identity.role));
}
export function requireApprovalAuthority(identity,approval,now,env={}) {
 requireUser(identity);
 if(!canRequest(identity,approval.action,env))throw new ApiError('FORBIDDEN_APPROVAL',403);
 if(identity.stepUpVerified!==true || typeof identity.stepUpAt!=='number'||identity.stepUpAt>now+5||now-identity.stepUpAt>300)throw new ApiError('FRESH_STEP_UP_REQUIRED',403);
 if(approval.expiresAt<=now)throw new ApiError('APPROVAL_EXPIRED',409);
}
export function getPolicy(){return structuredClone(MATRIX);}
