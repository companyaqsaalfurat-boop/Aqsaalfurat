/**
 * سُهيل — local, consent-driven tender review studio.
 * Does not expose a Cloudflare route or dispatch a Windows job.
 * Loopback only, ephemeral bearer token, no outbound network, NO official actions.
 */
import http from 'node:http';
import {getApprovedFormattingRecipe} from './format-recipes.mjs';
import {CommandEngine} from './command-engine.mjs';
import {DocumentVault} from './document-vault.mjs';
import os from 'node:os';
import fs from 'node:fs';
import {readFile, writeFile, mkdir, mkdtemp, readdir, rm, lstat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes,randomUUID,createHash,timingSafeEqual} from 'node:crypto';
import {fork,execFile} from 'node:child_process';
import {validateTenderHandoff} from '../cloudflare/suhail-app/src/review-handoff.mjs';

const REPO=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const ASSETS=path.dirname(fileURLToPath(import.meta.url));
const SOURCES_EXT=new Set(['.xlsx','.docx','.pdf']);
const RESULTS=new Set([
 'STAGE1_REVIEW.json','STAGE2_EVIDENCE.json','STAGE2_RECONCILED.json',
 'SUMMARY_REVIEW_ONLY.json','PROPOSED_PRICING_TEMPLATE_UNAPPROVED.json',
 'PART4_PRICE_PROPOSAL_DRAFT.docx','PART4_PRICE_PROPOSAL_AUDIT.json',
 'FACTORY_HANDOFF_REVIEW_ONLY.json','API_ROUTER_BOUNDARY_DISABLED.json',
 'EVIDENCE_RECEIPT_REVIEW_ONLY.json',
 'TENDER_REQUIREMENTS_REVIEW_ONLY.json',
 'TENDER_INDEPENDENT_AUDIT_REVIEW_ONLY.json'
]);
const MAX_POST=38*1024*1024,MAX_SOURCE=25*1024*1024,MAX_ALL=27*1024*1024;
const json=(res,status,obj)=>send(res,status,Buffer.from(JSON.stringify(obj)), 'application/json; charset=utf-8');
function send(res,status,body,type='text/plain; charset=utf-8',headers={}){
 res.writeHead(status,{'content-type':type,'cache-control':'no-store','x-content-type-options':'nosniff',
 'referrer-policy':'no-referrer','x-frame-options':'DENY','cross-origin-resource-policy':res.getHeader('cross-origin-resource-policy')||'same-origin',
 'content-security-policy':"default-src 'none'; frame-ancestors 'none'; form-action 'self'; base-uri 'none';",...headers});res.end(body);
}
function invalid(message='INVALID_REQUEST',status=400){return Object.assign(new Error(message),{status});}
function safeFilename(value){
 return typeof value==='string' && value.length<=180 && value.length>0 &&
 !value.startsWith('.')&&!value.includes('/')&&!value.includes('\\') &&
 !/[\u0000-\u001f<>:"|?*]/.test(value) && !value.endsWith(' ') &&
 !value.endsWith('.') &&
  !/^(?:CON|PRN|AUX|NUL|CLOCK\$|CONIN\$|CONOUT\$|COM[1-9\u00b9\u00b2\u00b3]|LPT[1-9\u00b9\u00b2\u00b3])(?:\.|$)/i.test(value);
}
function validSource(item){
 return item&&typeof item==='object'&&!Array.isArray(item)&&
 /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(item.ref)&&
 safeFilename(item.path)&&SOURCES_EXT.has(path.extname(item.path).toLowerCase())&&
 (item.expected_sha256===undefined||/^[0-9a-f]{64}$/i.test(item.expected_sha256));
}
function decode64(value,cap){
 if(typeof value!=='string'||value.length<4||value.length>Math.ceil(cap/3)*4+4||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value))
   throw invalid('INVALID_FILE_ENCODING');
 const decoded=Buffer.from(value,'base64');
 if(!decoded.length||decoded.length>cap||decoded.toString('base64')!==value)
   throw invalid('INVALID_FILE_BYTES');
 return decoded;
}
async function readJson(req){
 if(req.headers['content-type']?.split(';')[0].trim()!=='application/json')throw invalid('JSON_REQUIRED',415);
 if(Number(req.headers['content-length'])>MAX_POST)throw invalid('PAYLOAD_TOO_LARGE',413);
 let size=0;const parts=[];
 for await(const piece of req){
  size+=piece.length;if(size>MAX_POST)throw invalid('PAYLOAD_TOO_LARGE',413);
  parts.push(piece);
 }
 if(!size)throw invalid('BODY_REQUIRED');
 try{return JSON.parse(Buffer.concat(parts).toString('utf8'));}
 catch{throw invalid('INVALID_JSON');}
}
function validate(body){
 if(!body||typeof body!=='object'||Array.isArray(body)||
    !body.input||typeof body.input!=='object'||Array.isArray(body.input)||
    !Array.isArray(body.files)||body.files.length>20||
    typeof body.template!=='string'||!['works_boq','goods_supply'].includes(body.form_type)||
    (body.pricing!==null&&body.pricing!==undefined&&typeof body.pricing!=='object'))
  throw invalid('INVALID_REVIEW_PACKAGE');
 const config=body.input, sources=config.source_files;
 // A browser-exported handoff is untrusted context. Match identifiers only;
 // it never authorizes printing, submitting, pricing or running code.
 if(body.handoff!==undefined&&(
    !validateTenderHandoff(body.handoff)||
    body.handoff.tender.id!==config.tender?.id||
    body.handoff.company_id!==config.company?.id))
   throw invalid('HANDOFF_CONTEXT_MISMATCH');
 if(!config.tender||typeof config.tender.id!=='string'||!config.company||typeof config.company.id!=='string'||
    !Array.isArray(sources)||sources.length!==body.files.length||sources.length>20||
    !sources.every(validSource))throw invalid('INVALID_INPUT_MANIFEST');
 const distinct=new Set(),refs=new Set();
 for(const source of sources){
  if(distinct.has(source.path)||refs.has(source.ref))throw invalid('DUPLICATE_SOURCE');
  distinct.add(source.path);refs.add(source.ref);
 }
 const uploaded=new Map();let total=0;
 for(const f of body.files){
  if(!f||!safeFilename(f.name)||!distinct.has(f.name)||uploaded.has(f.name))
   throw invalid('UNEXPECTED_SOURCE_FILE');
  const bytes=decode64(f.base64,MAX_SOURCE);
  total+=bytes.byteLength;if(total>MAX_ALL)throw invalid('SOURCE_BUDGET_EXCEEDED',413);
  const spec=sources.find(x=>x.path===f.name);
  if(spec.expected_sha256&&createHash('sha256').update(bytes).digest('hex')!==spec.expected_sha256.toLowerCase())
   throw invalid('SOURCE_DIGEST_MISMATCH');
  uploaded.set(f.name,bytes);
 }
 if(uploaded.size!==sources.length)throw invalid('MISSING_SOURCE');
 if([...uploaded.keys()].some(name=>['TEMPLATE_REVIEW.docx','INPUT.json','PRICES_UNAPPROVED.json'].includes(name)))
   throw invalid('RESERVED_INPUT_FILENAME');
 const template=decode64(body.template,5*1024*1024);
 if(template.subarray(0,2).toString()!=='PK')throw invalid('NOT_A_DOCX_TEMPLATE');
 const pricing=body.pricing??null;
 if(pricing!==null && (Array.isArray(pricing)||
    pricing.kind!=='suhail_proposed_bid_prices'||pricing.schema_version!==1||
    pricing.tender_id!==config.tender.id||pricing.company_id!==config.company.id||
    pricing.currency!=='IQD'||!Array.isArray(pricing.items)||pricing.items.length>400))
    throw invalid('INVALID_PRICE_SCHEDULE');
 const inputText=JSON.stringify(config);
 if(Buffer.byteLength(inputText)>3*1024*1024)throw invalid('INPUT_TOO_LARGE',413);
 if(pricing && Buffer.byteLength(JSON.stringify(pricing))>256*1024)throw invalid('PRICES_TOO_LARGE');
 return {config,uploaded,template,pricing,inputText,handoff:body.handoff??null};
}
// A cancelled review is only marked cancelled AFTER its process closes.
function runCommand(command,args,{cwd,timeout=150000,signal,marker}){
 return new Promise((resolve,reject)=>{
  if(signal?.aborted)return reject(invalid('REVIEW_CANCELLED',409));
  const token=randomUUID();
  // Reserve before spawning. An unreconciled runner must block restart and new jobs.
  fs.writeFileSync(marker,JSON.stringify({schema:'suhail_pipeline_active_v1',token}),{flag:'wx',mode:0o600});
  const child=fork(path.join(ASSETS,'pipeline-runner.mjs'),[],{
   cwd,windowsHide:true,execArgv:[],stdio:['ignore','ignore','ignore','ipc']});
  let outcome,aborted=false,timedOut=false,settled=false;
  const killTree=()=>{if(child.connected)child.send({type:'cancel'},()=>{});};
  const onAbort=()=>{aborted=true;killTree();};
  signal?.addEventListener('abort',onAbort,{once:true});
  if(signal?.aborted)onAbort();
  const timer=setTimeout(()=>{timedOut=true;killTree();},timeout);
  const cleanup=()=>{clearTimeout(timer);signal?.removeEventListener('abort',onAbort);};
  child.on('message',message=>{if(message?.type==='complete')outcome=message;});
  child.on('error',e=>{cleanup();if(settled)return;settled=true;
   reject(invalid('PIPELINE_STOP_UNCONFIRMED',503));});
  child.on('close',()=>{cleanup();if(settled)return;settled=true;
   if(!outcome?.stopped)reject(invalid('PIPELINE_STOP_UNCONFIRMED',503));
   else if(aborted)reject(invalid('REVIEW_CANCELLED',409));
   else if(timedOut)reject(invalid('PIPELINE_TIMEOUT',504));
   else if(outcome.code!==0)reject(invalid('PIPELINE_REFUSED',422));
   else resolve(outcome.output);
  });
  child.send({type:'start',command,args,cwd,marker,token},()=>{});
 });
}
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const ACTIVE_STATES=new Set(['queued','running','cancelling']);
const PERSISTED_STATES=new Set([...ACTIVE_STATES,'completed','cancelled','refused']);
const INDEX_FILE='.suhail-studio-review-index-v1.json';
const PIPELINE_MARKER='.suhail-studio-pipeline-active-v1.json';
const RUN_NAME=/^run-[A-Za-z0-9_-]+$/;
const HEX_SHA=/^[a-f0-9]{64}$/;
// The local index is NOT signed and is NOT permission for remote execution.
// Atomic write + rename: after abrupt shutdown, the index is either old or new.
function atomicIndexWrite(base,entries){
 const target=path.join(base,INDEX_FILE),tmp=path.join(base,`.suhail-index-${randomUUID()}.tmp`);
 const data=JSON.stringify({schema:'suhail_local_review_index_v1',entries})+'\n';
 if(Buffer.byteLength(data)>1024*1024)throw invalid('REVIEW_INDEX_TOO_LARGE',507);
 const existing=fs.existsSync(target)?fs.lstatSync(target):null;
 if(existing&&!existing.isFile())throw invalid('UNSAFE_REVIEW_INDEX',409);
 try{
  fs.writeFileSync(tmp,data,{mode:0o600,flag:'wx'});
  fs.renameSync(tmp,target);
 }finally{try{fs.rmSync(tmp,{force:true});}catch{}}
}
function persistedJob(job){
 return {
  id:job.id,requestId:job.requestId,requestDigest:job.requestDigest,
  state:job.state,phase:job.phase,created:job.created,finished:job.finished??null,
  error:job.error??null,dir:job.dir?path.basename(job.dir):null,
  files:job.files??[],digests:job.digests??{},sizes:job.sizes??{},
  summary:job.summary??null,events:job.events
 };
}
function restoreRecord(entry,base){
 if(!entry||typeof entry!=='object'||!REQUEST_ID.test(entry.id)||
    !REQUEST_ID.test(entry.requestId)||!HEX_SHA.test(entry.requestDigest)||
    !PERSISTED_STATES.has(entry.state)||typeof entry.phase!=='string'||
    !Number.isFinite(entry.created)||!Array.isArray(entry.events)||
    entry.events.length>100||
    (entry.dir!==null&&(!RUN_NAME.test(entry.dir)||typeof entry.dir!=='string'))||
    !Array.isArray(entry.files)||entry.files.length>RESULTS.size||
    entry.files.some(name=>!RESULTS.has(name))||
    typeof entry.digests!=='object'||!entry.digests||
    typeof entry.sizes!=='object'||!entry.sizes)
     throw invalid('INVALID_REVIEW_INDEX',409);
 return {...entry,dir:entry.dir?path.join(base,entry.dir):null,
  abort:new AbortController(),task:null};
}

