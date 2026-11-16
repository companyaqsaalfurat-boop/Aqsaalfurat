/**
 * «جاهز للطباعة» — ONE core shared by Telegram (pcpr:<token> button, worker.js printButton) and the app session endpoints (TG-2).
 * The package record lives in KV `pp:<token>` (written by worker.js officeDone when the laptop finishes building a package).
 *
 *   GET  /api/aqsa/v1/app/print-ready                       -> {ok,items:[{token,title,at}]}
 *   POST /api/aqsa/v1/app/print-ready/<token>/print         (Origin + CSRF, op.print)  == pressing «✅ اطبعه»
 *   POST /api/aqsa/v1/app/print-ready/<token>/return {note} (Origin + CSRF, op.print)  == «↩️ رجّعه للتعديل»
 *
 * Honesty: «print» only SENDS the signed printpath job to the laptop; the package is never reported as printed here. The laptop's own
 * result («انطبع» only when Windows confirms) comes back through the existing laptop-result path.
 * With AQSA_APP_NOTIFY off nothing is tracked: the Telegram button behaves exactly as before (repeat presses re-send).
 * With it on, the first press (from either channel) claims the package; the second gets ALREADY («انعالج قبل»).
 */
import {json} from './session.mjs';
import {ApiError,safeError} from '../aqsa-executor/validation.mjs';
import {canSession,isFullOperator} from './policy.mjs';
import {notifyEnabled,notifyEvent} from './app-notify.mjs';

const TTL=14*86400;
const IDX='pp:idx';
const IDX_MAX=30;
const TOKEN_RE=/^[\w-]{1,40}$/; // as permissive as the old Telegram lookup (tokens are Date.now().toString(36)+4 random chars)
const parse=(raw,d)=>{try{const v=raw?JSON.parse(raw):d;return v??d;}catch{return d;}};
const baseName=p=>String(p||'').split(/[\\/]/).filter(Boolean).pop()||'حزمة';

export async function loadPackage(env,token){
 if(!env.OFFICE_KV||!TOKEN_RE.test(String(token)))return null;
 const rec=parse(await env.OFFICE_KV.get('pp:'+token),null);
 return rec&&typeof rec==='object'&&typeof rec.path==='string'?rec:null;
}
const savePackage=(env,token,rec)=>env.OFFICE_KV.put('pp:'+token,JSON.stringify(rec),{expirationTtl:TTL});

/** Called by officeDone when it creates the token. Flag off: the record is exactly the old {path,chats}. */
export async function registerPackage(env,{token,path,chats,company}){
 const rec={path,chats};
 if(notifyEnabled(env)){
  Object.assign(rec,{at:Date.now(),title:baseName(path).slice(0,120),company:company||env.AQSA_COMPANY_ID||'default',status:'waiting'});
  try{
   const idx=parse(await env.OFFICE_KV.get(IDX),[]);
   idx.unshift(token);
   await env.OFFICE_KV.put(IDX,JSON.stringify(idx.slice(0,IDX_MAX)),{expirationTtl:TTL});
  }catch(e){console.warn('PRINT_INDEX_FAILED',e?.message);}
 }
 await savePackage(env,token,rec);
 return rec;
}

/**
 * The shared print core. `sendPrint(rec,actor)` is supplied by worker.js (the same function the Telegram button always used:
 * live signed printpath job, or the legacy queue when that is still enabled) and returns {ok,error?}.
 * actor = {kind:'tg'|'app', id, label, owner:boolean}
 */
export async function printReadyPackage(env,{token,actor,sendPrint}){
 const rec=await loadPackage(env,token);
 if(!rec)return {ok:false,code:'NOT_FOUND'};
 const track=notifyEnabled(env);
 if(track&&rec.status&&rec.status!=='waiting')return {ok:false,code:'ALREADY',status:rec.status};
 if(track)await savePackage(env,token,{...rec,status:'sending',by:actor.label,claimed_at:Date.now()}); // claim before sending
 let sent;
 try{sent=await sendPrint(rec,actor);}catch(e){sent={ok:false,error:e?.message||'SEND_FAILED'};}
 if(!sent?.ok){
  if(track)await savePackage(env,token,{...rec,status:'waiting'}); // nothing was sent: the package stays waiting
  return {ok:false,code:'SEND_FAILED',error:sent?.error||'SEND_FAILED'};
 }
 if(track)await savePackage(env,token,{...rec,status:'sent',by:actor.label,sent_at:Date.now(),via:actor.kind});
 return {ok:true,code:'SENT'};
}

