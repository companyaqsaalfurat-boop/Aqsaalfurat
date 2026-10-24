// Same-origin SDP proxy. Permanent API key and model selection stay server-side.
import {ApiError,safeError} from '../aqsa-executor/validation.mjs';
export const REALTIME_MODEL='gpt-realtime-2.1-mini';
const BASE='/api/aqsa/v1/suhail/voice/realtime';
const MAX_SDP=64000;
const json=(data,status=200)=>Response.json(data,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
async function boundedText(req,max){
 const reader=req.body?.getReader();if(!reader)throw new ApiError('BODY_REQUIRED',400);
 let size=0;const chunks=[];
 while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw new ApiError('PAYLOAD_TOO_LARGE',413);}chunks.push(value);}
 const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
 return new TextDecoder().decode(bytes);
}
export function createRealtimeApi({env,kv,verifySession,fetchImpl=fetch,now=()=>Date.now()}){
 const enabled=()=>env?.SUHAIL_REALTIME==='1'&&typeof env?.OPENAI_API_KEY==='string'&&env.OPENAI_API_KEY.trim().length>=20&&String(env.SUHAIL_VOICE||'').toLowerCase()!=='off'&&!!kv;
 const callKey=(who,id)=>`voice:rtc:${who.sidHash}:${id}`;
 const headers=()=>({authorization:'Bearer '+env.OPENAI_API_KEY.trim()});
 return {async fetch(req){
  const path=new URL(req.url).pathname;
  if(![BASE+'/status',BASE+'/call',BASE+'/end'].includes(path))return null;
  try{
   const who=await verifySession(req,{mutation:req.method!=='GET'});
   if(!['owner','director'].includes(who?.role))throw new ApiError('FORBIDDEN',403);
   if(path===BASE+'/status'){
    if(req.method!=='GET')throw new ApiError('METHOD_NOT_ALLOWED',405);
    return json({enabled:enabled(),model:REALTIME_MODEL,max_seconds:600,idle_seconds:60});
   }
   if(req.method!=='POST')throw new ApiError('METHOD_NOT_ALLOWED',405);
   if(!enabled())throw new ApiError('REALTIME_NOT_CONFIGURED',503);
   if(path===BASE+'/end'){
    if(!req.headers.get('content-type')?.startsWith('application/json'))throw new ApiError('JSON_REQUIRED',415);
    let data;try{data=JSON.parse(await boundedText(req,512));}catch(e){if(e instanceof ApiError)throw e;throw new ApiError('BAD_JSON',400);}
    const id=data?.call_id;
    if(typeof id!=='string'||!/^[a-f0-9-]{36}$/.test(id))throw new ApiError('NOT_FOUND',404);
    const providerId=await kv.get(callKey(who,id));
    if(!providerId||!/^rtc_[a-zA-Z0-9_-]{1,160}$/.test(providerId))throw new ApiError('NOT_FOUND',404);
    const r=await fetchImpl('https://api.openai.com/v1/realtime/calls/'+providerId+'/hangup',{method:'POST',headers:headers(),signal:AbortSignal.timeout(10000)});
    if(!r.ok&&r.status!==404)throw new ApiError('VOICE_PROVIDER_FAILED',502);
    await kv.delete(callKey(who,id));return json({ended:true});
   }
   if(req.headers.get('content-type')?.split(';')[0]!=='application/sdp')throw new ApiError('SDP_REQUIRED',415);
   const sdp=await boundedText(req,MAX_SDP);if(!sdp.startsWith('v=0\r\n')&&!sdp.startsWith('v=0\n'))throw new ApiError('INVALID_SDP',400);
   const key=`voice:rtc-starts:${new Date(now()).toISOString().slice(0,10)}:${who.userId}`;
   const used=Number(await kv.get(key))||0;
   if(used>=3)throw new ApiError('VOICE_DAILY_LIMIT',429);
   // KV is a best-effort guard; not an atomic quota or financial spending limit.
   await kv.put(key,String(used+1),{expirationTtl:3*86400});
   const config={type:'realtime',model:REALTIME_MODEL,output_modalities:['audio'],max_output_tokens:2048,
    instructions:'أنت صوت سُهيل في شركة أقصى الفرات. احچِ باللهجة العراقية بهدوء وباختصار. اقرأ النص الذي يرسله التطبيق كما هو، ولا تضف معلومات أو تدّعي تنفيذ أي إجراء. أوامر المكتب يقررها خادم الشركة حصراً.',
    tools:[],audio:{input:{transcription:{model:'gpt-4o-mini-transcribe',language:'ar'},turn_detection:{type:'server_vad',create_response:false,interrupt_response:true,silence_duration_ms:650}},output:{voice:'marin'}}};
   const body=new FormData();body.set('sdp',sdp);body.set('session',JSON.stringify(config));
   const res=await fetchImpl('https://api.openai.com/v1/realtime/calls',{method:'POST',headers:headers(),body,signal:AbortSignal.timeout(25000)});
   if(!res.ok){await res.body?.cancel();throw new ApiError(res.status===429?'VOICE_PROVIDER_BUSY':'VOICE_PROVIDER_FAILED',502);}
   const answer=await boundedText(res,MAX_SDP);
   if(!answer.startsWith('v=0'))throw new ApiError('VOICE_PROVIDER_FAILED',502);
   const location=res.headers.get('location')||'';const providerId=/\/calls\/(rtc_[a-zA-Z0-9_-]{1,160})$/.exec(location)?.[1];
   if(!providerId)throw new ApiError('VOICE_PROVIDER_FAILED',502);
   const id=crypto.randomUUID();await kv.put(callKey(who,id),providerId,{expirationTtl:3600});
   return new Response(answer,{headers:{'content-type':'application/sdp','cache-control':'no-store','x-content-type-options':'nosniff','x-aqsa-call-id':id}});
  }catch(e){const {code,status}=safeError(e);return json({error:code},status);}
 }};
}