const REQUEST_ID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
// Local-only request reservations survive restart via an atomic, private workspace index.
// Unfinished jobs restart as REFUSED (never auto-rerun Python); finished artifacts are rehashed.
// Stable JSON hashing: different object-member ordering is the same request.
 const canonicalJson=value=>Array.isArray(value)?value.map(canonicalJson):
   value!==null&&typeof value==='object'?
   Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonicalJson(value[key])])):value;
 const requestDigest=body=>sha256(Buffer.from(JSON.stringify(canonicalJson(body))));

function mark(job,state,phase){
 job.state=state;job.phase=phase;job.events.push({state,phase,at:Date.now()});
}
function assertNotCancelled(job){
 if(job.abort.signal.aborted)throw invalid('REVIEW_CANCELLED',409);
}
// Refuse changed outputs; checksum is local integrity evidence, not proof of issuer authenticity.
async function checkedArtifact(job,filename){
 if(!job.files?.includes(filename)||!RESULTS.has(filename))
  throw invalid('FILE_NOT_FOUND',404);
 const f=path.join(job.dir,'review',filename);
 let info,bytes;
 try{info=await lstat(f);if(!info.isFile()||info.size>30*1024*1024)
  throw invalid('ARTIFACT_INTEGRITY_FAILED',409);
  bytes=await readFile(f);
 }catch(e){if(e.status)throw e;throw invalid('ARTIFACT_INTEGRITY_FAILED',409);}
 if(sha256(bytes)!==job.digests?.[filename]||bytes.length!==job.sizes?.[filename])
  throw invalid('ARTIFACT_INTEGRITY_FAILED',409);
 return bytes;
}
export function createStudioServer({
 port=0,workspace=null,python=process.env.SUHAIL_PYTHON||'python',
 siteOrigin=process.env.SUHAIL_SITE_ORIGIN||null,
 aiKey=process.env.ANTHROPIC_API_KEY||'',
 aiModel=process.env.SUHAIL_WORDING_MODEL||'claude-haiku-4-5-20251001',
 aiMaxCalls=Number(process.env.SUHAIL_WORDING_MAX_CALLS||0),
 aiFetch=globalThis.fetch
}={}){
 // A remote site is allowed only via an explicit exact HTTPS origin. Not a wildcard.
 if(siteOrigin && (!/^https:\/\/[a-z0-9.-]+(?::443)?$/i.test(siteOrigin) ||
    new URL(siteOrigin).username || new URL(siteOrigin).password))
   throw invalid('UNSAFE_SITE_ORIGIN',400);
 if(!Number.isSafeInteger(aiMaxCalls)||aiMaxCalls<0||aiMaxCalls>20)
   throw invalid('INVALID_AI_CALL_LIMIT',400);
 const remotePaths=new Set(['/api/documents/capabilities','/api/documents/format','/api/documents/ai/suggest']);
 const token=randomBytes(32).toString('hex'),jobs=new Map(),requests=new Map();
  const commands=new CommandEngine({python,repo:REPO});
  const vault=new DocumentVault({python,repo:REPO});
 let formatBusy=false,aiBusy=false,aiUses=0;
  let base,createdBase=false,server,lockToken=null;
  const persist=()=>atomicIndexWrite(base,[...jobs.values()].map(persistedJob));
  const lockPath=()=>path.join(base,'.suhail-studio-single-instance.lock');
  function unlock(){
   if(!lockToken)return;
   try{
    const record=JSON.parse(fs.readFileSync(lockPath(),'utf8'));
    if(record.token===lockToken)fs.rmSync(lockPath());
   }catch{}
   lockToken=null;
  }
  function lock(){
   const name=lockPath();
   for(let attempt=0;attempt<2;attempt++){
    const token=randomUUID();
    try{
     const fd=fs.openSync(name,'wx',0o600);
     try{fs.writeFileSync(fd,JSON.stringify({pid:process.pid,token}));}
     finally{fs.closeSync(fd);}
     lockToken=token;return;
    }catch(e){
     if(e.code!=='EEXIST')throw e;
     let info;
     try{
      const stat=fs.lstatSync(name);
      if(!stat.isFile()||stat.size>1024)throw Error('invalid lock');
      info=JSON.parse(fs.readFileSync(name,'utf8'));
      if(!Number.isSafeInteger(info.pid)||info.pid<=0||
         typeof info.token!=='string')throw Error('invalid lock');
     }catch{throw invalid('STUDIO_LOCK_NEEDS_MANUAL_REVIEW',409);}
     try{process.kill(info.pid,0);}
     catch(error){
      if(error.code==='ESRCH'){fs.rmSync(name);continue;}
      throw invalid('STUDIO_LOCK_NEEDS_MANUAL_REVIEW',409);
     }
     throw invalid('STUDIO_WORKSPACE_IN_USE',409);
    }
   }
   throw invalid('STUDIO_WORKSPACE_IN_USE',409);
  }
  async function recover(){
   const index=path.join(base,INDEX_FILE);
   if(fs.existsSync(index)){
    const stat=await lstat(index);
    if(!stat.isFile()||stat.size>1024*1024)throw invalid('UNSAFE_REVIEW_INDEX',409);
    const raw=JSON.parse(await readFile(index,'utf8'));
    if(raw?.schema!=='suhail_local_review_index_v1'||!Array.isArray(raw.entries)||
       raw.entries.length>10)throw invalid('INVALID_REVIEW_INDEX',409);
    for(const entry of raw.entries){
     const job=restoreRecord(entry,base);
     if(jobs.has(job.id))throw invalid('DUPLICATE_REVIEW_INDEX',409);
     jobs.set(job.id,job);
     // Restored keys may have been explicitly supplied by the caller.
     if(requests.has(job.requestId))throw invalid('DUPLICATE_REVIEW_REQUEST',409);
     requests.set(job.requestId,{id:job.id,digest:job.requestDigest});
    }
   }
   // Unfinished tasks never restart automatically: prevent duplicate side effects.
   for(const job of jobs.values()){
    if(ACTIVE_STATES.has(job.state)){
     if(job.dir)await rm(job.dir,{recursive:true,force:true});
     job.dir=null;job.files=[];job.digests={};job.sizes={};job.summary=null;
     job.error='REVIEW_INTERRUPTED_RESTART';job.finished=Date.now();
     mark(job,'refused','interrupted_requires_new_request');
    }else if(job.state==='completed'){
     try{
      if(!job.dir||!job.files?.includes('EVIDENCE_RECEIPT_REVIEW_ONLY.json'))
       throw Error('missing receipt');
      for(const name of job.files)await checkedArtifact(job,name);
      const receipt=JSON.parse(await readFile(path.join(job.dir,'review',
       'EVIDENCE_RECEIPT_REVIEW_ONLY.json'),'utf8'));
      if(receipt.review_id!==job.id||receipt.request_sha256!==job.requestDigest)
       throw Error('receipt mismatch');
     }catch{
      // Preserve for manual review, but never expose a changed output as successful.
      job.error='RECOVERY_INTEGRITY_FAILED';job.files=[];job.summary=null;
      job.finished=Date.now();mark(job,'refused','recovery_integrity_failed');
     }
    }
   }
   // Unknown runs include completed pre-upgrade drafts with no receipt/index.
   // Preserve them for manual review; never infer permission to delete from absence.
   const tracked=new Set([...jobs.values()].map(j=>j.dir&&path.basename(j.dir)).filter(Boolean));
   for(const name of await readdir(base)){
    if(!RUN_NAME.test(name)||tracked.has(name))continue;
    const folder=path.join(base,name),info=await lstat(folder);
    if(!info.isDirectory())throw invalid('UNSAFE_REVIEW_WORKSPACE',409);
   }
   persist();
  }
  async function runReview(id,body,p){
  const job=jobs.get(id);
  try{
   assertNotCancelled(job);
   const parent=await mkdtemp(path.join(base,'run-'));
   job.dir=parent;
   assertNotCancelled(job);
   mark(job,'running','preparing_inputs');persist();
   await mkdir(path.join(parent,'in'),{mode:0o700});
   const input=path.join(parent,'in','INPUT.json');
   await writeFile(input,p.inputText,{mode:0o600});
   for(const [name,bytes] of p.uploaded){
    assertNotCancelled(job);
    await writeFile(path.join(parent,'in',name),bytes,{flag:'wx',mode:0o600});
   }
   const template=path.join(parent,'in','TEMPLATE_REVIEW.docx');
   if(p.uploaded.has('TEMPLATE_REVIEW.docx')||p.uploaded.has('INPUT.json'))
    throw invalid('RESERVED_INPUT_FILENAME');
   await writeFile(template,p.template,{flag:'wx',mode:0o600});
   let prices;
   if(p.pricing){prices=path.join(parent,'in','PRICES_UNAPPROVED.json');
    await writeFile(prices,JSON.stringify(p.pricing),{mode:0o600});}
   assertNotCancelled(job);
   const output=path.join(parent,'review');
   const args=[path.join(REPO,'scripts/suhail_tender_offline_pipeline.py'),
     '--input',input,'--template',template,'--form-type',body.form_type,'--output-dir',output,
     ...(prices?['--pricing',prices]:[])];
   mark(job,'running','running_offline_pipeline');
   await runCommand(python,args,{cwd:REPO,signal:job.abort.signal,marker:path.join(base,PIPELINE_MARKER)});
   assertNotCancelled(job);
   mark(job,'running','verifying_artifacts');
   const summary=JSON.parse(await readFile(path.join(output,'SUMMARY_REVIEW_ONLY.json'),'utf8'));
   const names=(await readdir(output)).filter(x=>RESULTS.has(x)).sort();
   if(!summary||typeof summary!=='object'||!summary.result||
      !names.includes('SUMMARY_REVIEW_ONLY.json')||
      names.includes('PART4_PRICE_PROPOSAL_DRAFT.docx')!==
       (summary.result==='word_draft_created_requires_human_review'))
    throw invalid('PIPELINE_RESULT_MISMATCH',422);
   const digests={},sizes={},artifacts=[];
   for(const name of names){
    const f=path.join(output,name),info=await lstat(f);
    if(!info.isFile()||info.size>30*1024*1024)throw invalid('INVALID_ARTIFACT',422);
    const bytes=await readFile(f);
    const item={name,sha256:sha256(bytes),bytes:bytes.byteLength};
    artifacts.push(item);digests[name]=item.sha256;sizes[name]=item.bytes;
   }
   const receipt={
    schema:'suhail_local_review_receipt_v1',review_only:true,
    request_id:job.requestId,request_sha256:job.requestDigest,
    // Generated by the local service. Does not attest official source authenticity.
    review_id:id,created_at:new Date().toISOString(),
    tender_id:p.config.tender.id,company_id:p.config.company.id,
    outcome:summary.result,printed:false,submitted:false,approved:false,
    sources:[...p.uploaded].map(([name,bytes])=>({name,sha256:sha256(bytes),bytes:bytes.length})),
    template_sha256:sha256(p.template),artifacts,
     handoff:p.handoff?{
      schema:p.handoff.schema,sha256:sha256(Buffer.from(JSON.stringify(p.handoff))),
      company_id:p.handoff.company_id,tender_id:p.handoff.tender.id,
      context_only:true,source_authenticity_verified:false
     }:null
   };
   const receiptName='EVIDENCE_RECEIPT_REVIEW_ONLY.json';
   const receiptBytes=Buffer.from(JSON.stringify(receipt,null,2)+'\n');
   await writeFile(path.join(output,receiptName),receiptBytes,{flag:'wx',mode:0o600});
   names.push(receiptName);digests[receiptName]=sha256(receiptBytes);sizes[receiptName]=receiptBytes.length;
   assertNotCancelled(job);
   job.summary=summary;job.files=names;job.digests=digests;job.sizes=sizes;
mark(job,'completed','review_ready');persist();
  }catch(e){
   if(fs.existsSync(path.join(base,PIPELINE_MARKER))){
    // A runner that did not confirm process-tree shutdown cannot release its slot
    // or scrub inputs while another process could still be writing them.
    job.error='PIPELINE_STOP_UNCONFIRMED';
    mark(job,'cancelling','manual_process_review_required');persist();return;
   }
   let cancelled=job.abort.signal.aborted;
   job.error=cancelled?'REVIEW_CANCELLED':
    (e.status===422?'PIPELINE_REFUSED_NEEDS_LOCAL_REVIEW':(e.status?e.message:'LOCAL_REVIEW_FAILED'));
   // Scrub partial confidential source files before reporting terminal state.
   job.files=[];job.summary=null;job.digests={};job.sizes={};
   if(job.dir){
    try{await rm(job.dir,{recursive:true,force:true});job.dir=null;}
    catch{job.error='LOCAL_CLEANUP_FAILED';}
   }
   cancelled=job.abort.signal.aborted;
   if(cancelled&&job.error!=='LOCAL_CLEANUP_FAILED')job.error='REVIEW_CANCELLED';
mark(job,cancelled?'cancelled':'refused',cancelled?'stopped_by_user':'review_failed');persist();
}finally{job.finished=Date.now();persist();}
 }
   async function formatDocument(body){
    let work;
    try{
     if(!body||typeof body!=='object'||Array.isArray(body))throw invalid('INVALID_FORMAT_REQUEST');
     let effectiveSettings=body.settings;
     if(body.recipe_id!==undefined){
      if(body.settings!==undefined)throw invalid('RECIPE_SETTINGS_CONFLICT',422);
      try{effectiveSettings=getApprovedFormattingRecipe(body.recipe_id);}
      catch{throw invalid('UNAPPROVED_RECIPE',422);}
     }
     if(!safeFilename(body.name)||!/\.(docx|pdf)$/i.test(body.name)||
        !effectiveSettings||typeof effectiveSettings!=='object'||
        !['Arial','Tahoma','Traditional Arabic','Amiri','Noto Naskh Arabic','DejaVu Sans'].includes(effectiveSettings.font)||
        !Number.isFinite(effectiveSettings.size)||effectiveSettings.size<12||effectiveSettings.size>24||
        !Number.isFinite(effectiveSettings.spacing)||effectiveSettings.spacing<1.1||effectiveSettings.spacing>2||
        typeof effectiveSettings.break_colon!=='boolean'||
        !['preserve','structured',undefined].includes(effectiveSettings.headings))
       throw invalid('INVALID_FORMAT_REQUEST');
     const rewrite=body.rewrite??null;
     if(rewrite!==null && (typeof rewrite!=='object'||Array.isArray(rewrite)||
        typeof rewrite.source!=='string'||typeof rewrite.replacement!=='string'||
        rewrite.source.length<6||rewrite.source.length>2500||
        rewrite.replacement.length<1||rewrite.replacement.length>3000||
        body.approve_rewrite!==true))
       throw invalid('REWRITE_NEEDS_EXPLICIT_APPROVAL',422);
     const source=decode64(body.base64,8*1024*1024);
     const ext=path.extname(body.name).toLowerCase();
     if(rewrite!==null&&ext!=='.docx')throw invalid('REWRITE_DOCX_ONLY',422);
     if((ext==='.pdf'&&!source.subarray(0,5).equals(Buffer.from('%PDF-')))||
        (ext==='.docx'&&!source.subarray(0,2).equals(Buffer.from('PK'))))
       throw invalid('INVALID_DOCUMENT_SIGNATURE');
     work=await mkdtemp(path.join(os.tmpdir(),'suhail-document-style-'));
     const input=path.join(work,'source'+ext);
     await writeFile(input,source,{mode:0o600});
     const python=process.env.SUHAIL_PYTHON||'python';
     const output=await new Promise((resolve,reject)=>{
      execFile(python,[path.join(REPO,'scripts/suhail_document_style.py'),
       '--input',input,'--output-dir',work,'--settings',JSON.stringify(effectiveSettings),
       ...(rewrite?['--rewrite',JSON.stringify(rewrite)]:[])],
       {cwd:REPO,timeout:90000,maxBuffer:65536,windowsHide:true},
       (error,stdout)=>{
        let result;
        try{result=JSON.parse(stdout.trim());}catch{reject(invalid('DOCUMENT_FORMAT_FAILED',422));return;}
        if(error||!result.success){reject(invalid(result.error||'DOCUMENT_FORMAT_FAILED',422));return;}
        resolve(result);
       });
     });
     const files=[];
     for(const name of [output.docx,output.pdf].filter(Boolean)){
      if(!['SUHAIL_FORMATTED_EDITABLE.docx','SUHAIL_FORMATTED_EDITABLE.pdf','SUHAIL_ENLARGED_LAYOUT.pdf'].includes(name))
       throw invalid('INVALID_FORMAT_OUTPUT',422);
      const filePath=path.join(work,name),stat=await lstat(filePath);
      if(!stat.isFile()||stat.size>12*1024*1024)throw invalid('FORMAT_OUTPUT_TOO_LARGE',422);
      const bytes=await readFile(filePath);
      files.push({name,base64:bytes.toString('base64'),sha256:sha256(bytes),bytes:bytes.length});
     }
     return {success:true,files,warnings:output.warnings,
      counts:output.counts,ai_calls:0,recipe_id:body.recipe_id??null};
    }finally{
     if(work)await rm(work,{recursive:true,force:true});
    }
   }
   async function officePreflight(){
    const code=[
     'import json,shutil,importlib.util',
     'names={n:bool(importlib.util.find_spec(n)) for n in ("docx","openpyxl","fitz")}',
     'print(json.dumps({"modules":names,"pdf_converter":bool(shutil.which("soffice") or shutil.which("libreoffice"))}))'
    ].join(';');
    try{
     const raw=await new Promise((resolve,reject)=>execFile(python,['-c',code],
      {cwd:REPO,timeout:8500,maxBuffer:4096,windowsHide:true},
      (err,stdout)=>err?reject(err):resolve(stdout)));
     const result=JSON.parse(raw.trim());
     return {available:true,review_ready:!!(result.modules?.docx&&result.modules?.openpyxl),
      formatter_ready:!!result.modules?.docx,pdf_preview_available:!!result.pdf_converter,
      revision_pdf_preview_available:!!(result.pdf_converter&&result.modules?.fitz),
      details:result.modules,scope:'local_tools_only',
      note:'Printer, Cloudflare and live tender sources are NOT checked.'};
    }catch{
     return {available:false,review_ready:false,formatter_ready:false,pdf_preview_available:false,
      revision_pdf_preview_available:false,
      scope:'local_tools_only',error:'PYTHON_DEPENDENCIES_UNAVAILABLE'};
    }
   }
 async function handler(req,res){
  try{
   const address=server.address(),expectedHost=`127.0.0.1:${address.port}`;
   if(req.headers.host!==expectedHost)return json(res,403,{error:'HOST_REFUSED'});
   const url=new URL(req.url,'http://'+expectedHost);
   const origin=req.headers.origin;
   const siteRequest=Boolean(siteOrigin && origin===siteOrigin && remotePaths.has(url.pathname));
   if(siteRequest){
    res.setHeader('access-control-allow-origin',siteOrigin);
    res.setHeader('vary','Origin');
    res.setHeader('cross-origin-resource-policy','cross-origin');
    res.setHeader('access-control-allow-private-network','true');
   }
   if(req.method==='OPTIONS'){
    if(!siteRequest)return json(res,403,{error:'LOCAL_ORIGIN_REQUIRED'});
    res.writeHead(204,{
     'access-control-allow-methods':'GET, POST, OPTIONS',
     'access-control-allow-headers':'Content-Type, X-Suhail-Local-Token',
     'access-control-max-age':'600','cache-control':'no-store'
    });res.end();return;
   }
   // Do not allow a remote origin to invoke unrelated local review, printer or delete APIs.
   if(siteOrigin && origin===siteOrigin && !siteRequest)
    return json(res,403,{error:'SITE_SCOPE_REFUSED'});
   if(url.pathname==='/'&&req.method==='GET'){
    const html=await readFile(path.join(ASSETS,'index.html'));
    return send(res,200,html,'text/html; charset=utf-8',{'content-security-policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none';"});
   }
   if(url.pathname==='/finish-core.mjs'&&req.method==='GET')
    return send(res,200,await readFile(path.join(ASSETS,'finish-core.mjs')),'application/javascript; charset=utf-8');
   if(url.pathname==='/studio-bridge.mjs'&&req.method==='GET')
    return send(res,200,await readFile(path.join(ASSETS,'studio-bridge.mjs')),'application/javascript; charset=utf-8');
   if(url.pathname==='/studio-config.mjs'&&req.method==='GET'){
    const origin=String(process.env.SUHAIL_STUDIO_SITE_ORIGIN||'');
    const valid=/^https:\/\/[a-z0-9.-]+(?::[0-9]{2,5})?$/.test(origin) ||
       /^http:\/\/127\.0\.0\.1(?::[0-9]{2,5})?$/.test(origin);
    // Use an explicit origin. Default is OFF, no wide-open CORS permission.
    return send(res,200,`export const trustedSiteOrigin=${JSON.stringify(valid?origin:'')};`,
       'application/javascript; charset=utf-8');
   }
   if(url.pathname==='/vault-ui.mjs'&&req.method==='GET')
    return send(res,200,await readFile(path.join(ASSETS,'vault-ui.mjs')),'application/javascript; charset=utf-8');
   if(url.pathname==='/studio.js'&&req.method==='GET')
    return send(res,200,await readFile(path.join(ASSETS,'studio.js')),'application/javascript; charset=utf-8');
   if(url.pathname==='/voice-readonly.mjs'&&req.method==='GET')
    return send(res,200,await readFile(path.join(ASSETS,'voice-readonly.mjs')),'application/javascript; charset=utf-8');
   if(url.pathname==='/style.css'&&req.method==='GET')
    return send(res,200,await readFile(path.join(ASSETS,'style.css')),'text/css; charset=utf-8');
   if(url.pathname==='/favicon.ico')return send(res,404,'');
   const auth=String(req.headers['x-suhail-local-token']??'');
   if(auth.length!==token.length||!timingSafeEqual(Buffer.from(auth),Buffer.from(token)))
    return json(res,401,{error:'LOCAL_TOKEN_REQUIRED'});
   if(req.method!=='GET'&&origin!=='http://'+expectedHost&&!siteRequest)
    return json(res,403,{error:'LOCAL_ORIGIN_REQUIRED'});
   if(url.pathname==='/api/documents/capabilities'&&req.method==='GET'){
    if(siteRequest||!origin||origin==='http://'+expectedHost)
     return json(res,200,{format:true,word:true,pdf:true,
       ai_configured:!!aiKey&&aiMaxCalls>0,local_only:true,ai_suggest_only:true,version:'finish-file-r12'});
    return json(res,403,{error:'LOCAL_ORIGIN_REQUIRED'});
   }
   if(url.pathname==='/api/documents/ai/suggest'&&req.method==='POST'){
    if(aiBusy)return json(res,429,{error:'AI_REQUEST_BUSY'});
    const body=await readJson(req);
    if(!body||Object.keys(body).sort().join(',')!=='consent,purpose,text'||
       body.consent!=='I_APPROVE_PAID_AI_REQUEST'||body.purpose!=='wording_only'||
       typeof body.text!=='string'||body.text.length<20||body.text.length>1800)
      return json(res,422,{error:'AI_CONSENT_OR_TEXT_REQUIRED'});
    if(!aiKey||aiMaxCalls===0)return json(res,503,{error:'AI_NOT_CONFIGURED'});
    if(aiUses>=aiMaxCalls)return json(res,429,{error:'AI_RUN_SAFETY_LIMIT'});
    aiBusy=true;aiUses++;
    try{
     let response;
     try{
      response=await aiFetch('https://api.anthropic.com/v1/messages',{
       method:'POST',signal:AbortSignal.timeout(25000),
       headers:{'content-type':'application/json','x-api-key':aiKey,'anthropic-version':'2023-06-01'},
       body:JSON.stringify({model:aiModel,max_tokens:750,temperature:0,
        system:'You are an Arabic business-letter language editor. Improve wording only. Do not invent or change names, dates, numbers, prices, promises, legal status, or factual claims. Return only suggested text. The user must review before accepting.',
        messages:[{role:'user',content:body.text}]})
      });
     }catch{throw invalid('AI_PROVIDER_UNAVAILABLE',502);}
     if(!response.ok)throw invalid('AI_PROVIDER_REJECTED',502);
     let data;try{data=await response.json();}catch{throw invalid('AI_BAD_RESPONSE',502);}
     const suggestion=(data.content||[]).filter(c=>c.type==='text').map(c=>c.text).join('\n').trim();
     if(!suggestion||suggestion.length>3000)throw invalid('AI_BAD_RESPONSE',502);
     return json(res,200,{suggestion,requires_human_approval:true,
       usage:{input_tokens:data.usage?.input_tokens??null,output_tokens:data.usage?.output_tokens??null},
       warning:'VERIFY_FACTS_AND_LEGAL_MEANING'});
    }finally{aiBusy=false;}
   }
   // R16 commands are local-only. Staging origin cannot execute these endpoints.
   if(url.pathname==='/api/commands/plan'&&req.method==='POST')
    return json(res,200,commands.plan(await readJson(req)));
   if(url.pathname==='/api/commands/execute'&&req.method==='POST'){
    if([...jobs.values()].some(j=>ACTIVE_STATES.has(j.state)))
     return json(res,429,{error:'REVIEW_ALREADY_RUNNING'});
    return json(res,202,await commands.execute(await readJson(req)));
   }
   if(url.pathname==='/api/commands/jobs'&&req.method==='GET')
    return json(res,200,commands.list());
   const commandJob=/^\/api\/commands\/jobs\/([a-f0-9-]{36})$/.exec(url.pathname);
   if(commandJob&&req.method==='GET')
    return json(res,200,commands.get(commandJob[1]));
   const commandWord=/^\/api\/commands\/jobs\/([a-f0-9-]{36})\/word$/.exec(url.pathname);
   if(commandWord&&req.method==='GET'){
    const bytes=await commands.word(commandWord[1]);
    return send(res,200,bytes,'application/vnd.openxmlformats-officedocument.wordprocessingml.document',{
     'content-disposition':'attachment; filename="LETTER_DRAFT_REVIEW_ONLY.docx"',
     'x-suhail-sha256':sha256(bytes)});
   }
   const commandFormat=/^\/api\/commands\/jobs\/([a-f0-9-]{36})\/format$/.exec(url.pathname);
   if(commandFormat&&req.method==='POST'){
    const body=await readJson(req);
    if(!body||Object.keys(body).sort().join(',')!=='recipe_id')
     throw invalid('RECIPE_REQUIRED',422);
    const source=await commands.word(commandFormat[1]);
    if(formatBusy)return json(res,429,{error:'DOCUMENT_FORMAT_BUSY'});
    formatBusy=true;
    try{
     const result=await formatDocument({name:'LETTER_DRAFT.docx',
      base64:source.toString('base64'),recipe_id:body.recipe_id});
     return json(res,200,{...result,source_command_id:commandFormat[1],
      review_only:true,approved:false,printed:false,submitted:false});
    }finally{formatBusy=false;}
   }
   // R17: local-only, token-protected immutable document history.
   // These endpoints are NOT exposed to the remote site allowlist.
   if(url.pathname==='/api/office/vault'&&req.method==='GET')
    return json(res,200,await vault.all());
   if(url.pathname==='/api/office/vault'&&req.method==='POST')
    return json(res,201,await vault.create(await readJson(req),{commandWord:id=>commands.word(id)}));
   const vaultDoc=/^\/api\/office\/vault\/([a-f0-9-]{36})$/.exec(url.pathname);
   if(vaultDoc&&req.method==='GET')
    return json(res,200,await vault.get(vaultDoc[1]));
   const vaultRevision=/^\/api\/office\/vault\/([a-f0-9-]{36})\/revisions$/.exec(url.pathname);
   if(vaultRevision&&req.method==='POST')
    return json(res,201,await vault.revision(vaultRevision[1],await readJson(req)));
   const vaultWord=/^\/api\/office\/vault\/([a-f0-9-]{36})\/versions\/([0-6])\/word$/.exec(url.pathname);
   if(vaultWord&&req.method==='GET'){
    const {bytes}=await vault.word(vaultWord[1],Number(vaultWord[2]));
    return send(res,200,bytes,'application/vnd.openxmlformats-officedocument.wordprocessingml.document',{
     'content-disposition':`attachment; filename="SUHAIL_REVIEW_VERSION_${vaultWord[2]}.docx"`,
     'x-suhail-sha256':sha256(bytes)});
   }
   const vaultPreview=/^\/api\/office\/vault\/([a-f0-9-]{36})\/versions\/([0-6])\/preview$/.exec(url.pathname);
   if(vaultPreview&&req.method==='GET'){
    const {bytes}=await vault.preview(vaultPreview[1],Number(vaultPreview[2]));
    return send(res,200,bytes,'application/pdf',{
     'content-disposition':`inline; filename="SUHAIL_REVIEW_VERSION_${vaultPreview[2]}.pdf"`,
     'x-suhail-sha256':sha256(bytes)});
   }
   if(url.pathname==='/api/office/preflight'&&req.method==='GET'){
    if(origin&&origin!=='http://'+expectedHost)return json(res,403,{error:'LOCAL_ORIGIN_REQUIRED'});
    return json(res,200,await officePreflight());
   }
   if(url.pathname==='/api/documents/format'&&req.method==='POST'){
    if(formatBusy)return json(res,429,{error:'DOCUMENT_FORMAT_BUSY'});
    formatBusy=true;
    try{return json(res,200,await formatDocument(await readJson(req)));}
    finally{formatBusy=false;}
   }
   // One-click handoff. Use ONLY the verified, completed review draft: never trust an
   // arbitrary filename supplied by a caller. No approved/public/print action.
   const directFormat=/^\/api\/reviews\/([a-f0-9-]{36})\/format$/.exec(url.pathname);
   if(directFormat&&req.method==='POST'){
    if(formatBusy)return json(res,429,{error:'DOCUMENT_FORMAT_BUSY'});
    const job=jobs.get(directFormat[1]);
    if(!job||job.state!=='completed'||!job.files.includes('PART4_PRICE_PROPOSAL_DRAFT.docx'))
     return json(res,404,{error:'REVIEW_DRAFT_NOT_READY'});
    const body=await readJson(req);
    if(!body||typeof body!=='object'||Array.isArray(body)||
       Object.keys(body).some(key=>!['recipe_id'].includes(key)))
     throw invalid('RECIPE_REQUIRED',422);
    if(!body.recipe_id)throw invalid('RECIPE_REQUIRED',422);
    // Verify SHA-256 and length AFTER authorization, immediately before formatting.
    const source=await checkedArtifact(job,'PART4_PRICE_PROPOSAL_DRAFT.docx');
    if(source.length>8*1024*1024)throw invalid('FORMAT_SOURCE_TOO_LARGE',413);
    // A concurrent formatter can acquire the slot during the integrity read.
    if(formatBusy)return json(res,429,{error:'DOCUMENT_FORMAT_BUSY'});
    formatBusy=true;
    try{
     const result=await formatDocument({name:'TENDER_DRAFT.docx',base64:source.toString('base64'),
      recipe_id:body.recipe_id});
     return json(res,200,{...result,source_review_id:job.id,
      source_sha256:job.digests['PART4_PRICE_PROPOSAL_DRAFT.docx'],
      review_only:true,approved:false,printed:false,submitted:false});
    }finally{formatBusy=false;}
   }
   if(url.pathname==='/api/reviews'&&req.method==='POST'){
    if(commands.isBusy())return json(res,429,{error:'COMMAND_ALREADY_RUNNING'});
    const keyHeader=req.headers['x-suhail-request-id'];
    if(keyHeader!==undefined&&(typeof keyHeader!=='string'||!REQUEST_ID.test(keyHeader)))
      return json(res,400,{error:'INVALID_REQUEST_ID'});
    const key=keyHeader?.toLowerCase()??null;
    const body=await readJson(req);
    const digest=requestDigest(body);
    // Retry always wins over the single-worker occupancy check, even while running.
    // No second child process is spawned for the same authenticated request key.
    const previous=key?requests.get(key):null;
    if(previous){
     if(previous.digest!==digest)return json(res,409,{error:'REQUEST_ID_CONFLICT'});
     const job=jobs.get(previous.id);
     if(job)return json(res,200,{id:job.id,state:job.state,replayed:true});
     requests.delete(key);
    }
    if([...jobs.values()].some(j=>ACTIVE_STATES.has(j.state)))
      return json(res,429,{error:'REVIEW_ALREADY_RUNNING'});
    if(jobs.size>=10)return json(res,429,{error:'REVIEW_SESSION_LIMIT'});
    const payload=validate(body);
    // A second request can pass the initial guard while this request still streams.
    // Reserve synchronously after the last await, with no path to concurrent duplicate jobs.
    if(key&&requests.has(key)){
     const entry=requests.get(key);
     if(entry.digest!==digest)return json(res,409,{error:'REQUEST_ID_CONFLICT'});
     const job=jobs.get(entry.id);
     if(job)return json(res,200,{id:job.id,state:job.state,replayed:true});
    }
    if(commands.isBusy())return json(res,429,{error:'COMMAND_ALREADY_RUNNING'});
    if([...jobs.values()].some(j=>ACTIVE_STATES.has(j.state)))
      return json(res,429,{error:'REVIEW_ALREADY_RUNNING'});
    if(jobs.size>=10)return json(res,429,{error:'REVIEW_SESSION_LIMIT'});
    const id=randomUUID(),requestId=key??randomUUID(),job={id,state:'queued',phase:'waiting',created:Date.now(),
     requestId,requestDigest:digest,
     abort:new AbortController(),events:[{state:'queued',phase:'waiting',at:Date.now()}]};
jobs.set(id,job);
     if(key)requests.set(key,{id,digest});
     try{persist();}catch(e){jobs.delete(id);if(key)requests.delete(key);throw e;}
     job.task=runReview(id,body,payload);
    return json(res,202,{id,state:'queued',replayed:false});
   }
   if(url.pathname==='/api/reviews'&&req.method==='GET')
    return json(res,200,{items:[...jobs.values()].map(({id,state,phase,created,finished})=>({id,state,phase,created,finished}))});
   const get=/^\/api\/reviews\/([a-f0-9-]{36})$/.exec(url.pathname);
   if(get&&req.method==='GET'){
    const job=jobs.get(get[1]);if(!job)return json(res,404,{error:'NOT_FOUND'});
    return json(res,200,{id:job.id,state:job.state,summary:job.summary??null,
      files:job.files??[],error:job.error??null,phase:job.phase,events:job.events,
      created:job.created,finished:job.finished??null,request_id:job.requestId});
   }
   const cancel=/^\/api\/reviews\/([a-f0-9-]{36})\/cancel$/.exec(url.pathname);
   if(cancel&&req.method==='POST'){
    const job=jobs.get(cancel[1]);if(!job)return json(res,404,{error:'NOT_FOUND'});
    if(!['queued','running'].includes(job.state))
     return json(res,409,{error:'REVIEW_NOT_CANCELLABLE'});
    // A cancelling job continues to occupy the single-worker slot until process exit.
mark(job,'cancelling','stopping_pipeline');job.abort.abort();persist();
    return json(res,202,{id:job.id,state:'cancelling'});
   }
   const verify=/^\/api\/reviews\/([a-f0-9-]{36})\/verify$/.exec(url.pathname);
   if(verify&&req.method==='GET'){
    const job=jobs.get(verify[1]);if(!job||job.state!=='completed')
     return json(res,404,{error:'REVIEW_NOT_READY'});
    const altered=[];
    for(const name of job.files)try{await checkedArtifact(job,name);}
     catch{altered.push(name);}
    return json(res,200,{verified:altered.length===0,checked:job.files.length,altered});
   }
   // Export a bounded, local-only result manifest (NOT a device command or issuer signature).
   // All artifact hashes are reverified immediately before publishing the manifest.
   const exportRun=/^\/api\/reviews\/([a-f0-9-]{36})\/manifest$/.exec(url.pathname);
   if(exportRun&&req.method==='GET'){
    const job=jobs.get(exportRun[1]);
    if(!job||job.state!=='completed')return json(res,404,{error:'REVIEW_NOT_READY'});
    for(const name of job.files)await checkedArtifact(job,name);
    const receipt=JSON.parse(await readFile(path.join(job.dir,'review',
     'EVIDENCE_RECEIPT_REVIEW_ONLY.json'),'utf8'));
    if(receipt.review_id!==job.id||receipt.request_sha256!==job.requestDigest)
     throw invalid('ARTIFACT_INTEGRITY_FAILED',409);
    return json(res,200,{
     schema:'suhail_review_workflow_manifest_v1',review_only:true,
     authority:'local_unverified_review_only',source_authenticity_verified:false,
     approved:false,printed:false,submitted:false,remote_execution_allowed:false,
     job_id:job.id,request_id:job.requestId,request_sha256:job.requestDigest,
     state:job.state,created_at:new Date(job.created).toISOString(),
     completed_at:new Date(job.finished??Date.now()).toISOString(),
     company_id:receipt.company_id,tender_id:receipt.tender_id,
     outcome:receipt.outcome,artifacts:receipt.artifacts,
     evidence_receipt_sha256:job.digests['EVIDENCE_RECEIPT_REVIEW_ONLY.json'],
     events:job.events.map(e=>({state:e.state,phase:e.phase,at:new Date(e.at).toISOString()}))
    });
   }
   if(get&&req.method==='DELETE'){
    const job=jobs.get(get[1]);if(!job)return json(res,404,{error:'NOT_FOUND'});
    if(ACTIVE_STATES.has(job.state))return json(res,409,{error:'REVIEW_RUNNING'});
    if(job.dir)await rm(job.dir,{recursive:true,force:true});
    jobs.delete(job.id);
    // Forget the request key only after deleting the associated review and its files.
if(requests.get(job.requestId)?.id===job.id)requests.delete(job.requestId);
     persist();
     return json(res,200,{deleted:true});
   }
   const file=/^\/api\/reviews\/([a-f0-9-]{36})\/files\/([A-Za-z0-9_.]+)$/.exec(url.pathname);
   if(file&&req.method==='GET'){
    const job=jobs.get(file[1]),filename=file[2];
    if(!job||job.state!=='completed'||!job.files.includes(filename)||!RESULTS.has(filename))
     return json(res,404,{error:'FILE_NOT_FOUND'});
    const bytes=await checkedArtifact(job,filename);
    const hash=job.digests[filename];
    return send(res,200,bytes,filename.endsWith('.docx')?
       'application/vnd.openxmlformats-officedocument.wordprocessingml.document':'application/json; charset=utf-8',
       {'content-disposition':`attachment; filename="${filename}"`,'x-suhail-sha256':hash});
   }
   return json(res,404,{error:'NOT_FOUND'});
  }catch(e){return json(res,e.status||500,{error:e.status?e.message:'STUDIO_INTERNAL_ERROR'});}
 }
 server=http.createServer((req,res)=>{void handler(req,res);});
 return {
  token,server,
   async start(){
    base=workspace?path.resolve(workspace):await mkdtemp(path.join(os.tmpdir(),'suhail-review-studio-'));
    createdBase=!workspace;
    if(workspace)await mkdir(base,{recursive:true,mode:0o700});
    if(!(await lstat(base)).isDirectory())throw invalid('UNSAFE_REVIEW_WORKSPACE',409);
    lock();
    try{
     if(fs.existsSync(path.join(base,PIPELINE_MARKER)))
      throw invalid('STUDIO_PIPELINE_NEEDS_RECONCILIATION',409);
     await recover();
     await commands.recover(base);
      await vault.init(base);
     await new Promise((resolve,reject)=>server.once('error',reject).listen(port,'127.0.0.1',resolve));
    }catch(e){unlock();throw e;}
    return {port:server.address().port,token,workspace:base};
   },
   async close({deleteWorkspace=false}={}){
    for(const job of jobs.values())if(ACTIVE_STATES.has(job.state))job.abort.abort();
    await Promise.allSettled([...jobs.values()].map(job=>job.task).filter(Boolean));
    await commands.close();
    try{await new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()));}
    finally{unlock();}
    if(deleteWorkspace&&createdBase)await rm(base,{recursive:true,force:true});
   }
 };
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const studio=createStudioServer({port:Number(process.env.SUHAIL_STUDIO_PORT||8765),
  workspace:process.env.SUHAIL_STUDIO_DATA||undefined});
 try{
  const running=await studio.start();
  console.log('\nسُهيل — مرسم مراجعة المناقصات المحلي');
  console.log(`افتح: http://127.0.0.1:${running.port}/#token=${running.token}`);
  console.log('المعالجة محلية فقط. لا إرسال ولا طباعة ولا موافقة رسمية.');
  if(process.env.SUHAIL_SITE_ORIGIN)
   console.log('يمكن الاقتران بالموقع المحدد فقط: '+process.env.SUHAIL_SITE_ORIGIN);
  console.log('المجلد المحلي: '+running.workspace);
  console.log('لإنهاء الخدمة Ctrl+C. احذف الملفات من واجهة المراجعات عندما تنتهي.');
 }catch(e){console.error('تعذر تشغيل خادم المراجعة المحلي:',e.code||e.message);process.exitCode=1;}
}