/** «↩️ رجّعه للتعديل» for a package (app only). Tells the owner so the rework request is not lost. */
export async function returnPackage(env,{token,actor,note,tellOwner}){
 const rec=await loadPackage(env,token);
 if(!rec)return {ok:false,code:'NOT_FOUND'};
 if(rec.status&&rec.status!=='waiting')return {ok:false,code:'ALREADY',status:rec.status};
 const clean=String(note||'').replace(/\s+/g,' ').trim().slice(0,300);
 await savePackage(env,token,{...rec,status:'returned',by:actor.label,note:clean,returned_at:Date.now()});
 await notifyEvent(env,{kind:'print_returned',audience:'owner',key:'pp-ret:'+token,title:'رجّعوا حزمة للتعديل',
  body:(rec.title||baseName(rec.path))+(clean?' — '+clean:''),link:'#/'},
  {telegram:typeof tellOwner==='function'?()=>tellOwner('↩️ '+actor.label+' رجّع حزمة للتعديل: '+(rec.title||baseName(rec.path))+(clean?'\nالملاحظة: '+clean:'')):undefined});
 return {ok:true,code:'RETURNED'};
}

/** Who may see/act on a package from the app: owner, a full operator (Hussein when SUHAIL_DIRECTOR_FULL=1), or the requester's own chat. */
export function canActOnPackage(env,who,rec,managerChat=''){
 if(who.role==='owner'||isFullOperator(who,env))return true;
 return !!managerChat&&Array.isArray(rec.chats)&&rec.chats.map(String).includes(String(managerChat));
}
export async function listPrintReady(env,{who,managerChat=''}){
 if(!notifyEnabled(env))return [];
 const out=[];
 for(const token of parse(await env.OFFICE_KV.get(IDX),[]).slice(0,IDX_MAX)){
  const rec=await loadPackage(env,token);
  if(!rec||(rec.status&&rec.status!=='waiting'))continue;
  if(rec.company&&who.companyId&&rec.company!==who.companyId)continue;
  if(!canActOnPackage(env,who,rec,managerChat))continue;
  out.push({token,title:rec.title||baseName(rec.path),at:rec.at||null});
 }
 return out;
}

const TG_LIKE={
 NOT_FOUND:[404,'الحزمة انتهت أو مو موجودة'],ALREADY:[409,'انعالجت قبل'],SEND_FAILED:[502,'ما انرسل للطابعة']
};
async function readJson(req){
 if(req.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()!=='application/json')throw new ApiError('JSON_REQUIRED',415);
 const text=await req.text();if(text.length>4*1024)throw new ApiError('PAYLOAD_TOO_LARGE',413);
 try{const v=JSON.parse(text);if(!v||typeof v!=='object'||Array.isArray(v))throw 0;return v;}catch{throw new ApiError('BAD_JSON',400);}
}
export function createAppPrintApi({env,verifySession,policyEnv={},sendPrint,managerChat=async()=>'',tellOwner}){
 if(typeof verifySession!=='function'||typeof sendPrint!=='function')throw new Error('APP_PRINT_DEPENDENCIES_REQUIRED');
 return {async fetch(req){
  const path=new URL(req.url).pathname;
  const m=/^\/api\/aqsa\/v1\/app\/print-ready(?:\/([a-z0-9]{6,24})\/(print|return))?$/.exec(path);
  if(!m)return null;
  try{
   if(!m[1]){
    if(req.method!=='GET')return json({error:'METHOD_NOT_ALLOWED'},405);
    const who=await verifySession(req,{mutation:false});
    if(!canSession(who,'op.print',policyEnv))return json({error:'NOT_AUTHORIZED'},403);
    return json({ok:true,items:await listPrintReady(env,{who,managerChat:await managerChat()})});
   }
   if(req.method!=='POST')return json({error:'METHOD_NOT_ALLOWED'},405);
   const who=await verifySession(req,{mutation:true});
   if(!canSession(who,'op.print',policyEnv))return json({error:'NOT_AUTHORIZED'},403);
   const rec=await loadPackage(env,m[1]);
   if(!rec)return json({ok:false,error:'NOT_FOUND',message:TG_LIKE.NOT_FOUND[1]},404);
   if(!canActOnPackage(env,who,rec,await managerChat()))return json({ok:false,error:'NOT_AUTHORIZED',message:'الحزمة مو إلك'},403);
   const actor={kind:'app',id:String(who.userId),label:who.role==='owner'?'حارث':'المدير',owner:who.role==='owner'};
   const r=m[2]==='print'
    ?await printReadyPackage(env,{token:m[1],actor,sendPrint})
    :await returnPackage(env,{token:m[1],actor,note:(await readJson(req)).note,tellOwner});
   if(r.ok)return json({ok:true,code:r.code,message:r.code==='SENT'?'انرسل للطابعة. «انطبع» يطلع بس لمّا ويندوز يؤكد.':'انرجّعت للتعديل'});
   const [status,message]=TG_LIKE[r.code]||[500,'ما اشتغل'];
   return json({ok:false,error:r.code,message:r.code==='SEND_FAILED'&&r.error?message+': '+r.error:message},status);
  }catch(e){const {code,status}=safeError(e);return json({error:code},status);}
 }};
}
