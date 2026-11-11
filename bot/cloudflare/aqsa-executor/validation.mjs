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
  strictKeys(obj,['request_id','conversation_id','text','client','action']);
  if (obj.client!=='aqsa-live') throw new ApiError('INVALID_CLIENT');
  // Accept UUIDs only; avoid unbounded arbitrary idempotency keys.
  if (typeof obj.request_id!=='string'|| !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(obj.request_id)) throw new ApiError('INVALID_REQUEST_ID');
  let action;
  if(obj.action!==undefined){
    strictKeys(obj.action,['type','tender_id']);
    if(obj.action.type!=='open_tender')throw new ApiError('INVALID_ACTION');
    action={type:'open_tender',tender_id:id(obj.action.tender_id)};
  }
  return {...(action?{action}:{}),request_id:obj.request_id.toLowerCase(),conversation_id:id(obj.conversation_id),text:text(obj.text,2000),client:'aqsa-live'};
}
export const JOB_STATES = new Set(['received','approval_required','queued','running','completed','failed','offline']);
export const maxAttemptsFor = type => READ_ONLY_OPERATIONS.has(type)?2:1;
// Read-only device operations may be re-run after a lost lease; anything else is never auto-retried once acknowledged.
export const READ_ONLY_OPERATIONS = new Set(['mock_noop','device_status','printer_list']);
export const DEVICE_OPERATIONS = new Set(['mock_noop','device_status','printer_list','draft_tender_request','laptop_command']);
// Laptop commands moved from the old KV queue onto signed D1 jobs. Every op is a fixed function of the office program;
// the laptop re-checks every path against its own allowed folders. No free-form command exists.
const PATH='path',PATH0='path?',FILE='file',FILE0='file?',BOOL='bool?',NUM='num?',CHAT='chat?';
const T=n=>'text:'+n,T0=n=>'text?:'+n;
export const LAPTOP_SENSITIVE = new Set(['install','default_printer','clear_queue','close_word','screenshot','wake_time','open_url','update']);
export const OFFICE_FILE_OPS = new Set(['xlsx_sheets','xlsx_read','xlsx_find','xlsx_set','xlsx_append','xlsx_new','xlsx_add_sheet',
 'docx_read','docx_tables','docx_replace','docx_new','docx_append','pptx_read','pptx_replace','pptx_new','pptx_add',
 'pdf_info','pdf_text','pdf_merge','pdf_split','pdf_rotate','pdf_delete_pages','pdf_crop',
 // document review/edit (phase 3): new versions are written beside the file, the original is never overwritten
 'doc_paras','doc_edit','doc_revert','doc_versions','doc_preview']);
