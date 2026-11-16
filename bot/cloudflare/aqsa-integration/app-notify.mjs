/**
 * In-app notifications (bell) for the V3 app. OFF unless AQSA_APP_NOTIFY=1 (then every function here is a no-op for the in-app part and
 * the Telegram thunk still runs exactly as before).
 *
 *   notifyEvent(env,{kind,audience,title,body,link,key,company},{telegram})  <- the single choke point (TG-0)
 *   GET  /api/aqsa/v1/app/notifications[?limit=&summary=1]   -> {ok,unread,items:[{id,kind,title,body,link,at,read}]}
 *   POST /api/aqsa/v1/app/notifications/read {ids?:[...],all?:true} (Origin + CSRF)
 *
 * Storage: KV only (no D1 migration). One bounded list per scope+company: owner (everything) and manager (audience manager|both).
 * Read state is per user (userId) and company, so Harith and Hussein never share «read». Admin kinds can only reach the owner.
 * Hook for other channels (e.g. Web Push): addNotifySink(fn) -> fn(env,item,{scopes}) is called after the item is stored.
 */
import {json} from './session.mjs';
import {ApiError,safeError} from '../aqsa-executor/validation.mjs';

export const NOTIFY_MAX=100;
const READ_IDS_MAX=300;
const TTL=60*86400;
/** kind -> {admin: reaches the owner only}. Unknown kinds are refused (never invent a category at a call site). */
export const NOTIFY_KINDS=Object.freeze({
 study_ready:{},print_ready:{},print_returned:{admin:false},tender_new:{},daily_brief:{},decision_made:{},
 laptop_result:{},guarantee_due:{},outcome_question:{},
 laptop_offline:{admin:true},laptop_online:{admin:true},health:{admin:true},backup_failed:{admin:true},security:{admin:true},approval_pending:{admin:true}
});
const AUDIENCES=['owner','manager','both'];
const sinks=[];
/** Extra channels (Web Push...). Errors in a sink never reach the caller. Returns a remover. */
export function addNotifySink(fn){
 if(typeof fn!=='function')throw new Error('NOTIFY_SINK_REQUIRED');
 sinks.push(fn);return ()=>{const i=sinks.indexOf(fn);if(i>=0)sinks.splice(i,1);};
}
export const notifyEnabled=env=>env?.AQSA_APP_NOTIFY==='1'&&!!env?.OFFICE_KV;
const listKey=(scope,company)=>'appn:v1:'+scope+':'+company;
const readKey=(userId,company)=>'appn:rs:v1:'+String(userId).slice(0,64)+':'+company;
const clip=(v,n)=>String(v??'').replace(/\s+/g,' ').trim().slice(0,n);
const safeLink=l=>typeof l==='string'&&/^#\/[\w\-/%.]{0,200}$/.test(l)?l:'';
const parse=raw=>{try{const v=raw?JSON.parse(raw):[];return Array.isArray(v)?v:[];}catch{return [];}};
const idFor=key=>String(key).replace(/[^\w.-]+/g,'_').slice(0,80);

const effectiveAudience=(kind,audience)=>NOTIFY_KINDS[kind]?.admin?'owner':(AUDIENCES.includes(audience)?audience:'both');
/** owner list holds all; manager list holds only audience manager|both (so an owner-only event never lands in it). */
const scopesStored=(kind,audience)=>{const a=effectiveAudience(kind,audience);return a==='owner'?['owner']:['owner','manager'];};

/** Record one in-app event. Never throws. Returns the stored item, or null (flag off / invalid / duplicate). */
export async function recordEvent(env,ev){
 try{
  if(!notifyEnabled(env))return null;
  const kind=ev?.kind;
  if(!NOTIFY_KINDS[kind])return null;
  const title=clip(ev.title,120);
  if(!title)return null;
  const company=clip(ev.company||env.AQSA_COMPANY_ID||'default',64);
  const at=Date.now();
  const audience=effectiveAudience(kind,ev.audience);
  const id=ev.key?idFor(ev.key):kind+'-'+at.toString(36)+Math.random().toString(36).slice(2,6);
  const item={id,kind,audience,title,body:clip(ev.body,400),link:safeLink(ev.link),at,company};
  let stored=false;
  for(const scope of scopesStored(kind,audience)){
   const k=listKey(scope,company),list=parse(await env.OFFICE_KV.get(k));
   if(list.some(x=>x&&x.id===id))continue; // dedupe by key
   list.unshift(item);
   await env.OFFICE_KV.put(k,JSON.stringify(list.slice(0,NOTIFY_MAX)),{expirationTtl:TTL});
   stored=true;
  }
  if(!stored)return null;
  for(const s of [...sinks])try{await s(env,item,{scopes:scopesStored(kind,audience)});}catch(e){console.warn('NOTIFY_SINK_FAILED',e?.message);}
  return item;
 }catch(e){console.warn('NOTIFY_RECORD_FAILED',e?.message);return null;}
}

