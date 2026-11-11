import {ApiError,safeError,id,isRecord,strictKeys,validateResult,LAPTOP_BLOB_MAX,fileOps} from './validation.mjs';
import {requireUser} from './policy.mjs';
import {requireCapability} from '../aqsa-integration/policy.mjs';
import {deviceMessage,hmacVerify} from './crypto.mjs';
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});
async function readBytes(req,max){
 if(Number(req.headers.get('content-length'))>max)throw new ApiError('PAYLOAD_TOO_LARGE',413);
 if(!req.body)throw new ApiError('BAD_JSON');
 const chunks=[];let total=0;
 const reader=req.body.getReader();
 try {
   while(true){
     const {done,value}=await reader.read();
     if(done)break;
     total+=value.byteLength;
     if(total>max)throw new ApiError('PAYLOAD_TOO_LARGE',413);
     chunks.push(value);
   }
 }catch(e){await reader.cancel().catch(()=>{});throw e;}
 const bytes=new Uint8Array(total);let offset=0;
 for(const c of chunks){bytes.set(c,offset);offset+=c.byteLength;}
 return bytes;
}
async function readBody(req,max=32768){
 const bytes=await readBytes(req,max);
 let raw='';
 try{raw=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{throw new ApiError('BAD_ENCODING');}
 let data;try{data=JSON.parse(raw);}catch{throw new ApiError('BAD_JSON');}
 if(!isRecord(data))throw new ApiError('BAD_JSON');
 return {raw,data};
}
export function createRoutes({executor,store,verifyHumanRequest,deviceSecrets={},enabledOperations=['mock_noop'],now=()=>Math.floor(Date.now()/1000),verifyDraftStart=null,blobs=null,outgoing=null,outgoingCompanyId=null,factoryDeviceIds=[],allowCancellation=false,policyEnv={}}){
 if(!executor||!store)throw new Error('DEPENDENCIES_REQUIRED');
 async function human(req,mutation=false){
   if(typeof verifyHumanRequest!=='function')throw new ApiError('AUTH_NOT_CONFIGURED',503);
   // Integration must use EXISTING server-side session; verified csrf + Origin checks for mutation.
   const identity=requireUser(await verifyHumanRequest(req,{mutation,requireCsrf:mutation}));
   if(mutation && identity.csrfVerified!==true)throw new ApiError('CSRF_VERIFICATION_REQUIRED',403);
   return identity;
 }
 async function device(req,raw,url){
   if(url.search)throw new ApiError('DEVICE_QUERY_NOT_ALLOWED',400);
   const deviceId=req.headers.get('x-aqsa-device-id');
   const timestampStr=req.headers.get('x-aqsa-timestamp');
   const nonce=req.headers.get('x-aqsa-nonce');
   const signature=req.headers.get('x-aqsa-signature');
   if(!deviceId||!timestampStr||!nonce||!signature|| !/^[A-Za-z0-9_-]{8,100}$/.test(nonce))throw new ApiError('DEVICE_AUTH_REQUIRED',401);
   const secret=Object.hasOwn(deviceSecrets,deviceId)?deviceSecrets[deviceId]:null;
   const timestamp=Number(timestampStr);
   if(!secret||typeof secret!=='string'||secret.length<32|| !/^\d{1,12}$/.test(timestampStr)||Math.abs(now()-timestamp)>120)throw new ApiError('DEVICE_AUTH_FAILED',401);
   const message=await deviceMessage(req.method,url.pathname,raw,timestampStr,nonce);
   if(!await hmacVerify(secret,message,signature))throw new ApiError('DEVICE_AUTH_FAILED',401);
   if(!await store.rememberNonce(deviceId,nonce,now()))throw new ApiError('DEVICE_REPLAY',409);
   return deviceId;
 }
 async function fetchHandler(request){
   try {
     const url=new URL(request.url);
     const path=url.pathname;
     if(path==='/api/aqsa/v1/assistant/turn'&&request.method==='POST'){
       const identity=await human(request,true);
       const {data}=await readBody(request);
       return json(await executor.turn(data,identity));
     }
     if(path==='/api/aqsa/v1/tenders'&&request.method==='GET'){
       const identity=await human(request);
       const rawPage=url.searchParams.get('page');
       if(rawPage!==null&&!/^(?:0|[1-9][0-9]{0,3})$/.test(rawPage))throw new ApiError('INVALID_PAGE',400);
       if([...url.searchParams.keys()].some(k=>!['page','page_size','query','governorate'].includes(k)))throw new ApiError('INVALID_TENDER_QUERY',400);
       const page=rawPage===null?0:Number(rawPage);
       const rawSize=url.searchParams.get('page_size');
       if(rawSize!==null&&!/^(?:[1-9]|[1-9][0-9]|100)$/.test(rawSize))throw new ApiError('INVALID_TENDER_QUERY',400);
       const pageSize=rawSize===null?100:Number(rawSize);
       const query=url.searchParams.get('query')??'';
       const governorate=url.searchParams.get('governorate')??'';
       return json(await executor.tenders(identity,'read-only',page,{pageSize,query,governorate}));
     }
     if(path==='/api/aqsa/v1/owner/ai-usage'&&request.method==='GET'){
       // No conversation text or model outputs in this owner-only accounting summary.
       const identity=await human(request);
       requireCapability(identity,'admin.ai.budget',policyEnv);
       const month=url.searchParams.get('month')??new Date(now()*1000).toISOString().slice(0,7);
       if(!/^(?:20[2-9][0-9])-(?:0[1-9]|1[0-2])$/.test(month))throw new ApiError('INVALID_MONTH',400);
       const report=await store.monthTotal(month);
       return json({...report,notes:'App-side estimates only; provider invoice may differ.'});
     }
     if(path==='/api/aqsa/v1/review'&&request.method==='GET'){
       // Owner-only list of uncertain side effects and stuck requests, for manual reconciliation. Never auto-retried.
       const identity=await human(request);
       requireCapability(identity,'admin.health',policyEnv);
       await store.sweepLeases(now());
       return json(await store.reviewItems(now()));
     }
     const jobPath=/^\/api\/aqsa\/v1\/jobs\/([^/]+)$/.exec(path);
     if(jobPath&&request.method==='GET'){
       const identity=await human(request);
       return json(await executor.job(id(jobPath[1]),identity));
     }
     // Additive owner/initiator action: cancel only if no device ACK has taken place.
   const cancellation=/^\/api\/aqsa\/v1\/jobs\/([^/]+)\/cancel$/.exec(path);
   if(cancellation&&request.method==='POST'){
     if(allowCancellation!==true)throw new ApiError('CANCELLATION_DISABLED',503);
     const identity=await human(request,true);
     const {data}=await readBody(request);
     strictKeys(data,[]);
     if(typeof executor.cancel!=='function')throw new ApiError('CANCELLATION_UNAVAILABLE',503);
     return json(await executor.cancel(id(cancellation[1]),identity));
   }
   const approval=/^\/api\/aqsa\/v1\/approvals\/([^/]+)\/decision$/.exec(path);
     if(approval&&request.method==='POST'){
       const identity=await human(request,true);
       const {data}=await readBody(request);
       strictKeys(data,['decision']);if(!['approve','reject'].includes(data.decision))throw new ApiError('INVALID_DECISION');
       return json(await executor.decision(id(approval[1]),data.decision,identity));
     }
     // A laptop command's file result (get, screenshot, a long listing): raw bytes, signed like every device call,
     // accepted only for a running laptop_command that this device holds and has acknowledged.
     const upload=/^\/api\/aqsa\/v1\/agent\/upload\/([^/]+)$/.exec(path);
     if(upload&&request.method==='POST'){
       const bytes=await readBytes(request,LAPTOP_BLOB_MAX);
       const deviceId=await device(request,bytes,url);
       const j=await store.readJob(id(upload[1]));
       if(!j||j.type!=='laptop_command'||j.state!=='running'||j.leaseDevice!==deviceId||j.ackAt===null)throw new ApiError('INVALID_LEASE',409);
       if(typeof blobs?.saveResult!=='function')throw new ApiError('BLOB_STORE_UNAVAILABLE',503);
       await blobs.saveResult(j.jobId,bytes);
       return json({job_id:j.jobId,size:bytes.byteLength});
     }
     // Card A: outgoing-letter numbers. Only the factory device's signature opens this; a human session or the office laptop cannot.
     if(path==='/api/aqsa/v1/agent/outgoing/reserve'&&request.method==='POST'){
       if(!outgoing||!outgoingCompanyId)throw new ApiError('OUTGOING_COUNTER_DISABLED',503);
       const {raw,data}=await readBody(request);
       const deviceId=await device(request,raw,url);
       if(!factoryDeviceIds.includes(deviceId))throw new ApiError('NOT_AUTHORIZED',403);
       strictKeys(data,['count','subject','entity','tender_number','ref']);
       return json(await outgoing.reserve({companyId:outgoingCompanyId,count:data.count,by:'factory:'+deviceId,meta:data}));
     }
     if(path.startsWith('/api/aqsa/v1/agent/')&&request.method==='POST'){
       const {raw,data}=await readBody(request,path==='/api/aqsa/v1/agent/result'?131072:32768);
       const deviceId=await device(request,raw,url);
       if(path==='/api/aqsa/v1/agent/heartbeat'){
         strictKeys(data,[]);
         await store.heartbeat(deviceId,now());return json({online:true});
       }
       if(path==='/api/aqsa/v1/agent/claim'){
         strictKeys(data,[]);
         await store.heartbeat(deviceId,now());
         const j=typeof executor.claimForDevice==='function'?await executor.claimForDevice(deviceId):await store.claim(deviceId,now(),enabledOperations);
         return json({job:j?{job_id:j.jobId,request_id:j.requestId,type:j.type,params:j.params,lease_token:j.leaseToken,lease_until:j.leaseUntil,attempt:j.attempts}:null});
       }
       if(path==='/api/aqsa/v1/agent/ack'){
         strictKeys(data,['job_id','lease_token']);
         if(typeof executor.ackForDevice!=='function')throw new ApiError('DEVICE_ACK_UNAVAILABLE',503);
         const j=await executor.ackForDevice(id(data.job_id),deviceId,id(data.lease_token));
         return json({job_id:j.jobId,state:j.state,acknowledged:true});
       }
       if(path==='/api/aqsa/v1/agent/blob'){
         // The file a laptop command works on (print, voice, tender request, put), only while its lease is live.
         strictKeys(data,['job_id','lease_token']);
         const j=await store.readJob(id(data.job_id));
         if(!j||j.type!=='laptop_command'||j.state!=='running'||j.leaseDevice!==deviceId||j.leaseToken!==id(data.lease_token)||j.ackAt===null)throw new ApiError('INVALID_LEASE',409);
         const file=fileOps(j.params?.target).has(j.params?.op)?j.params.args?.file:null;
         if(typeof file!=='string'||typeof blobs?.read!=='function')throw new ApiError('NO_FILE',404);
         const res=await blobs.read(file);
         if(!res)throw new ApiError('FILE_GONE',410);
         return res;
       }
       if(path==='/api/aqsa/v1/agent/start'){
         strictKeys(data,['job_id','lease_token']);
         if(typeof executor.startForDevice!=='function')throw new ApiError('DEVICE_START_UNAVAILABLE',503);
         const start=await executor.startForDevice(id(data.job_id),deviceId,id(data.lease_token));
         return json({job_id:start.jobId,started:start.started===true});
       }
       if(path==='/api/aqsa/v1/agent/result'){
         strictKeys(data,['job_id','lease_token','state','result']);
         if(!['completed','failed','uncertain'].includes(data.state))throw new ApiError('INVALID_RESULT');
         const current=await store.readJob(id(data.job_id));
         if(data.result!==undefined && JSON.stringify(data.result).length>(current?.type==='laptop_command'?65536:2048))throw new ApiError('RESULT_TOO_LARGE',413);
         if(!current||current.leaseDevice!==deviceId||(current.state==='running'&&current.ackAt===null))throw new ApiError('INVALID_LEASE',409);
         if(current.type==='draft_tender_request'&&data.state==='completed'){
           if(typeof verifyDraftStart!=='function'||!await verifyDraftStart({job:current,deviceId}))
             throw new ApiError('DEVICE_START_NOT_VERIFIED',409);
         }
         const checked=validateResult(current.type,data.state,data.result??null);
         const j=await store.complete(current.jobId,deviceId,id(data.lease_token),{state:data.state,result:checked},now());
         return json({job_id:j.jobId,state:j.state});
       }
       throw new ApiError('NOT_FOUND',404);
     }
     return json({error:'NOT_FOUND'},404);
   }catch(error){
     const {code,status}=safeError(error);
     return json({error:code},status);
   }
 }
 return {fetch:fetchHandler};
}