export const LAPTOP_COMMANDS = Object.freeze({
 // library (Claude, Codex, the site)
 roots:{},ls:{path:PATH},find:{path:PATH,pattern:T0(120)},get:{path:PATH},put:{path:PATH,file:FILE,size:NUM},mkdir:{path:PATH},
 copy:{from:PATH,to:PATH},pdf:{path:PATH,out:PATH0},print:{path:PATH},tender:{path:PATH0,file:FILE0,name:T0(120),dry:BOOL,quiet:BOOL,size:NUM,chat:CHAT},
 check:{path:PATH},docs:{days:NUM},status:{},printers:{},log:{lines:NUM},zip:{path:PATH,out:PATH0},office:'office',
 // sensitive: only after the owner taps ✅ in Telegram
 install:{name:T(40)},default_printer:{name:T(120)},clear_queue:{},close_word:{},screenshot:{},
 wake_time:{time:'hhmm'},open_url:{url:'url'},update:{version:'version',file:PATH,sha256:'hex64',sig:'hex64',notes:T0(300)},
 // owner buttons (bot and site)
 print_test:{chat:CHAT},shutdown:{chat:CHAT},restart:{chat:CHAT},sleep:{chat:CHAT},lock:{chat:CHAT},text:{text:T(300),chat:CHAT},
 printfile:{file:FILE,name:T(120),size:NUM,chat:CHAT},printpath:{path:PATH,chat:CHAT},voice:{file:FILE,name:T(120),size:NUM,chat:CHAT},
 volup:{chat:CHAT},voldown:{chat:CHAT},volmute:{chat:CHAT},report_status:{chat:CHAT},report_docs:{chat:CHAT}
});
// Ops whose args.file is a file the server keeps for the laptop (update's file is a path on the laptop itself).
// PRINT-STATES: the only print states a laptop may report (queued/accepted are the server's own job states).
export const PRINT_STATES = Object.freeze(['queued','accepted','sent_to_printer','spooler_done','printer_error']);
export const PRINT_OPS = new Set(['print','printpath','printfile','print_test']);
export const PRINT_DETAIL_MAX = 120;
export const LAPTOP_FILE_OPS = new Set(['put','tender','printfile','voice']);
// Harith's own laptop (the factory): tender engine, document editing, apps. It never prints and never runs a free command.
// Its jobs are laptop_command jobs with params.target='factory'; only the factory device claims them.
export const FACTORY_COMMANDS = Object.freeze({
 status:{},roots:{},ls:{path:PATH},get:{path:PATH},put:{path:PATH,file:FILE,size:NUM},mkdir:{path:PATH},office:'office',
 tender_study:{path:PATH0,file:FILE0,name:T0(160),size:NUM},
  // Card H: local summary; output written only inside the approved factory root.
  tender_condense:{path:PATH0,file:FILE0,name:T0(160),size:NUM,out:PATH0,kind:T0(40),ocr:T0(10),ocr_dir:PATH0},
 tender_build:{source:PATH,config:'json',templates:PATH,out:PATH,pdf:BOOL},
 part4:{path:PATH0,file:FILE0,name:T0(160),size:NUM},
 // card G: the package checker (read-only) before anything goes to the manager
 tender_check:{path:PATH},
 // sensitive: only after the owner taps ✅ in Telegram
 tender_official:{source:PATH,config:'json',templates:PATH,out:PATH,decision:T(160),pdf:BOOL,archive:BOOL},
 install:{name:T(40)},sync_code:{}
});
export const FACTORY_SENSITIVE = new Set(['tender_official','install','sync_code']);
export const FACTORY_FILE_OPS = new Set(['put','tender_study','tender_condense','part4']);
export const LAPTOP_TARGETS = new Set(['office','factory']);
export const commandSpec = target => target==='factory'?FACTORY_COMMANDS:LAPTOP_COMMANDS;
export const sensitiveOps = target => target==='factory'?FACTORY_SENSITIVE:LAPTOP_SENSITIVE;
export const fileOps = target => target==='factory'?FACTORY_FILE_OPS:LAPTOP_FILE_OPS;
const LAPTOP_PARAMS_MAX=16000,LAPTOP_RESULT_MAX=60000;
export const LAPTOP_LEASE_SECONDS=900;
export const LAPTOP_BLOB_MAX=24*1024*1024; // KV holds 25 MiB per value
function laptopArgs(op,args,target='office'){
 const table=commandSpec(target),spec=table[op];
 if(!spec||!Object.hasOwn(table,op))throw new ApiError('OPERATION_NOT_SUPPORTED',422);
 if(!isRecord(args))throw new ApiError('INVALID_SCHEMA');
 if(spec==='office'){
  // Office/PDF edits run by office.py (fixed functions). Field names are plain words; paths are re-checked on the laptop.
  if(!OFFICE_FILE_OPS.has(args.op))throw new ApiError('OPERATION_NOT_SUPPORTED',422);
  const out={};
  for(const [k,v] of Object.entries(args)){
   if(!/^[a-z][a-z_]{0,31}$/.test(k))throw new ApiError('INVALID_SCHEMA');
   if(['path','out','out_dir'].includes(k))out[k]=laptopPath(v);
   else if(k==='paths'){if(!Array.isArray(v)||!v.length||v.length>50)throw new ApiError('INVALID_SCHEMA');out[k]=v.map(laptopPath);}
   else out[k]=v;
  }
  return out;
 }
 strictKeys(args,Object.keys(spec));
 const out={};
 for(const [k,kind] of Object.entries(spec)){
  const v=args[k],optional=kind.endsWith('?')||/^text\?:/.test(kind);
  if(v===undefined||(optional&&v===''))continue;
  if(kind===PATH||kind===PATH0)out[k]=laptopPath(v);
  else if(kind===FILE||kind===FILE0){if(typeof v!=='string'||!/^f[a-z0-9]{8,24}$/.test(v))throw new ApiError('INVALID_FILE');out[k]=v;}
  else if(kind===BOOL){if(typeof v!=='boolean')throw new ApiError('INVALID_SCHEMA');out[k]=v;}
  else if(kind===NUM){const n=typeof v==='string'&&/^\d{1,10}$/.test(v)?Number(v):v;if(!Number.isSafeInteger(n)||n<0)throw new ApiError('INVALID_SCHEMA');out[k]=n;}
  else if(kind===CHAT){if(typeof v!=='string'||!/^-?\d{1,20}$/.test(v))throw new ApiError('INVALID_SCHEMA');out[k]=v;}
  else if(kind==='hhmm'){if(typeof v!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(v))throw new ApiError('INVALID_SCHEMA');out[k]=v;}
  else if(kind==='url'){if(typeof v!=='string'||v.length>1000||!/^https?:\/\/[^\s]+$/i.test(v))throw new ApiError('INVALID_URL');out[k]=v;}
  else if(kind==='version'){if(typeof v!=='string'||!/^\d+(\.\d+){1,3}$/.test(v))throw new ApiError('INVALID_SCHEMA');out[k]=v;}
  else if(kind==='json'){if(!isRecord(v)||JSON.stringify(v).length>8000)throw new ApiError('INVALID_SCHEMA');out[k]=v;}
  else if(kind==='hex64'){if(typeof v!=='string'||!/^[a-f0-9]{64}$/i.test(v))throw new ApiError('INVALID_HASH');out[k]=v.toLowerCase();}
  else out[k]=text(v,Number(kind.split(':')[1]));
 }
 for(const [k,kind] of Object.entries(spec))if(!kind.endsWith('?')&&!/^text\?:/.test(kind)&&out[k]===undefined)throw new ApiError('INVALID_SCHEMA');
 return out;
}
function laptopPath(v){
 if(typeof v!=='string'||!v.trim()||v.length>400||/[\u0000-\u001f]/.test(v))throw new ApiError('INVALID_PATH');
 return v;
}
const DRAFT_REQUEST_KEYS=['tender_id','company_id','company_key','decision_id','binding_hash','title','number','entity','closing'];
export function validateOperation(type,params={}) {
  const t = text(type,64);
  strictKeys(params, t==='record_decision'?['tender_id']:t==='mock_noop'?['label']:t==='create_draft'?['draft_kind','tender_id','template_ref','output_ref']:t==='print_document'?['document_ref','content_sha256','printer_id']:t==='draft_tender_request'?DRAFT_REQUEST_KEYS:t==='laptop_command'?['op','args','target']:[]);
  if(t==='laptop_command'){
    if(typeof params.op!=='string')throw new ApiError('INVALID_SCHEMA');
    if(params.target!==undefined&&params.target!=='factory')throw new ApiError('INVALID_TARGET');
    const out={op:params.op,args:laptopArgs(params.op,params.args??{},params.target)};
    if(params.target==='factory')out.target='factory';
    if(JSON.stringify(out).length>LAPTOP_PARAMS_MAX)throw new ApiError('PARAMS_TOO_LARGE',413);
    return {type:t,params:out};
  }
  if(t==='device_status'||t==='printer_list')return {type:t,params:{}};
  if(t==='draft_tender_request'){
    if(Object.keys(params).length!==DRAFT_REQUEST_KEYS.length)throw new ApiError('INVALID_SCHEMA');
    if(typeof params.binding_hash!=='string'||!/^[a-f0-9]{64}$/.test(params.binding_hash))throw new ApiError('INVALID_HASH');
    const opt=(v,max)=>v===''?'':text(v,max);
    return {type:t,params:{tender_id:id(params.tender_id),company_id:id(params.company_id),company_key:text(params.company_key,80),
      decision_id:id(params.decision_id),binding_hash:params.binding_hash,title:text(params.title,300),number:opt(params.number,100),
      entity:opt(params.entity,300),closing:opt(params.closing,40)}};
  }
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

/** Device results are data from a machine; only these shapes are stored and shown. */
export function validateResult(type,state,result){
  const str=(v,max)=>{if(typeof v!=='string'||v.length>max||/[\u0000-\u001f]/.test(v))throw new ApiError('INVALID_RESULT');return v;};
  const num=v=>{if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>1e7)throw new ApiError('INVALID_RESULT');return v;};
  if(state!=='completed'){
    if(result==null)return null;
    if(type==='laptop_command'){
      // The laptop's own error text (Arabic) is kept so Harith sees why; control characters become spaces.
      strictKeys(result,['code','message']);
      return {code:str(result.code,60),...(result.message!==undefined?{message:clampDisplay(typeof result.message==='string'?result.message:'',500)}:{})};
    }
    strictKeys(result,['code']);return {code:str(result.code,60)};
  }
  if(type==='laptop_command'){
    strictKeys(result,['op','data','blob']);
    if((!Object.hasOwn(LAPTOP_COMMANDS,result.op)&&!Object.hasOwn(FACTORY_COMMANDS,result.op))||!isRecord(result.data)||JSON.stringify(result.data).length>LAPTOP_RESULT_MAX)throw new ApiError('INVALID_RESULT');
    // Print ops: print_state/print_detail are optional (the old agent sends neither), but if present they must be honest values.
    if(PRINT_OPS.has(result.op)){
      if(result.data.print_state!==undefined&&!PRINT_STATES.includes(result.data.print_state))throw new ApiError('INVALID_RESULT');
      if(result.data.print_detail!==undefined)str(result.data.print_detail,PRINT_DETAIL_MAX);
    }
    const out={op:result.op,data:result.data};
    if(result.blob!==undefined){strictKeys(result.blob,['name','size']);
      if(!Number.isSafeInteger(result.blob.size)||result.blob.size<0||result.blob.size>LAPTOP_BLOB_MAX)throw new ApiError('INVALID_RESULT');
      out.blob={name:str(result.blob.name,160),size:result.blob.size};}
    return out;
  }
  if(type==='mock_noop'){if(!isRecord(result)||JSON.stringify(result).length>512)throw new ApiError('INVALID_RESULT');return result;}
  if(type==='device_status'){
    const keys=['computer','version','battery','charger','default_printer','word','python','google_drive','disks','print_waiting','tender_jobs_waiting','up_since','agent_since'];
    strictKeys(result,keys);const out={};
    for(const k of ['computer','version','battery','charger','default_printer','up_since','agent_since'])if(result[k]!==undefined)out[k]=str(result[k],120);
    for(const k of ['word','python','google_drive'])if(result[k]!==undefined){if(typeof result[k]!=='boolean')throw new ApiError('INVALID_RESULT');out[k]=result[k];}
    for(const k of ['print_waiting','tender_jobs_waiting'])if(result[k]!==undefined)out[k]=num(result[k]);
    if(result.disks!==undefined){if(!Array.isArray(result.disks)||result.disks.length>12)throw new ApiError('INVALID_RESULT');
      out.disks=result.disks.map(d=>{strictKeys(d,['drive','free_gb']);return {drive:str(d.drive,4),free_gb:num(d.free_gb)};});}
    return out;
  }
  if(type==='printer_list'){
    strictKeys(result,['printers']);if(!Array.isArray(result.printers)||result.printers.length>20)throw new ApiError('INVALID_RESULT');
    return {printers:result.printers.map(p=>{strictKeys(p,['name','default','status','jobs']);
      if(typeof p.default!=='boolean')throw new ApiError('INVALID_RESULT');return {name:str(p.name,120),default:p.default,status:str(p.status,60),jobs:num(p.jobs)};})};
  }
  if(type==='draft_tender_request'){
    strictKeys(result,['kind','file','folder','numbered','printed','missing']);
    if(!['draft_request','draft_package'].includes(result.kind)||result.numbered!==false||result.printed!==false)throw new ApiError('INVALID_RESULT');
    if(!Array.isArray(result.missing)||result.missing.length>30)throw new ApiError('INVALID_RESULT');
    return {kind:result.kind,file:str(result.file,160),folder:str(result.folder,160),numbered:false,printed:false,missing:result.missing.map(m=>str(m,80))};
  }
  throw new ApiError('INVALID_RESULT');
}
