/**
 * صوت سُهيل عبر OpenAI: السمع (صوت ← نص) والحچي (نص ← صوت).
 * لحارث والمدير بس، بجلسة موثّقة وCSRF، ويه سقف يومي حتى ما يصرف أكثر من المتفق عليه.
 * يشتغل إذا OPENAI_API_KEY موجود؛ SUHAIL_VOICE=off يطفيه. ماكو تخزين للصوت ولا للنص.
 */
import {createRealtimeApi} from './realtime-api.mjs';
import {ApiError,safeError} from '../aqsa-executor/validation.mjs';

const BASE='/api/aqsa/v1/suhail/voice';
const TTS_MODEL='gpt-4o-mini-tts', STT_MODEL='gpt-4o-mini-transcribe';
const MAX_TEXT=1200, MAX_AUDIO=4*1024*1024;
const AUDIO_TYPES=new Set(['audio/webm','audio/ogg','audio/mp4','audio/mpeg','audio/wav','audio/x-m4a','audio/aac']);
const EXT={'audio/webm':'webm','audio/ogg':'ogg','audio/mp4':'mp4','audio/mpeg':'mp3','audio/wav':'wav','audio/x-m4a':'m4a','audio/aac':'aac'};
// كلمات الشغل حتى السمع يكتبها صح
const STT_PROMPT='سهيل، مناقصة، دعوة، كهرباء الوسط، كركوك، نينوى، صلاح الدين، بغداد، الأنبار، غاز الشمال، المشراق، '+
 'أقصى الفرات، حسين حمود عبد، حارث، اللابتوب، اطبع، الأرشيف، التخمينية، السيولة، العمل المماثل، حللها، ندخل، لا ندخل.';
const TTS_STYLE='تحچي باللهجة العراقية البغدادية، بهدوء ووضوح وبسرعة طبيعية، مثل موظف مكتب محترم يحچي ويه مديره. '+
 'الأرقام تنقرا بالعربي.';

const json=(obj,status=200)=>new Response(JSON.stringify(obj),{status,headers:{
 'content-type':'application/json; charset=utf-8','cache-control':'private, no-store','x-content-type-options':'nosniff'}});

export function voiceEnabled(env){
 return typeof env?.OPENAI_API_KEY==='string'&&env.OPENAI_API_KEY.trim().length>=20&&
  String(env.SUHAIL_VOICE||'').toLowerCase()!=='off';
}

export function createVoiceApi({env,kv=null,verifySession,fetchImpl=fetch,now=()=>Date.now()}){
 if(typeof verifySession!=='function')throw new Error('CANONICAL_AUTH_REQUIRED');
 const realtime=createRealtimeApi({env,kv,verifySession,fetchImpl,now});
 const limits={
  chars:Number(env?.SUHAIL_VOICE_DAILY_CHARS)||20000,   // الحچي: ~20 دقيقة باليوم
  clips:Number(env?.SUHAIL_VOICE_DAILY_CLIPS)||200      // السمع: مقاطع باليوم (كل مقطع لحد دقيقة)
 };
 const day=()=>new Date(now()).toISOString().slice(0,10);
 async function spend(kind,amount){
  if(!kv)return;              // بدون KV نعتمد على حد OpenAI الشهري
  const key=`voice:${day()}:${kind}`;
  const used=Number(await kv.get(key))||0;
  if(used+amount>limits[kind])throw new ApiError('VOICE_DAILY_LIMIT',429);
  await kv.put(key,String(used+amount),{expirationTtl:3*86400});
 }
 const auth=req=>verifySession(req,{mutation:req.method!=='GET'}).then(who=>{
  if(!['owner','director'].includes(who?.role))throw new ApiError('FORBIDDEN',403);return who;});

 async function speak(req){
  if(req.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()!=='application/json')throw new ApiError('JSON_REQUIRED',415);
  const raw=await req.text();
  if(raw.length>MAX_TEXT*4)throw new ApiError('PAYLOAD_TOO_LARGE',413);
  let text;try{text=String(JSON.parse(raw)?.text||'').trim();}catch{throw new ApiError('BAD_JSON',400);}
  if(!text)throw new ApiError('TEXT_REQUIRED',400);
  text=text.slice(0,MAX_TEXT);
  await spend('chars',text.length);
  const res=await fetchImpl('https://api.openai.com/v1/audio/speech',{method:'POST',
   headers:{authorization:'Bearer '+env.OPENAI_API_KEY.trim(),'content-type':'application/json'},
   body:JSON.stringify({model:env.SUHAIL_TTS_MODEL||TTS_MODEL,voice:env.SUHAIL_TTS_VOICE||'onyx',
    input:text,instructions:TTS_STYLE,response_format:'mp3'})});
  if(!res.ok)throw new ApiError(res.status===429?'VOICE_PROVIDER_BUSY':'VOICE_PROVIDER_FAILED',502);
  return new Response(res.body,{status:200,headers:{'content-type':'audio/mpeg','cache-control':'private, no-store',
   'x-content-type-options':'nosniff'}});
 }

 async function listen(req){
  const type=String(req.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
  if(!AUDIO_TYPES.has(type))throw new ApiError('AUDIO_TYPE_NOT_ALLOWED',415);
  if(Number(req.headers.get('content-length'))>MAX_AUDIO)throw new ApiError('PAYLOAD_TOO_LARGE',413);
  const audio=await req.arrayBuffer();
  if(!audio.byteLength)throw new ApiError('AUDIO_REQUIRED',400);
  if(audio.byteLength>MAX_AUDIO)throw new ApiError('PAYLOAD_TOO_LARGE',413);
  await spend('clips',1);
  const form=new FormData();
  form.append('file',new Blob([audio],{type}),'speech.'+EXT[type]);
  form.append('model',env.SUHAIL_STT_MODEL||STT_MODEL);
  form.append('language','ar');
  form.append('prompt',STT_PROMPT);
  form.append('response_format','json');
  const res=await fetchImpl('https://api.openai.com/v1/audio/transcriptions',{method:'POST',
   headers:{authorization:'Bearer '+env.OPENAI_API_KEY.trim()},body:form});
  if(!res.ok)throw new ApiError(res.status===429?'VOICE_PROVIDER_BUSY':'VOICE_PROVIDER_FAILED',502);
  const data=await res.json().catch(()=>null);
  const text=String(data?.text||'').trim().slice(0,2000);
  return json({text});
 }

 return {async fetch(request){
  const rtc=await realtime.fetch(request);if(rtc)return rtc;
  const path=new URL(request.url).pathname;
  if(path!==BASE+'/status'&&path!==BASE+'/speak'&&path!==BASE+'/listen')return null;
  try{
   await auth(request);
   if(path===BASE+'/status'){
    if(request.method!=='GET')throw new ApiError('METHOD_NOT_ALLOWED',405);
    return json({enabled:voiceEnabled(env)});
   }
   if(request.method!=='POST')throw new ApiError('METHOD_NOT_ALLOWED',405);
   if(!voiceEnabled(env))throw new ApiError('VOICE_NOT_CONFIGURED',503);
   return path===BASE+'/speak'?await speak(request):await listen(request);
  }catch(e){const {code,status}=safeError(e);return json({error:code},status);}
 }};
}
