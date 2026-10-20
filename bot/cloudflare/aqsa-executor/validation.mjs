export class ApiError extends Error {
  constructor(code, status=400, message=code) { super(message); this.code=code; this.status=status; }
}
export const isRecord = x => !!x && typeof x === 'object' && !Array.isArray(x) && Object.getPrototypeOf(x)===Object.prototype;
export function strictKeys(x, allowed) {
  if (!isRecord(x) || Object.keys(x).some(k => !allowed.includes(k))) throw new ApiError('INVALID_SCHEMA');
}
export function text(x, max=256, allowEmpty=false) {
  if (typeof x!=='string' || x.length>max || (!allowEmpty&&!x.trim()) || /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/u.test(x)) throw new ApiError('INVALID_TEXT');
  return x.trim();
}
export function id(x) {
  if (typeof x !== 'string'|| x.length>128 || !/^[A-Za-z0-9_-]+(?:[.][A-Za-z0-9_-]+)*$/.test(x)) throw new ApiError('INVALID_ID');
  return x;
}
export function requestBody(obj) {
  strictKeys(obj,['request_id','conversation_id','text','client']);
  if (obj.client!=='aqsa-live') throw new ApiError('INVALID_CLIENT');
  // Accept UUIDs only; avoid unbounded arbitrary idempotency keys.
  if (typeof obj.request_id!=='string'|| !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(obj.request_id)) throw new ApiError('INVALID_REQUEST_ID');
  return {request_id:obj.request_id.toLowerCase(),conversation_id:id(obj.conversation_id),text:text(obj.text,2000),client:'aqsa-live'};
}
export const JOB_STATES = new Set(['received','approval_required','queued','running','completed','failed','offline']);
export function validateOperation(type,params={}) {
  const t = text(type,64);
  strictKeys(params, t==='record_decision'?['tender_id']:t==='mock_noop'?['label']:t==='create_draft'?['draft_kind','tender_id','template_ref','output_ref']:t==='print_document'?['document_ref','content_sha256','printer_id']:[]);
  if(t==='record_decision')return {type:t,params:{tender_id:id(params.tender_id)}};
  if (t==='mock_noop') return {type:t,params:{label:params.label===undefined?'safe connectivity check':text(params.label,80)}};
  if (t==='create_draft') {
    if (!['authorization_letter','extension_request'].includes(params.draft_kind)) throw new ApiError('INVALID_DRAFT_KIND');
    return {type:t,params:{draft_kind:params.draft_kind,tender_id:id(params.tender_id),template_ref:id(params.template_ref),output_ref:id(params.output_ref)}};
  }
  if (t==='print_document') {
    if(typeof params.content_sha256!=='string'|| !/^[a-f0-9]{64}$/i.test(params.content_sha256))throw new ApiError('INVALID_HASH');
    return {type:t,params:{document_ref:id(params.document_ref),content_sha256:params.content_sha256.toLowerCase(),printer_id:id(params.printer_id)}};
  }
  throw new ApiError('OPERATION_NOT_SUPPORTED',422);
}
export function safeError(error) {
  return {code:error instanceof ApiError?error.code:'INTERNAL_ERROR', status:error instanceof ApiError?error.status:500};
}
export function clampDisplay(value,max=200) { return typeof value==='string'?value.slice(0,max).replace(/[\u0000-\u001f]/g,' '):''; }
