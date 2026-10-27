// Opt-in remote review workflow. No AI, official approval, or physical printing.
import {sha256} from '../aqsa-executor/crypto.mjs';
import {ApiError} from '../aqsa-executor/validation.mjs';
import {validateReviewFile} from './review-files.mjs';
import {reviewHtml,reviewJs} from './review-console.mjs';
const P='/api/aqsa/v1/r19/reviews',D='/api/aqsa/v1/r19/device/';
const HASH=/^[a-f0-9]{64}$/,UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const MAX=8*1024*1024,TOTAL=25*1024*1024;
const fail=(code,status=422)=>{throw new ApiError(code,status)};
const json=(v,status=200)=>Response.json(v,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
async function read(req,max){
 const reader=req.body?.getReader();if(!reader)fail('EMPTY_BODY');let size=0;const parts=[];
 for(;;){const x=await reader.read();if(x.done)break;size+=x.value.length;if(size>max){await reader.cancel();fail('PAYLOAD_TOO_LARGE',413)}parts.push(x.value)}
 const out=new Uint8Array(size);let at=0;for(const x of parts){out.set(x,at);at+=x.length}return out;
}
const decode=b=>{try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b))}catch{fail('INVALID_JSON')}};
const body=async(req,max=16384)=>decode(await read(req,max));
const strict=(v,keys)=>{if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))fail('UNKNOWN_FIELD')};
const view=j=>({...j,inputs:j.inputs.map(({key,...x})=>x),versions:j.versions.map(v=>({...v,files:v.files.map(({key,...f})=>f)})),lease:j.lease?{device:j.lease.device,until:j.lease.until}:null});
export class ReviewStore{
 constructor(db){this.db=db}
 async create(j){await this.db.prepare('INSERT INTO suhail_review_jobs (id,company_id,request_id,revision,state,body,created_at,updated_at) SELECT ?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM suhail_review_jobs WHERE company_id=?)<200 ON CONFLICT(company_id,request_id) DO NOTHING').bind(j.id,j.companyId,j.requestId,0,j.state,JSON.stringify(j),j.created,j.updated,j.companyId).run();return this.byRequest(j.companyId,j.requestId)}
 async byRequest(company,request){const r=await this.db.prepare('SELECT body FROM suhail_review_jobs WHERE company_id=? AND request_id=?').bind(company,request).first();return r?JSON.parse(r.body):null}
 async get(id,company){const r=await this.db.prepare('SELECT body FROM suhail_review_jobs WHERE id=? AND company_id=?').bind(id,company).first();return r?JSON.parse(r.body):null}
 async save(j,expected,lease=null){const sql='UPDATE suhail_review_jobs SET revision=?,state=?,body=?,updated_at=? WHERE id=? AND company_id=? AND revision=?'+(lease?" AND state=? AND json_extract(body,'$.lease.device')=? AND json_extract(body,'$.lease.hash')=? AND json_extract(body,'$.lease.until')>=?":'');const params=[j.revision,j.state,JSON.stringify(j),j.updated,j.id,j.companyId,expected,...(lease?[lease.state,lease.device,lease.hash,j.updated]:[])];const r=await this.db.prepare(sql).bind(...params).run();return r.meta?.changes===1}
 async pending(company,role,device,at){const filter=role==='review'?"(state IN ('queued','revision_queued') OR (state='review_leased' AND json_extract(body,'$.lease.until')<?))":"((state='approved_for_review_handoff' AND json_extract(body,'$.handoff.device')=?) OR (state='printer_leased' AND json_extract(body,'$.lease.until')<?))";const params=role==='review'?[company,at]:[company,device,at];const r=await this.db.prepare('SELECT body FROM suhail_review_jobs WHERE company_id=? AND '+filter+' ORDER BY created_at,id LIMIT 50').bind(...params).all();return (r.results||[]).map(x=>JSON.parse(x.body))}
}
export class ReviewWorkflow{
 constructor({store,bucket,now=()=>Math.floor(Date.now()/1000),devices={}}){Object.assign(this,{store,bucket,now,devices})}
 async save(j,expected,event,actor,lease=null){if(j.events.length>=200)fail('REVIEW_EVENT_LIMIT',429);j.revision=expected+1;j.updated=this.now();j.events.push({event,actor,at:j.updated,revision:j.revision});if(!await this.store.save(j,expected,lease))fail('VERSION_CONFLICT',409);return j}
 async checked(key,hash,size){const object=await this.bucket.get(key);if(!object)fail('FILE_MISSING',409);const b=new Uint8Array(await object.arrayBuffer());if(b.length!==size||await sha256(b)!==hash)fail('ARTIFACT_MISMATCH',409);return b}
 async fetch(req,{human,signed}){
  const url=new URL(req.url),path=url.pathname,method=req.method;
  if(!path.startsWith(P)&&!path.startsWith(D+'review-'))return null;
  if(url.search)fail('QUERY_NOT_ALLOWED');
  if(path.startsWith(D+'review-'))return this.device(req,path,signed);
  const who=await human(req,method!=='GET');
  if((path===P+'/console'||path===P+'/console.js')&&method==='GET')return new Response(path.endsWith('.js')?reviewJs:reviewHtml,{headers:{'content-type':path.endsWith('.js')?'text/javascript; charset=utf-8':'text/html; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'",'referrer-policy':'no-referrer'}});
  if(path===P&&method==='POST'){
   const data=await body(req);strict(data,['request_id','files','form_type']);
   if(!['works_boq','goods_supply'].includes(data.form_type))fail('INVALID_FORM_TYPE');
   if(!UUID.test(data.request_id||'')||!Array.isArray(data.files)||data.files.length<3||data.files.length>22)fail('INVALID_REVIEW_REQUEST');
   let total=0;const names=new Set();
   for(const f of data.files){strict(f,['name','sha256','size','role']);if(!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/.test(f.name||'')||names.has(f.name)||!HASH.test(f.sha256||'')||!Number.isSafeInteger(f.size)||f.size<1||f.size>MAX||!['input','template','source'].includes(f.role))fail('INVALID_MANIFEST');names.add(f.name);total+=f.size;
    if(f.role==='input'&&!f.name.endsWith('.json')||f.role==='template'&&!f.name.endsWith('.docx')||f.role==='source'&&!/\.(pdf|docx|xlsx)$/.test(f.name))fail('INVALID_MANIFEST');}
   if(total>TOTAL||data.files.filter(f=>f.role==='input').length!==1||data.files.filter(f=>f.role==='template').length!==1||!data.files.some(f=>f.role==='source'))fail('INVALID_MANIFEST');
   const fingerprint=await sha256(JSON.stringify({files:data.files,form:data.form_type}));const at=this.now();
   const j=await this.store.create({id:crypto.randomUUID(),companyId:who.companyId,requestId:data.request_id,createdBy:who.userId,formType:data.form_type,state:'uploading',revision:0,created:at,updated:at,manifestSha:fingerprint,inputs:data.files.map(f=>({...f,key:null})),versions:[],events:[],lease:null,documentApproval:null,handoff:null,printAuthorization:null});
   if(!j)fail('COMPANY_REVIEW_LIMIT',429);if(j.manifestSha!==fingerprint)fail('IDEMPOTENCY_CONFLICT',409);return json(view(j),202);
  }
  const match=path.slice(P.length).match(/^\/([a-f0-9-]{36})(?:\/(.+))?$/i);if(!match)fail('NOT_FOUND',404);
  let j=await this.store.get(match[1],who.companyId);if(!j)fail('NOT_FOUND',404);const action=match[2]||'';
  if(!action&&method==='GET')return json(view(j));
  const file=action.match(/^inputs\/([A-Za-z0-9_.-]+)$/);
  if(file&&method==='PUT'){
   if(j.state!=='uploading')fail('INVALID_STATE',409);const f=j.inputs.find(x=>x.name===file[1]);if(!f)fail('NOT_FOUND',404);
   const b=await read(req,f.size);validateReviewFile(b,f.name);if(b.length!==f.size||await sha256(b)!==f.sha256)fail('INPUT_HASH_MISMATCH',409);
   if(f.key){await this.checked(f.key,f.sha256,f.size);return json(view(j));}
   const key=`reviews/${j.companyId}/${j.id}/inputs/${f.sha256}/${f.name}`;await this.bucket.put(key,b);f.key=key;
   await this.save(j,j.revision,'input_uploaded',who.userId);return json(view(j));
  }
  if(action==='start'&&method==='POST'){
   if(j.state!=='uploading')fail('INVALID_STATE',409);
   for(const f of j.inputs){if(!f.key)fail('INPUTS_INCOMPLETE',409);await this.checked(f.key,f.sha256,f.size)}
   const input=j.inputs.find(f=>f.role==='input'),data=decode(await this.checked(input.key,input.sha256,input.size));
   if(data.tender?.company_id!==j.companyId||!Array.isArray(data.source_files))fail('INPUT_COMPANY_OR_SOURCES_MISMATCH',409);
   const sources=j.inputs.filter(f=>f.role==='source');if(new Set(data.source_files.map(s=>s.path)).size!==data.source_files.length||sources.length!==data.source_files.length||data.source_files.some(s=>!sources.some(f=>f.name===s.path&&f.sha256===s.expected_sha256)))fail('INPUT_SOURCE_MANIFEST_MISMATCH',409);
   j.state='queued';await this.save(j,j.revision,'queued_for_local_review',who.userId);return json(view(j),202);
  }
  const download=action.match(/^versions\/(\d+)\/([A-Za-z0-9_.-]+)$/);
  const preview=action.match(/^preview\/(\d+)$/);
  if(preview&&method==='GET'){
   const v=j.versions[Number(preview[1])],f=v?.files.find(f=>f.name.endsWith('.pdf'));
   if(!f||!v.wordSha||v.previewWordSha!==v.wordSha)fail('PREVIEW_UNAVAILABLE',409);
   return new Response(await this.checked(f.key,f.sha256,f.size),{headers:{'content-type':'application/pdf','content-disposition':'inline','cache-control':'no-store','x-content-type-options':'nosniff','x-content-sha256':f.sha256,'content-security-policy':"default-src 'none'; frame-ancestors 'self'"}});
  }
  if(download&&method==='GET'){
   const v=j.versions[Number(download[1])],f=v?.files.find(f=>f.name===download[2]);if(!f)fail('NOT_FOUND',404);
   const b=await this.checked(f.key,f.sha256,f.size);
   return new Response(b,{headers:{'content-type':f.name.endsWith('.pdf')?'application/pdf':f.name.endsWith('.json')?'application/json':'application/vnd.openxmlformats-officedocument.wordprocessingml.document','content-disposition':`attachment; filename="${f.name}"`,'cache-control':'no-store','x-content-sha256':f.sha256,'x-content-type-options':'nosniff'}});
  }
  const latest=j.versions.at(-1);
  if(action==='revision'&&method==='PUT'){
   if(!latest?.wordSha)fail('SOURCE_REVIEW_REQUIRED',409);
   const requestId=req.headers.get('x-request-id'),expected=req.headers.get('x-expected-sha256');
   if(!UUID.test(requestId||'')||!HASH.test(expected||''))fail('REVISION_ID_AND_HASH_REQUIRED',409);
   const b=await read(req,MAX);validateReviewFile(b,'DOCUMENT.docx');const hash=await sha256(b);
   const repeated=j.versions.find(v=>v.requestId===requestId);
   if(repeated){if(repeated.wordSha!==hash||repeated.previousSha!==expected)fail('IDEMPOTENCY_CONFLICT',409);return json(view(j));}
   if(!latest?.wordSha||!latest.gate?.passed||!['review_ready','document_approved'].includes(j.state))fail('SOURCE_REVIEW_REQUIRED',409);
   if(j.versions.length>=7)fail('VERSION_LIMIT',429);
   if(expected!==latest.wordSha)fail('VERSION_CONFLICT',409);
   if(hash===latest.wordSha)fail('UNCHANGED_REVISION',409);
   const name='DOCUMENT.docx',key=`reviews/${j.companyId}/${j.id}/versions/${j.versions.length}/${hash}.docx`;await this.bucket.put(key,b);
   j.versions.push({number:j.versions.length,requestId,previousSha:expected,wordSha:hash,files:[{name,sha256:hash,size:b.length,key}],gate:null,sourceGate:latest.sourceGate??latest.gate,previewWordSha:null});
   j.state='revision_queued';j.documentApproval=null;j.handoff=null;j.printAuthorization=null;
   await this.save(j,j.revision,'revision_uploaded_reapproval_required',who.userId);return json(view(j),202);
  }
  if(action==='approve-document'&&method==='POST'){
   const d=await body(req);strict(d,['version','sha256']);
   if(j.state!=='review_ready'||!latest?.gate?.passed||d.version!==latest.number||d.sha256!==latest.wordSha)fail('VERSION_NOT_READY_FOR_APPROVAL',409);
   const word=latest.files.find(f=>f.name.endsWith('.docx'));await this.checked(word.key,word.sha256,word.size);
   j.documentApproval={version:d.version,sha256:d.sha256,by:who.userId,at:this.now()};j.state='document_approved';
   await this.save(j,j.revision,'document_approved',who.userId);return json(view(j));
  }
  if(action==='authorize-handoff'&&method==='POST'){
   const d=await body(req);strict(d,['version','sha256','device_id']);const device=this.devices[d.device_id];
   if(!device||device.role!=='printer'||device.companyId!==who.companyId)fail('INVALID_TARGET_DEVICE',403);
   if(j.state!=='document_approved'||j.documentApproval?.sha256!==d.sha256||latest?.wordSha!==d.sha256||latest.number!==d.version)fail('DOCUMENT_APPROVAL_REQUIRED',409);
   const word=latest.files.find(f=>f.name.endsWith('.docx'));await this.checked(word.key,word.sha256,word.size);
   j.handoff={device:d.device_id,version:d.version,sha256:d.sha256,by:who.userId,at:this.now()};j.state='approved_for_review_handoff';
   await this.save(j,j.revision,'handoff_authorized_not_print',who.userId);return json(view(j));
  }
  if(action==='cancel'&&method==='POST'){
   if(j.lease||j.state==='printer_staged')fail('RECONCILIATION_REQUIRED',409);j.state='cancelled';j.documentApproval=null;j.handoff=null;
   await this.save(j,j.revision,'cancelled',who.userId);return json(view(j));
  }
  fail('NOT_FOUND',404);
 }
 async device(req,path,signed){
  if(req.method!=='POST')fail('NOT_FOUND',404);const raw=await read(req,path.endsWith('complete')?36*1024*1024:1024),who=await signed(req,raw,path),data=decode(raw);
  const action=path.slice(D.length);strict(data,action==='review-complete'?['job_id','lease_token','files','gate']:action==='review-claim'?[]:action==='review-input'?['job_id','lease_token','name','version']:['job_id','lease_token','sha256']);
  if(action==='review-claim'){
   for(const j of await this.store.pending(who.companyId,who.role,who.id,this.now())){
    if(j.lease&&j.lease.until<this.now()){j.state='uncertain';j.lease=null;await this.save(j,j.revision,'lease_expired_reconcile',who.id);continue}
    if(who.role==='review'&&!['queued','revision_queued'].includes(j.state)||who.role==='printer'&&(j.state!=='approved_for_review_handoff'||j.handoff?.device!==who.id))continue;
    const token=crypto.randomUUID(),old=j.revision;j.lease={device:who.id,hash:await sha256(token),until:this.now()+600,task:j.state==='revision_queued'?'revision':'tender_review'};j.state=who.role==='review'?'review_leased':'printer_leased';
    try{await this.save(j,old,'leased',who.id)}catch(e){if(e.code==='VERSION_CONFLICT')continue;throw e}
    const v=j.versions.at(-1);return json({job:{...view(j),lease_token:token,task:j.lease.task,revision_file:j.lease.task==='revision'?v.files.find(f=>f.name.endsWith('.docx'))?.name:null}});
   }return json({job:null});
  }
  if(!UUID.test(data.job_id||'')||!UUID.test(data.lease_token||''))fail('INVALID_LEASE',409);
  const j=await this.store.get(data.job_id,who.companyId);
  if(!j||!j.lease||j.lease.device!==who.id||j.lease.until<this.now()||j.lease.hash!==await sha256(data.lease_token))fail('INVALID_LEASE',409);
  const held={...j.lease,state:j.state};
  const latest=j.versions.at(-1);
  if(action==='review-input'){
   const version=data.version===undefined?latest:Number.isSafeInteger(data.version)&&data.version>=0?j.versions[data.version]:null;
   const f=who.role==='printer'?latest?.files.find(f=>f.name===data.name):j.lease.task==='revision'?version?.files.find(f=>f.name===data.name):j.inputs.find(f=>f.name===data.name);
   if(!f||who.role==='printer'&&(j.handoff?.sha256!==f.sha256||!f.name.endsWith('.docx')))fail('NOT_FOUND',404);
   return new Response(await this.checked(f.key,f.sha256,f.size),{headers:{'cache-control':'no-store','x-content-sha256':f.sha256,'content-type':'application/octet-stream'}});
  }
  if(action==='review-staged'){
   if(who.role!=='printer'||j.state!=='printer_leased'||data.sha256!==j.handoff?.sha256)fail('INVALID_HANDOFF',409);
   j.state='printer_staged';j.lease=null;await this.save(j,j.revision,'staged_not_printed',who.id,held);return json(view(j));
  }
  if(action==='review-complete'){
   if(who.role!=='review'||j.state!=='review_leased'||!Array.isArray(data.files)||data.files.length<1||data.files.length>12)fail('INVALID_RESULT');
   const gate=data.gate;strict(gate,['passed','source_sha256','word_sha256','preview_word_sha256','blocking_issues','kind']);
   if(gate.kind!==j.lease.task||typeof gate.passed!=='boolean'||!Number.isSafeInteger(gate.blocking_issues)||gate.blocking_issues<0||!Array.isArray(gate.source_sha256)||JSON.stringify(gate.source_sha256.slice().sort())!==JSON.stringify(j.inputs.map(f=>f.sha256).sort()))fail('GATE_SOURCE_MISMATCH',409);
   if(j.lease.task==='revision'&&!latest?.sourceGate?.passed)fail('SOURCE_REVIEW_REQUIRED',409);
   const number=j.lease.task==='revision'?latest.number:j.versions.length,files=[],names=new Set();let total=0;
   for(const f of data.files){strict(f,['name','base64','sha256']);if(names.has(f.name)||typeof f.base64!=='string'||f.base64.length>Math.ceil(MAX/3)*4||!HASH.test(f.sha256||'')||!/^[A-Za-z0-9+/]*={0,2}$/.test(f.base64))fail('INVALID_ARTIFACT');names.add(f.name);let b;try{b=Uint8Array.from(atob(f.base64),c=>c.charCodeAt(0))}catch{fail('INVALID_ARTIFACT')}
    validateReviewFile(b,f.name);total+=b.length;if(total>TOTAL||await sha256(b)!==f.sha256)fail('ARTIFACT_MISMATCH',409);
    const key=`reviews/${j.companyId}/${j.id}/versions/${number}/${f.sha256}/${f.name}`;await this.bucket.put(key,b);files.push({name:f.name,sha256:f.sha256,size:b.length,key});}
   const words=files.filter(f=>f.name.endsWith('.docx')),pdfs=files.filter(f=>f.name.endsWith('.pdf'));
   if(words.length>1||pdfs.length>1||words[0]&&gate.word_sha256!==words[0].sha256||pdfs.length&&gate.preview_word_sha256!==words[0]?.sha256||j.lease.task==='revision'&&words[0]?.sha256!==latest.wordSha)fail('VERSION_ARTIFACT_MISMATCH',409);
   if(gate.passed&&(gate.blocking_issues!==0||!words.length))fail('INVALID_GATE',409);
   const version={number,...(j.lease.task==='revision'?{requestId:latest.requestId,previousSha:latest.previousSha}:{}),wordSha:words[0]?.sha256??null,files,gate,sourceGate:j.lease.task==='revision'?latest.sourceGate:gate,previewWordSha:pdfs.length?gate.preview_word_sha256:null};
   if(j.lease.task==='revision')j.versions[number]=version;else j.versions.push(version);
   j.state=gate.passed?'review_ready':'needs_source_review';j.lease=null;j.documentApproval=null;j.handoff=null;j.printAuthorization=null;
   await this.save(j,j.revision,'local_review_completed',who.id,held);return json(view(j));
  }fail('NOT_FOUND',404);
 }
}
