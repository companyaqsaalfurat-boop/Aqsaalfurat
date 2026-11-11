// R19 opt-in: HMAC authenticated two-device Word handoff, zero server-side printing.
import {sha256,deviceMessage,hmacVerify} from '../aqsa-executor/crypto.mjs';
import {ApiError,safeError} from '../aqsa-executor/validation.mjs';
import {canSession} from '../aqsa-integration/policy.mjs';
import {consoleHtml,consoleJs} from './console.mjs';
const PREFIX='/api/aqsa/v1/r19';
const HEX=/^[a-f0-9]{64}$/;
const UUID=/^[a-f0-9-]{36}$/i;
const FIELDS=['recipient','subject','body','request_id'];
const resp=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});
const fail=(code,status=400)=>{throw new ApiError(code,status);};
function checkField(value,min,max){
 if(typeof value!=='string'||value.trim().length<min||value.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value))fail('INVALID_LETTER_FIELDS',422);
 return value.trim();
}
async function bytes(req,max){
 if(Number(req.headers.get('content-length'))>max)fail('PAYLOAD_TOO_LARGE',413);
 const r=req.body?.getReader();if(!r)fail('EMPTY_BODY');
 const chunks=[];let size=0;
 for(;;){
  const {done,value}=await r.read();if(done)break;size+=value.byteLength;
  if(size>max){await r.cancel();fail('PAYLOAD_TOO_LARGE',413);}chunks.push(value);
 }
 const out=new Uint8Array(size);let i=0;
 for(const c of chunks){out.set(c,i);i+=c.byteLength;}return out;
}
async function body(req,max=5000){
 const raw=await bytes(req,max);
 try{const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));
  if(!value||typeof value!=='object'||Array.isArray(value))fail('INVALID_JSON');
  return {raw,value};}catch(e){if(e instanceof ApiError)throw e;fail('INVALID_JSON');}
}
function only(v,fields){if(Object.keys(v).some(k=>!fields.includes(k)))fail('UNKNOWN_FIELD');}
function publicJob(j){return {job_id:j.id,request_id:j.requestId,state:j.state,artifact_sha256:j.artifactSha,artifact_size:j.artifactSize,created_at:j.createdAt,updated_at:j.updatedAt,approved_at:j.approvedAt,error:j.error};}
export function createR19Routes({store,auth,bucket,devices,reviewWorkflow=null,policyEnv={},now=()=>Math.floor(Date.now()/1000)}){
 if(!store||!auth||!bucket)throw new Error('R19_MISSING_DEPENDENCY');
 const roles={};for(const [id,record] of Object.entries(devices||{})){
  if(!/^[A-Za-z0-9_-]{1,64}$/.test(id)||!['review','printer'].includes(record?.role)||typeof record.secret!=='string'||record.secret.length<32||!/^[-A-Za-z0-9_]{1,96}$/.test(record.companyId||''))continue;
  roles[id]=record;
 }
 async function owner(req,mutation=false){
  const who=await auth(req,{mutation,requireCsrf:mutation});
  if(!canSession(who,'admin.integrations',policyEnv)||!who.userId||!who.companyId)fail('OWNER_REQUIRED',403);
  if(mutation&&who.csrfVerified!==true)fail('CSRF_REQUIRED',403);
  return who;
 }
 async function human(req,mutation=false){
  const who=await auth(req,{mutation,requireCsrf:mutation});
  if(!['owner','director'].includes(who?.role)||!who.userId||!who.companyId)fail('REVIEWER_REQUIRED',403);
  if(mutation&&who.csrfVerified!==true)fail('CSRF_REQUIRED',403);
  return who;
 }
 async function signed(req,payload,path){
  const id=req.headers.get('x-aqsa-device-id'),d=roles[id];
  const ts=req.headers.get('x-aqsa-timestamp'),nonce=req.headers.get('x-aqsa-nonce');
  const sig=req.headers.get('x-aqsa-signature');
  if(!d||!ts||!/^\d{10,12}$/.test(ts)||Math.abs(now()-Number(ts))>120||
    !nonce||!/^[A-Za-z0-9_-]{8,100}$/.test(nonce))fail('DEVICE_AUTH_REQUIRED',401);
  const msg=await deviceMessage(req.method,path,payload,ts,nonce);
  if(!await hmacVerify(d.secret,msg,sig))fail('DEVICE_AUTH_FAILED',401);
  if(!await store.nonce(id,nonce,now()))fail('DEVICE_REPLAY',409);
  return {id,role:d.role,companyId:d.companyId};
 }
 async function lease(id,token,who,expected){
  if(typeof id!=='string'||!UUID.test(id)||typeof token!=='string'||!UUID.test(token))fail('BAD_LEASE');
  const j=await store.get(id);
  if(!j||j.companyId!==who.companyId||j.state!==expected||j.leaseDevice!==who.id||j.leaseHash!==await sha256(token)||j.leaseUntil<now())fail('INVALID_LEASE',409);
  return j;
 }
 const pathPrefix=PREFIX+'/jobs/';
 return {async fetch(req){
  try{
   const url=new URL(req.url),path=url.pathname,method=req.method;
   if(reviewWorkflow){const result=await reviewWorkflow.fetch(req,{human,signed});if(result)return result;}
   if(url.search)fail('QUERY_NOT_ALLOWED');
   if((path===PREFIX+'/console'||path===PREFIX+'/console.js')&&method==='GET'){
     await owner(req);
     return new Response(path.endsWith('.js')?consoleJs:consoleHtml,{headers:{
       'content-type':path.endsWith('.js')?'text/javascript; charset=utf-8':'text/html; charset=utf-8',
       'cache-control':'no-store','x-content-type-options':'nosniff',
       'content-security-policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'self'; form-action 'self'",
       'referrer-policy':'no-referrer'
     }});
   }
   if(path===PREFIX+'/jobs'&&method==='POST'){
    const who=await owner(req,true),{value:data}=await body(req);
    only(data,FIELDS);
    if(typeof data.request_id!=='string'||!UUID.test(data.request_id))fail('INVALID_REQUEST_ID',422);
    const recipient=checkField(data.recipient,3,160),subject=checkField(data.subject,4,180),text=checkField(data.body,10,3000);
    const j=await store.create({id:crypto.randomUUID(),requestId:data.request_id,userId:who.userId,companyId:who.companyId,recipient,subject,body:text,at:now()});
    if(j.userId!==who.userId||j.companyId!==who.companyId||j.recipient!==recipient||j.subject!==subject||j.body!==text)fail('IDEMPOTENCY_CONFLICT',409);
    return resp(publicJob(j),j.state==='queued'?202:200);
   }
   const m=new RegExp('^'+pathPrefix+'([a-f0-9-]{36})(?:/(approve|download))?$','i').exec(path);
   if(m){
    const who=await owner(req,m[2]==='approve');
    const j=await store.get(m[1]);if(!j||j.userId!==who.userId||j.companyId!==who.companyId)fail('NOT_FOUND',404);
    if(!m[2]&&method==='GET')return resp(publicJob(j));
    if(m[2]==='download'&&method==='GET'){
     if(!j.artifactSha||!j.objectKey||!['review_ready','print_authorized','printer_leased','printer_staged'].includes(j.state))fail('NOT_READY',409);
     const object=await bucket.get(j.objectKey);if(!object)fail('FILE_MISSING',503);
     // Re-hash exact bytes: never serve content that changed after human review.
     const data=new Uint8Array(await object.arrayBuffer());
     if(await sha256(data)!==j.artifactSha)fail('ARTIFACT_MISMATCH',409);
     return new Response(data,{headers:{'content-type':'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'content-disposition':'attachment; filename="SUHAIL_R19_REVIEW_ONLY.docx"','cache-control':'no-store','x-content-type-options':'nosniff','x-content-sha256':j.artifactSha}});
    }
    if(m[2]==='approve'&&method==='POST'){
     const {value:data}=await body(req,400);only(data,['sha256']);
     if(!HEX.test(data.sha256)||data.sha256!==j.artifactSha)fail('SHA256_APPROVAL_MISMATCH',409);
     if(j.state!=='review_ready')fail('INVALID_APPROVAL_STATE',409);
     const approvedObject=j.objectKey&&await bucket.get(j.objectKey);
     if(!approvedObject)fail('FILE_MISSING',503);
     if(await sha256(new Uint8Array(await approvedObject.arrayBuffer()))!==j.artifactSha)fail('ARTIFACT_MISMATCH',409);
     const updated=await store.approve(j.id,who.userId,data.sha256,now());
     if(!updated)fail('CONCURRENT_STATE_CHANGE',409);
     return resp(publicJob(updated));
    }
    return resp({error:'NOT_FOUND'},404);
   }
   if(path.startsWith(PREFIX+'/device/')&&method==='POST'){
    const endpoint=path.slice((PREFIX+'/device/').length);
    if(!['claim','upload','fetch','staged','fail'].includes(endpoint))fail('NOT_FOUND',404);
    const raw=await bytes(req,endpoint==='upload'?8*1024*1024:1024);
    const who=await signed(req,raw,path);
    if(endpoint==='claim'){
     if(new TextDecoder().decode(raw)!=='{}')fail('INVALID_BODY');
     await store.markExpired(now());
     const token=crypto.randomUUID();
     const j=await store.claim(who.role,who.id,token,now(),who.companyId);
     if(!j)return resp({job:null});
     return resp({job:{job_id:j.id,lease_token:token,
      ...(who.role==='review'?{recipient:j.recipient,subject:j.subject,body:j.body}:{sha256:j.artifactSha,size:j.artifactSize})}});
    }
    if(endpoint==='upload'){
     if(who.role!=='review')fail('REVIEW_DEVICE_REQUIRED',403);
     const id=req.headers.get('x-r19-job-id'),token=req.headers.get('x-r19-lease-token');
     await lease(id,token,who,'review_leased');
     if(raw.length<100||raw.length>8*1024*1024||raw[0]!==0x50||raw[1]!==0x4b||raw[2]!==3||raw[3]!==4)fail('INVALID_DOCX',422);
     const digest=await sha256(raw),key='r19/review/'+id+'/'+digest+'.docx';
     await bucket.put(key,raw,{httpMetadata:{contentType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}});
     const updated=await store.reviewed(id,who.id,await sha256(token),digest,raw.length,key,now());
     if(!updated)fail('CONCURRENT_STATE_CHANGE',409);
     return resp(publicJob(updated));
    }
    let val;
    try{val=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));}
    catch{fail('INVALID_JSON');}
    if(!val||typeof val!=='object'||Array.isArray(val))fail('INVALID_BODY');
    only(val,endpoint==='fail'?['job_id','lease_token','code']:['job_id','lease_token',...(endpoint==='staged'?['sha256']:[])]);
    const role=who.role,expected=role==='review'?'review_leased':'printer_leased';
    const j=await lease(val.job_id,val.lease_token,who,expected),tokenHash=await sha256(val.lease_token);
    if(endpoint==='fetch'){
     if(role!=='printer'||!j.approvedAt||!j.objectKey||!j.artifactSha)fail('PRINT_AUTH_REQUIRED',403);
     const object=await bucket.get(j.objectKey);if(!object)fail('FILE_MISSING',503);
     const data=new Uint8Array(await object.arrayBuffer());
     if(await sha256(data)!==j.artifactSha)fail('ARTIFACT_MISMATCH',409);
     return new Response(data,{headers:{'content-type':'application/vnd.openxmlformats-officedocument.wordprocessingml.document','cache-control':'no-store',
      'x-content-sha256':j.artifactSha,'x-content-type-options':'nosniff'}});
    }
    if(endpoint==='staged'){
     if(role!=='printer'||val.sha256!==j.artifactSha||!HEX.test(val.sha256))fail('SHA256_MISMATCH',409);
     const updated=await store.staged(j.id,who.id,tokenHash,val.sha256,now());
     if(!updated)fail('CONCURRENT_STATE_CHANGE',409);
     return resp(publicJob(updated));
    }
    if(endpoint==='fail'){
     if(typeof val.code!=='string'||!/^[A-Z0-9_]{3,80}$/.test(val.code))fail('INVALID_FAILURE',422);
     const updated=await store.fail(j.id,who.id,tokenHash,role,val.code,now());
     if(!updated)fail('CONCURRENT_STATE_CHANGE',409);
     return resp(publicJob(updated));
    }
    fail('INVALID_ROLE',403);
   }
   return resp({error:'NOT_FOUND'},404);
  }catch(e){const {code,status}=safeError(e);return resp({error:code},status);}
 }};
}
