/**
 * V3-5b: GET /api/aqsa/v1/app/home — «شنو لازم أسوي هسة» for the manager's new app. READ ONLY: no writes, no AI calls,
 * one KV read per KV source (itp, ai:jobs, dec:list) and one D1 query per D1 source. OFF (404, before any session or
 * read) unless AQSA_APP_V3_ENABLED=1.
 *
 * Source -> section -> capability (the same can() table the rest of the site uses, with the env's active policy):
 *   itp (KV, syncItp + rating)      -> new_green, closing dates in upcoming     op.tenders.read   (owner + director, both policies)
 *   ai:jobs (KV, tender_analysis)   -> decisions_waiting (study ready)           op.tenders.read
 *   dec:list (KV) + aqsa_decisions  -> removes tenders already decided / skipped op.tenders.read
 *   aqsa_tender_register (D1)       -> register closing dates in upcoming        op.register       (legacy: owner only; V2: both)
 *   aqsa_expiries (D1)              -> guarantee_expiry in upcoming              op.register  (+ TENDER_REGISTER_ENABLED)
 *   print approvals                 -> print_waiting: «✅ اطبعه» lives in Telegram/Apps Script only -> telegram_only
 * A role without op.register still gets upcoming (tender closing dates only) and `partial` says what is missing.
 * Company isolation: D1 sources are filtered by the session company. The KV sources (itp, ai:jobs, dec:list) are
 * single-company system feeds today (no company key), the same as the existing /tenders and workspace routes.
 * Output never carries tokens, job/session ids or amounts: only tender ids, titles, entities and dates.
 */
import {json} from './session.mjs';
import {safeError} from '../aqsa-executor/validation.mjs';
import {can} from './policy.mjs';

const WINDOW_DAYS=30,GREEN_MAX=5,ITEMS_MAX=10,UPCOMING_MAX=20,TENDER=/^[\w-]{1,64}$/;
const CTRL=/[\u0000-\u001f\u007f]/g;
const txt=(v,n)=>String(v??'').replace(CTRL,' ').replace(/\s+/g,' ').trim().slice(0,n);
const unavailable=reason=>({available:false,reason,items:[]});
const missingTable=e=>/no such table|no such column/i.test(String(e?.message??e));

/** Baghdad (UTC+3) calendar day of an instant, as YYYY-MM-DD. */
export const baghdadDay=nowSec=>new Date((nowSec+3*3600)*1000).toISOString().slice(0,10);
/** Whole days from the Baghdad today to an ISO date (YYYY-MM-DD...). null when not a date. */
export function daysLeft(date,nowSec){
 const d=/^(\d{4}-\d{2}-\d{2})/.exec(String(date??''))?.[1];
 if(!d||Number.isNaN(Date.parse(d+'T00:00:00Z')))return null;
 return Math.round((Date.parse(d+'T00:00:00Z')-Date.parse(baghdadDay(nowSec)+'T00:00:00Z'))/86400000);
}
const closeOf=x=>/^\d{4}-\d{2}-\d{2}/.test(String(x?.close??''))?String(x.close).slice(0,10):null;
const GOV={Kirkuk:'كركوك'};
const govOf=x=>txt(GOV[x?.gov]??x?.gov,80);
const idNum=id=>{const n=Number(id);return Number.isFinite(n)?n:0;};

export function parseItp(raw){
 if(!raw)throw new Error('SOURCE_EMPTY');
 const c=JSON.parse(raw);if(!c||!Array.isArray(c.items))throw new Error('SOURCE_INVALID');
 return c.items.filter(x=>x&&TENDER.test(String(x.id??'')));
}
export function parseJson(raw){if(!raw)return [];const v=JSON.parse(raw);return Array.isArray(v)?v:[];}

/** Tender ids the manager already decided (legacy list) or skipped. */
export function decidedSets(list){
 const decided=new Set(),skipped=new Set();
 for(const d of list)if(d&&TENDER.test(String(d.tender??''))){decided.add(String(d.tender));if(d.decision==='skip')skipped.add(String(d.tender));}
 return {decided,skipped};
}