/**
 * The one function every operational event goes through. In-app record first (best effort), then the SAME Telegram send as before
 * (the `telegram` thunk is the unchanged call site code; its result/exception pass straight through).
 */
export async function notifyEvent(env,ev,{telegram}={}){
 const item=await recordEvent(env,ev);
 const result=typeof telegram==='function'?await telegram():undefined;
 return {item,telegram:result};
}

// ---------- API ----------
const scopeOf=who=>who.role==='owner'?'owner':'manager';
async function readState(kv,userId,company){
 try{const v=JSON.parse((await kv.get(readKey(userId,company)))||'null');
  return {all_at:Number(v?.all_at)||0,ids:Array.isArray(v?.ids)?v.ids.map(String):[]};}catch{return {all_at:0,ids:[]};}
}
const isRead=(item,st)=>item.at<=st.all_at||st.ids.includes(item.id);
async function readJson(req){
 if(req.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()!=='application/json')throw new ApiError('JSON_REQUIRED',415);
 const text=await req.text();if(text.length>8*1024)throw new ApiError('PAYLOAD_TOO_LARGE',413);
 try{const v=JSON.parse(text);if(!v||typeof v!=='object'||Array.isArray(v))throw 0;return v;}catch{throw new ApiError('BAD_JSON',400);}
}
export function createAppNotifyApi({verifySession,kv}){
 if(typeof verifySession!=='function'||!kv?.get)throw new Error('APP_NOTIFY_DEPENDENCIES_REQUIRED');
 return {async fetch(req){
  const url=new URL(req.url),path=url.pathname;
  if(path!=='/api/aqsa/v1/app/notifications'&&path!=='/api/aqsa/v1/app/notifications/read')return null;
  try{
   if(path.endsWith('/read')){
    if(req.method!=='POST')return json({error:'METHOD_NOT_ALLOWED'},405);
    const who=await verifySession(req,{mutation:true}),company=who.companyId;
    const b=await readJson(req);
    const list=parse(await kv.get(listKey(scopeOf(who),company)));
    const st=await readState(kv,who.userId,company);
    if(b.all===true){st.all_at=Math.max(st.all_at,...list.map(x=>x.at),0);st.ids=[];}
    else if(Array.isArray(b.ids)){
     for(const id of b.ids.slice(0,50))if(typeof id==='string'&&list.some(x=>x.id===id)&&!st.ids.includes(id))st.ids.unshift(id);
    }else throw new ApiError('BAD_REQUEST',400);
    st.ids=st.ids.slice(0,READ_IDS_MAX);
    await kv.put(readKey(who.userId,company),JSON.stringify(st),{expirationTtl:TTL});
    return json({ok:true,unread:list.filter(x=>!isRead(x,st)).length});
   }
   if(req.method!=='GET')return json({error:'METHOD_NOT_ALLOWED'},405);
   const who=await verifySession(req,{mutation:false}),company=who.companyId;
   const list=parse(await kv.get(listKey(scopeOf(who),company)));
   const st=await readState(kv,who.userId,company);
   const unread=list.filter(x=>!isRead(x,st)).length;
   if(url.searchParams.get('summary')==='1')return json({ok:true,unread});
   const limit=Math.min(Math.max(Number(url.searchParams.get('limit'))||50,1),NOTIFY_MAX);
   return json({ok:true,unread,items:list.slice(0,limit).map(x=>({id:x.id,kind:x.kind,title:x.title,body:x.body,link:x.link,at:x.at,read:isRead(x,st)}))});
  }catch(e){const {code,status}=safeError(e);return json({error:code},status);}
 }};
}
