/**
 * صوت سُهيل عبر OpenAI: السمع (صوت ← نص) والحچي (نص ← صوت)، والحچي العادي لمّا ماكو أمر مفهوم.
 * لحارث والمدير بس، بجلسة موثّقة وCSRF، ويه سقف يومي حتى ما يصرف أكثر من المتفق عليه.
 * يشتغل إذا OPENAI_API_KEY موجود؛ SUHAIL_VOICE=off يطفيه. ماكو تخزين للصوت ولا للنص.
 */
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

const CHAT_MODEL='gpt-4o-mini';
// سُهيل يحچي بس: ما ينفذ شي، وما يخترع أرقام ولا مناقصات. الأوامر الحقيقية تمر بطريقها الموثّق.
function chatSystem(role){
 const who=role==='director'?'الأستاذ حسين حمود عبد، المدير المفوض':'حارث، اللي يدير ملفات المناقصات';
 return 'انت «سُهيل»، مساعد مكتب شركة أقصى الفرات للمقاولات والتجارة العامة بكركوك. تحچي ويه '+who+'. '+
  'احچي باللهجة العراقية، قصير وواضح (جملة لثلاث جمل)، لأن كلامك ينقرا بالصوت: لا تستعمل قوائم ولا رموز ولا إيموجي. '+
  'كون ودود ومحترم، وجاوب الحچي العادي (السلام، الحال، الشكر، الأسئلة العامة) بشكل طبيعي. '+
  'انت ما تنفذ أي شي بهالحچي: ما تطبع، ما ترسل، ما تسجل قرار، وما تعرف بيانات المناقصات إلا من الأوامر. '+
  'لا تخترع أرقام ولا أسماء مناقصات ولا مواعيد. إذا الطلب شغل، دلّه على الأمر المناسب بالحرف، مثل: '+
  '«اعرض المناقصات»، «مناقصات كركوك»، «افتح مناقصة 2»، «حللها»، «شنو الإشعارات»، «رجعني». '+
  'قرار ندخل لو لا للمدير من شاشة القرارات، والطباعة بموافقة المدير بالتلغرام.';
}

const json=(obj,status=200)=>new Response(JSON.stringify(obj),{status,headers:{
 'content-type':'application/json; charset=utf-8','cache-control':'private, no-store','x-content-type-options':'nosniff'}});

export function voiceEnabled(env){
 return typeof env?.OPENAI_API_KEY==='string'&&env.OPENAI_API_KEY.trim().length>=20&&
  String(env.SUHAIL_VOICE||'').toLowerCase()!=='off';
}

export function createVoiceApi({env,kv=null,verifySession,fetchImpl=fetch,now=()=>Date.now()}){
 if(typeof verifySession!=='function')throw new Error('CANONICAL_AUTH_REQUIRED');
 const limits={
  chars:Number(env?.SUHAIL_VOICE_DAILY_CHARS)||20000,   // الحچي: ~20 دقيقة باليوم
  clips:Number(env?.SUHAIL_VOICE_DAILY_CLIPS)||200,     // السمع: مقاطع باليوم (كل مقطع لحد دقيقة)
  chats:Number(env?.SUHAIL_CHAT_DAILY)||300             // الحچي العادي: ردود باليوم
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

 async function chat(req,who){
  if(req.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()!=='application/json')throw new ApiError('JSON_REQUIRED',415);
  const raw=await req.text();
  if(raw.length>12000)throw new ApiError('PAYLOAD_TOO_LARGE',413);
  let body;try{body=JSON.parse(raw);}catch{throw new ApiError('BAD_JSON',400);}
  const text=String(body?.text||'').trim().slice(0,800);
  if(!text)throw new ApiError('TEXT_REQUIRED',400);
  // آخر 6 رسائل بس، نص بس، بدورين ثابتين (المستخدم وسُهيل)
  const history=(Array.isArray(body?.history)?body.history:[]).slice(-6)
   .filter(m=>m&&['user','assistant'].includes(m.role)&&typeof m.content==='string')
   .map(m=>({role:m.role,content:m.content.slice(0,600)}));
  await spend('chats',1);
  const res=await fetchImpl('https://api.openai.com/v1/chat/completions',{method:'POST',
   headers:{authorization:'Bearer '+env.OPENAI_API_KEY.trim(),'content-type':'application/json'},
   body:JSON.stringify({model:env.SUHAIL_CHAT_MODEL||CHAT_MODEL,max_tokens:220,
    messages:[{role:'system',content:chatSystem(who.role)},...history,{role:'user',content:text}]})});
  if(!res.ok)throw new ApiError(res.status===429?'VOICE_PROVIDER_BUSY':'VOICE_PROVIDER_FAILED',502);
  const data=await res.json().catch(()=>null);
  const reply=String(data?.choices?.[0]?.message?.content||'').trim().slice(0,1200);
  if(!reply)throw new ApiError('VOICE_PROVIDER_FAILED',502);
  return json({reply});
 }

 return {async fetch(request){
  const path=new URL(request.url).pathname;
  if(![BASE+'/status',BASE+'/speak',BASE+'/listen',BASE+'/chat'].includes(path))return null;
  try{
   const who=await auth(request);
   if(path===BASE+'/status'){
    if(request.method!=='GET')throw new ApiError('METHOD_NOT_ALLOWED',405);
    return json({enabled:voiceEnabled(env)});
   }
   if(request.method!=='POST')throw new ApiError('METHOD_NOT_ALLOWED',405);
   if(!voiceEnabled(env))throw new ApiError('VOICE_NOT_CONFIGURED',503);
   if(path===BASE+'/chat')return await chat(request,who);
   return path===BASE+'/speak'?await speak(request):await listen(request);
  }catch(e){const {code,status}=safeError(e);return json({error:code},status);}
 }};
}