/** Explicit verdict only (a line like «الحكم: لا ندخل»); anything else is 'unclear' — we never guess one. */
export function verdictOf(result){
 const line=/(?:الحكم|القرار|التوصية)[^\n]{0,60}/.exec(String(result??''))?.[0];
 if(!line)return 'unclear';
 if(/(?:لا|ما)\s+ندخل/.test(line))return 'skip';
 return /ندخل/.test(line)?'enter':'unclear';
}
export function headlineOf(result){
 const l=String(result??'').split('\n').map(x=>x.replace(/^[\s#>*\-•|]+/,'').replace(/[*_`]/g,'').trim()).find(x=>x.length>3);
 return l?txt(l,140):null;
}

export function buildDecisions({jobs,itp,decided,now}){
 const byTender=new Map();
 for(const j of jobs){
  if(!j||j.purpose!=='tender_analysis'||j.status!=='done'||typeof j.result!=='string'||!j.result.trim())continue;
  const id=String(j.ref?.tender??'');if(!TENDER.test(id)||decided.has(id))continue;
  const at=Number(j.done_at??j.upd??j.at??0),prev=byTender.get(id);
  if(!prev||at>=prev.at)byTender.set(id,{j,at});
 }
 const meta=new Map((itp||[]).map(x=>[String(x.id),x]));
 const items=[...byTender].map(([id,{j,at}])=>{
  const m=meta.get(id),verdict=verdictOf(j.result);
  return {at,item:{tender_id:id,title:txt(m?.title||j.title,200),entity:txt(m?.entity,150),closing:m?closeOf(m):null,
   study:{ready:true,verdict,headline:headlineOf(j.result)}}};
 }).sort((a,b)=>b.at-a.at).slice(0,ITEMS_MAX).map(x=>x.item);
 return items;
}

export function buildNewGreen({itp,skipped,now}){
 const eligible=itp.filter(x=>x.rating?.color==='green'&&!skipped.has(String(x.id))&&txt(x.title,10)
  &&(()=>{const d=daysLeft(closeOf(x),now);return d!==null&&d>=0;})());
 eligible.sort((a,b)=>String(b.publish||'').localeCompare(String(a.publish||''))||idNum(b.id)-idNum(a.id));
 return {total:eligible.length,items:eligible.slice(0,GREEN_MAX).map(x=>({id:String(x.id),title:txt(x.title,200),entity:txt(x.entity,150),
  governorate:govOf(x),closing:closeOf(x),rating:'green'}))};
}

export function buildUpcoming({itp,skipped,register,expiries,now}){
 const out=[],seen=new Set();
 // ours=true: شي يخص الشركة فعلاً (مناقصة بسجلنا أو كفالة). بس هذني ينحسبون بـ «شغلات تنتظرك».
 const push=(kind,date,title,detail,key,ours)=>{
  const d=daysLeft(date,now);if(d===null||d<0||d>WINDOW_DAYS||seen.has(key))return;
  seen.add(key);out.push({kind,date:String(date).slice(0,10),days_left:d,title:txt(title,200),detail:txt(detail,200),ours:ours===true});
 };
 for(const t of register??[])if(!['won','lost','cancelled','submitted','opened'].includes(t.stage)&&!skipped.has(String(t.tender_id)))
  push('closing',t.closing_date,t.title,t.entity,'c:'+t.tender_id,true);
 // من المنصة: بس اللي تقييمها 🟢 (تناسبنا)؛ مو كل مناقصات العراق (كانت تطلع «20 شغلة» غلط).
 for(const x of itp??[])if(x.rating?.color==='green'&&!skipped.has(String(x.id)))push('closing',closeOf(x),x.title,x.entity,'c:'+x.id,false);
 for(const e of expiries??[])if(e.kind==='guarantee')push('guarantee_expiry',e.expiry_date,'كفالة '+e.ref,'تنتهي الكفالة','g:'+e.ref,true);
 return out.sort((a,b)=>a.days_left-b.days_left||a.kind.localeCompare(b.kind)).slice(0,UPCOMING_MAX);
}

/**
 * @param verifySession async (req)=>identity (throws ApiError 401 when invalid; read mode, no CSRF)
 * @param kv OFFICE_KV   @param db AQSA_LIVE_DB (may be null)   @param flags {AQSA_APP_V3_ENABLED,ITP_RATING_ENABLED,TENDER_REGISTER_ENABLED}
 */
export function createAppHomeApi({verifySession,kv,db,flags={},policyEnv={},printReady=null,now=()=>Math.floor(Date.now()/1000)}){
 if(typeof verifySession!=='function')throw Error('APP_HOME_PORTS_REQUIRED');
 const on=k=>flags[k]==='1';
 const safely=async fn=>{try{return {ok:true,v:await fn()};}catch{return {ok:false};}};
 return {async fetch(req){
  const url=new URL(req.url);
  if(url.pathname!=='/api/aqsa/v1/app/home')return null;
  if(!on('AQSA_APP_V3_ENABLED'))return json({error:'NOT_FOUND'},404);
  try{
   if(req.method!=='GET')return json({error:'METHOD_NOT_ALLOWED'},405);
   const who=await verifySession(req),t=now(),cap=c=>can(who,c,policyEnv);
   const readOk=cap('op.tenders.read'),regOk=cap('op.register'),regOn=on('TENDER_REGISTER_ENABLED')&&!!db?.prepare;
   const company=who.companyId;
   const kvGet=k=>kv?.get?kv.get(k):Promise.reject(new Error('NO_KV'));
   const [itpR,jobsR,decR,d1R,regR,expR]=await Promise.all([
    readOk?safely(async()=>parseItp(await kvGet('itp'))):null,
    readOk?safely(async()=>parseJson(await kvGet('ai:jobs'))):null,
    readOk?safely(async()=>parseJson(await kvGet('dec:list'))):null,
    readOk&&db?.prepare?safely(async()=>(await db.prepare('SELECT DISTINCT tender_id FROM aqsa_decisions WHERE company_id=?').bind(company).all()).results??[]):null,
    regOk&&regOn?safely(async()=>(await db.prepare(`SELECT tender_id,title,entity,closing_date,stage FROM aqsa_tender_register
      WHERE company_id=? AND closing_date BETWEEN ? AND date(?,'+30 days') LIMIT 100`).bind(company,baghdadDay(t),baghdadDay(t)).all()).results??[]):null,
    regOk&&regOn?safely(async()=>(await db.prepare(`SELECT ref,kind,expiry_date FROM aqsa_expiries
      WHERE company_id=? AND expiry_date BETWEEN ? AND date(?,'+30 days') ORDER BY expiry_date LIMIT 100`).bind(company,baghdadDay(t),baghdadDay(t)).all()).results??[]):null
   ]);
   const sections={};
   const {decided,skipped}=decR?.ok?decidedSets(decR.v):{decided:new Set(),skipped:new Set()};
   for(const r of d1R?.ok?d1R.v:[])if(r?.tender_id)decided.add(String(r.tender_id));
   const partial=[];

   if(!readOk)sections.decisions_waiting=unavailable('not_permitted');
   else if(!jobsR.ok||!decR.ok)sections.decisions_waiting=unavailable('source_unavailable');
   else{
    const items=buildDecisions({jobs:jobsR.v,itp:itpR.ok?itpR.v:[],decided,now:t});
    sections.decisions_waiting={available:true,items,...(d1R&&!d1R.ok?{partial:['decisions_db_unavailable']}:{})};
   }

   // TG-2: with AQSA_APP_NOTIFY the packages waiting for «اطبعه» show here (shared print core); otherwise they stay Telegram-only.
   if(typeof printReady!=='function')sections.print_waiting={available:false,reason:'telegram_only',items:[]};
   else if(!cap('op.print'))sections.print_waiting=unavailable('not_permitted');
   else{
    const pr=await safely(()=>printReady(who));
    sections.print_waiting=pr.ok?{available:true,items:pr.v.map(x=>({token:x.token,title:x.title,at:x.at}))}:unavailable('source_unavailable');
   }

   if(!readOk)sections.new_green={...unavailable('not_permitted'),total:0};
   else if(!on('ITP_RATING_ENABLED')&&!on('ITP_RATING_COMPUTE'))sections.new_green={...unavailable('flag_off'),total:0};
   else if(!itpR.ok||!decR.ok)sections.new_green={...unavailable('source_unavailable'),total:0};
   else sections.new_green={available:true,...buildNewGreen({itp:itpR.v,skipped,now:t})};

   if(!readOk)sections.upcoming=unavailable('not_permitted');
   else{
    if(!itpR.ok)partial.push('tender_closings_unavailable');
    if(!regOk)partial.push('guarantee_expiry:not_permitted');
    else if(!regOn)partial.push('guarantee_expiry:flag_off');
    else{if(!regR.ok)partial.push('register_unavailable');if(!expR.ok)partial.push('guarantee_expiry:source_unavailable');}
    if(!itpR.ok&&(!regR?.ok))sections.upcoming=unavailable('source_unavailable');
    else sections.upcoming={available:true,items:buildUpcoming({itp:itpR.ok?itpR.v:[],skipped,register:regR?.ok?regR.v:[],expiries:expR?.ok?expR.v:[],now:t}),
     ...(partial.length?{partial}:{})};
   }

   const todo=(sections.decisions_waiting.items?.length??0)+(sections.print_waiting.items?.length??0)
    +(sections.upcoming.items?.filter(x=>x.ours&&x.days_left<=7).length??0);
   return json({ok:true,role:who.role,now:new Date(t*1000).toISOString(),sections,counts:{todo}});
  }catch(e){const {code,status}=safeError(e);return json({error:code},status);}
 }};
}
