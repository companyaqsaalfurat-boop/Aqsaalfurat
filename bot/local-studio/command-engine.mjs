// Suhail R16: deterministic, local command-to-artifact orchestration.
// This is NOT a general-purpose LLM agent. No network, printer, email or tender submission.
import fs from 'node:fs';
import path from 'node:path';
import {mkdir,readFile,writeFile,lstat} from 'node:fs/promises';
import {randomUUID,createHash} from 'node:crypto';
import {execFile} from 'node:child_process';

const LEDGER='.suhail-command-ledger-v1.json';
const OUTPUT='LETTER_DRAFT_REVIEW_ONLY.docx';
const STATES=new Set(['queued','running','completed','refused']);
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const HEX=/^[0-9a-f]{64}$/;
const sha=data=>createHash('sha256').update(data).digest('hex');
const err=(message,status=400)=>Object.assign(new Error(message),{status});
function textField(value,max,min=1){
 return typeof value==='string'&&value.trim().length>=min&&value.length<=max&&
 !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);
}
function normalize(value){return value.replace(/\s+/g,' ').trim();}
export function classifyCommand(prompt){
 if(!textField(prompt,1500,5))throw err('COMMAND_TEXT_INVALID',422);
 const wantsLetter=/(?:كتاب|خطاب|مراسلة|letter)/iu.test(prompt);
 const wantsTender=/(?:مناقصة|عطاء|tender)/iu.test(prompt);
 if(wantsLetter&&wantsTender)return {intent:'needs_clarification',fields:{},missing:['حدد: كتاب رسمي لو دراسة مناقصة'],can_execute:false};
 if(wantsTender)return {intent:'tender_review',fields:{},missing:['INPUT.json','مرفقات المناقصة','قالب Word المعتمد'],can_execute:false,
  next_action:'راجع ملفات المناقصة في قسم إعداد مسودة مناقصة؛ الأهلية والمصادر أولاً'};
 if(!wantsLetter)return {intent:'unsupported',fields:{},missing:['تحديد مهمة مدعومة: كتاب رسمي أو مراجعة مناقصة'],can_execute:false};
 const recipient=/(?:إلى|الى)\s+(.+?)(?=\s+(?:بخصوص|بشأن|بشان|موضوع|حول|نص الكتاب|النص|المتن)(?:\s|[:：]|$)|[،؛\n]|$)/u.exec(prompt)?.[1]||'';
 const subject=/(?:بخصوص|بشأن|بشان|موضوع(?:ه)?|حول|م\/)\s*[:：]?\s*(.+?)(?=\s+(?:نص الكتاب|النص|المتن)\s*[:：]|[؛\n]|$)/u.exec(prompt)?.[1]||'';
 const content=/(?:نص الكتاب|النص|المتن)\s*[:：]\s*([\s\S]+)/u.exec(prompt)?.[1]||'';
 const fields={recipient:normalize(recipient),subject:normalize(subject),body:content.trim()};
 const missing=[];
 if(!fields.recipient)missing.push('الجهة المستلمة');
 if(!fields.subject)missing.push('الموضوع');
 if(!fields.body)missing.push('نص الكتاب الذي تريد تضمينه (بلا صياغة أو تعهدات مخترعة)');
 return {intent:'official_letter_draft',fields,missing,can_execute:missing.length===0,
  next_action:'راجع وصحح الحقول ثم وافق على إنشاء مسودة Word غير معتمدة'};
}
function cleanFields(fields){
 if(!fields||typeof fields!=='object'||Array.isArray(fields)||
 Object.keys(fields).sort().join(',')!=='body,recipient,subject'||
 !textField(fields.recipient,160,3)||!textField(fields.subject,180,4)||
 !textField(fields.body,3000,10))throw err('LETTER_FIELDS_REQUIRED',422);
 return {recipient:fields.recipient.trim(),subject:fields.subject.trim(),body:fields.body.trim()};
}
function indexWrite(base,jobs){
 const entries=[...jobs.values()].map(({id,request_id,request_sha256,state,created,finished,error,artifact})=>
  ({id,request_id,request_sha256,state,created,finished,error,artifact}));
 const file=path.join(base,LEDGER),tmp=path.join(base,`.suhail-command-${randomUUID()}.tmp`);
 const data=JSON.stringify({schema:'suhail_command_ledger_v1',entries})+'\n';
 if(Buffer.byteLength(data)>64*1024)throw err('COMMAND_LEDGER_LIMIT',507);
 try{fs.writeFileSync(tmp,data,{mode:0o600,flag:'wx'});fs.renameSync(tmp,file);}
 finally{try{fs.rmSync(tmp,{force:true});}catch{}}
}
export class CommandEngine{
 constructor({python,repo}){this.python=python;this.repo=repo;
  this.plans=new Map();this.jobs=new Map();this.base=null;}
 persist(){indexWrite(this.base,this.jobs);}
 async recover(base){
  this.base=base;
  const loc=path.join(base,LEDGER);
  if(!fs.existsSync(loc))return;
  const stat=await lstat(loc);
  if(!stat.isFile()||stat.size>64*1024)throw err('UNSAFE_COMMAND_LEDGER',409);
  let ledger;
  try{ledger=JSON.parse(await readFile(loc,'utf8'));}
  catch{throw err('COMMAND_LEDGER_CORRUPTED',409);}
  if(ledger?.schema!=='suhail_command_ledger_v1'||!Array.isArray(ledger.entries)||
    ledger.entries.length>20)throw err('COMMAND_LEDGER_CORRUPTED',409);
  for(const row of ledger.entries){
   if(!row||!UUID.test(row.id)||!UUID.test(row.request_id)||
    !HEX.test(row.request_sha256)||!STATES.has(row.state)||
    !Number.isFinite(row.created)||!Number.isFinite(row.finished??0)||
    (row.artifact!==null&&row.artifact!==undefined&&
     (!HEX.test(row.artifact.sha256)||!Number.isSafeInteger(row.artifact.bytes)||row.artifact.bytes>2*1024*1024)))
      throw err('COMMAND_LEDGER_CORRUPTED',409);
   if(this.jobs.has(row.id)||[...this.jobs.values()].some(x=>x.request_id===row.request_id))
    throw err('COMMAND_LEDGER_DUPLICATE',409);
   const job={...row,task:null,abort:null};
   if(['running','queued'].includes(job.state)){
    job.state='refused';job.error='COMMAND_INTERRUPTED_RESTART';job.finished=Date.now();job.artifact=null;
   }else if(job.state==='completed'){
    try{await this.verifiedWord(job);}
    catch{job.state='refused';job.error='COMMAND_ARTIFACT_CHANGED';job.artifact=null;job.finished=Date.now();}
   }
   this.jobs.set(job.id,job);
  }
  this.persist();
 }
 plan(request){
  if(!request||Object.keys(request).sort().join(',')!=='prompt')throw err('COMMAND_PLAN_INVALID',422);
  const value=classifyCommand(request.prompt);
  for(const [id,plan] of this.plans)if(plan.created<Date.now()-10*60*1000)this.plans.delete(id);
  if(this.plans.size>=20)this.plans.delete(this.plans.keys().next().value);
  const plan_id=randomUUID();
  this.plans.set(plan_id,{created:Date.now(),intent:value.intent,fields:value.fields});
  return {schema:'suhail_command_plan_v1',plan_id,...value,ai_calls:0,remote_actions:false,
   blocked_actions:['print','send','tender_submit','official_approval','price_commitment'],
   mode:'deterministic_local_review_only'};
 }
 isBusy(){return [...this.jobs.values()].some(j=>['queued','running'].includes(j.state));}
 list(){return {items:[...this.jobs.values()].map(j=>this.publicJob(j))};}
 publicJob(job){return {id:job.id,request_id:job.request_id,state:job.state,error:job.error??null,
  created:job.created,finished:job.finished??null,artifact:job.state==='completed'?job.artifact:null,
  approved:false,printed:false,submitted:false,ai_calls:0};}
 get(id){const job=this.jobs.get(id);if(!job)throw err('COMMAND_JOB_NOT_FOUND',404);return this.publicJob(job);}
 async execute(request){
  if(!request||typeof request!=='object'||Array.isArray(request)||
    Object.keys(request).sort().join(',')!=='confirmation,fields,plan_id,request_id'||
    request.confirmation!=='CREATE_REVIEW_DRAFT_ONLY'||!UUID.test(request.plan_id||'')||
    !UUID.test(request.request_id||''))throw err('COMMAND_CONFIRMATION_REQUIRED',422);
  const fields=cleanFields(request.fields);
  const digest=sha(Buffer.from(JSON.stringify(fields)));
  // Idempotency wins even after a restart (when short-lived plans are gone).
  // It never creates a new task or grants an approval.
  const existing=[...this.jobs.values()].find(j=>j.request_id===request.request_id);
  if(existing){
   if(existing.request_sha256!==digest)throw err('COMMAND_REQUEST_CONFLICT',409);
   return {...this.publicJob(existing),replayed:true};
  }
  const plan=this.plans.get(request.plan_id);
  if(!plan||plan.created<Date.now()-10*60*1000)throw err('COMMAND_PLAN_EXPIRED',409);
  if(plan.intent!=='official_letter_draft')throw err('COMMAND_NOT_EXECUTABLE',409);
  if([...this.jobs.values()].some(j=>['queued','running'].includes(j.state)))
   throw err('COMMAND_ALREADY_RUNNING',429);
  if(this.jobs.size>=20)throw err('COMMAND_SESSION_LIMIT',429);
  const id=randomUUID();
  const job={id,request_id:request.request_id,request_sha256:digest,state:'queued',created:Date.now(),
   finished:null,artifact:null,error:null,abort:new AbortController(),task:null};
  this.jobs.set(id,job);this.persist();
  job.task=this.run(job,fields);
  return {...this.publicJob(job),replayed:false};
 }
 async run(job,fields){
  const dir=path.join(this.base,'command-'+job.id);
  try{
   await mkdir(dir,{mode:0o700});
   const input=path.join(dir,'input.json'),output=path.join(dir,OUTPUT);
   await writeFile(input,JSON.stringify({schema:'suhail_letter_request_v1',...fields}),{mode:0o600,flag:'wx'});
   job.state='running';this.persist();
   await new Promise((resolve,reject)=>{
    execFile(this.python,[path.join(this.repo,'scripts/suhail_letter_draft.py'),'--input',input,'--output',output],
     {cwd:this.repo,timeout:25000,maxBuffer:4096,windowsHide:true,signal:job.abort.signal},
     error=>error?reject(error):resolve());
   });
   const st=await lstat(output);
   if(!st.isFile()||st.size<100||st.size>2*1024*1024)throw Error('BAD_WORD_OUTPUT');
   const bytes=await readFile(output);
   if(bytes.subarray(0,2).toString()!=='PK')throw Error('BAD_WORD_OUTPUT');
   job.artifact={name:OUTPUT,sha256:sha(bytes),bytes:bytes.length};
   job.state='completed';
  }catch(e){
   job.artifact=null;job.state='refused';job.error=e?.name==='AbortError'?
    'COMMAND_CANCELLED':'COMMAND_WORD_GENERATION_FAILED';
  }finally{job.finished=Date.now();this.persist();}
 }
 async verifiedWord(job){
  if(!job||job.state!=='completed'||!job.artifact)throw err('COMMAND_DRAFT_NOT_READY',404);
  const output=path.join(this.base,'command-'+job.id,OUTPUT);
  let bytes;
  try{const st=await lstat(output);
   if(!st.isFile()||st.size!==job.artifact.bytes||st.size>2*1024*1024)throw Error('bad size');
   bytes=await readFile(output);
  }catch{throw err('COMMAND_ARTIFACT_CHANGED',409);}
  if(sha(bytes)!==job.artifact.sha256)throw err('COMMAND_ARTIFACT_CHANGED',409);
  return bytes;
 }
 async word(id){return this.verifiedWord(this.jobs.get(id));}
 async close(){
  const active=[...this.jobs.values()].filter(j=>j.task&&['queued','running'].includes(j.state));
  for(const job of active)job.abort?.abort();
  await Promise.allSettled(active.map(j=>j.task));
 }
}
