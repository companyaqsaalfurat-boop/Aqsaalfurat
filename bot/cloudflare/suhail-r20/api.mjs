import {ApiError,safeError} from '../aqsa-executor/validation.mjs';
import {can} from '../aqsa-integration/policy.mjs';
import {localFirstRoute,MAX_SOURCE_BYTES} from './procedures.mjs';
const P='/api/aqsa/v1/r20/procedures';
const json=(obj,status=200)=>Response.json(obj,{status,headers:{'cache-control':'private, no-store',
 'x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
async function boundedBytes(req,limit){
 const declared=req.headers.get('content-length');
 if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>limit))
  throw new ApiError('PAYLOAD_TOO_LARGE',413);
 if(!req.body)return new Uint8Array();
 const reader=req.body.getReader(),buffer=new Uint8Array(limit);let length=0;
 try{
  for(;;){
   const {done,value}=await reader.read();if(done)break;
   if(length+value.byteLength>limit){await reader.cancel();throw new ApiError('PAYLOAD_TOO_LARGE',413)}
   buffer.set(value,length);length+=value.byteLength;
  }
 }finally{reader.releaseLock()}
 return buffer.slice(0,length);
}
export function createR20Api({procedures,verifySession,policyEnv={}}={}){
 if(!procedures||typeof verifySession!=='function')throw new Error('R20_AUTH_REQUIRED');
 return Object.freeze({async fetch(req){
  const url=new URL(req.url),path=url.pathname;
  if(path!==P&&!path.startsWith(P+'/'))return null;
  try{
   const mutation=!['GET','HEAD'].includes(req.method);
   const who=await verifySession(req,{mutation});
   if(!who||!['owner','director'].includes(who.role)||!who.companyId||!who.userId)
    throw new ApiError('FORBIDDEN',403);
   const identity={...who,verified:true};
   if(path===P&&req.method==='GET'){
    if([...url.searchParams.keys()].some(k=>!['q','status'].includes(k)))throw new ApiError('INVALID_FILTER',400);
    return json({items:await procedures.list(identity,{q:url.searchParams.get('q')??'',
     status:url.searchParams.get('status')??'approved'})});
   }
   if(path===P+'/route'&&req.method==='GET'){
    if([...url.searchParams.keys()].some(k=>k!=='kind'))throw new ApiError('INVALID_FILTER',400);
    return json({plan:localFirstRoute({kind:url.searchParams.get('kind')})});
   }
   const sourceMatch=path.slice(P.length+1).match(/^([A-Za-z0-9_-]{1,96})\/source$/);
   if(sourceMatch&&req.method==='POST'){
    if(!can(identity,'op.knowledge.approve',policyEnv))throw new ApiError('OWNER_ONLY',403);
    if(req.headers.get('content-type')?.split(';')[0]?.trim()!=='application/octet-stream')
     throw new ApiError('SOURCE_BYTES_REQUIRED',415);
    const contentHash=req.headers.get('x-content-sha256');
    if(!/^[a-f0-9]{64}$/.test(contentHash??''))throw new ApiError('INVALID_SOURCE_VERIFICATION',400);
    return json(await procedures.verifySource(identity,sourceMatch[1],contentHash,await boundedBytes(req,MAX_SOURCE_BYTES)));
   }
   let payload=null;
   if(req.method==='POST'){
    if(req.headers.get('content-type')?.split(';')[0]?.trim()!=='application/json')
     throw new ApiError('JSON_REQUIRED',415);
    const raw=new TextDecoder().decode(await boundedBytes(req,2800));
    try{payload=JSON.parse(raw)}catch{throw new ApiError('BAD_JSON',400)}
   }
   if(path===P&&req.method==='POST')return json(await procedures.propose(identity,payload),201);
   const match=path.slice(P.length+1).match(/^([A-Za-z0-9_-]{1,96})\/(approve|retire)$/);
   if(match&&req.method==='POST'){
    if(!payload||Object.keys(payload).some(k=>k!=='content_sha256'))throw new ApiError('INVALID_APPROVAL',400);
    return json(await (match[2]==='approve'?
     procedures.approve(identity,match[1],payload.content_sha256):
     procedures.retire(identity,match[1],payload.content_sha256)));
   }
   return json({error:'NOT_FOUND'},404);
  }catch(e){const {code,status}=safeError(e);return json({error:code},status);}
 }});
}
