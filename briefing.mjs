// Read-only dashboard for exactly the existing two authenticated users.
// No external side effects, no new D1 migration; respects the legacy Telegram channel.
import {json} from './session.mjs';

const BAD_STATES=new Set(['failed','offline','approval_required']);
const ACTIVE_STATES=new Set(['queued','running','received','approval_required','offline']);
const DAY=86400000;
const clean=(value,limit=180)=>String(value??'').trim().slice(0,limit);
const formatBaghdadDate=now=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Baghdad',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
export function daysToDeadline(deadline,now=Date.now()){
 const input=String(deadline??'').slice(0,10);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(input))return null;
 const date=Date.parse(input+'T00:00:00Z');
 if(!Number.isFinite(date)||new Date(date).toISOString().slice(0,10)!==input)return null;
 const today=Date.parse(formatBaghdadDate(now)+'T00:00:00Z');
 return Math.round((date-today)/DAY);
}
export function buildBriefing({identity,jobs=[],approvals=0,tenders=[],now=Date.now(),jobsAvailable=true,tendersAvailable=true,telegramConfigured=false}){
 const events=[];
 const active=jobs.filter(j=>ACTIVE_STATES.has(j.state));
 const trouble=jobs.filter(j=>BAD_STATES.has(j.state));
 const near=tenders.map(t=>({...t,days:daysToDeadline(t.deadline??t.closing_date,now)}))
  .filter(t=>t.days!==null&&t.days>=0&&t.days<=7).sort((a,b)=>a.days-b.days).slice(0,12);
 for(const j of trouble.slice(0,8))events.push({
  id:'job:'+clean(j.job_id,90),kind:'job',severity:j.state==='failed'?'high':'medium',
  title:j.state==='approval_required'?'مهمة تنتظر موافقة':j.state==='offline'?'مهمة بانتظار الجهاز':'مهمة تحتاج مراجعة',
  detail:clean(j.title),at:Number(j.updated_at)||null
 });
 for(const t of near.slice(0,8))events.push({
  id:'tender:'+clean(t.id,90),kind:'tender',severity:t.days<=1?'high':'medium',
  title:t.days===0?'مناقصة موعدها اليوم':t.days===1?'مناقصة موعدها باچر':`مناقصة خلال ${t.days} أيام`,
  detail:clean(t.title,220),at:null
 });
 return {
  at:new Date(now).toISOString(),
  role:identity.role,
  audience:identity.role==='owner'?'all_authorized_jobs':'own_jobs',
  sources:{jobs:jobsAvailable,tenders:tendersAvailable,telegram:telegramConfigured?'configured_unverified':'not_configured'},
  counts:{active_jobs:active.length,attention_jobs:trouble.length,pending_approvals:identity.role==='owner'?approvals:null,urgent_tenders:near.filter(t=>t.days<=2).length},
  events:events.slice(0,16),
  // Headline only uses verifiable records. No imagined status or fabricated company metrics.
  morning:jobsAvailable&&tendersAvailable?
   `صباح الخير. عدنا ${active.length} مهام فعّالة و${trouble.length} تحتاج متابعة، و${near.length} مناقصات تنتهي خلال سبعة أيام.`:
   'التقرير جزئي لأن بعض مصادر الشركة ما رجعت بيانات. راجع حالة الربط.'
 };
}
export async function briefingFetch(req,{auth,store,businessPorts,telegramConfigured=false,now=()=>Date.now()}){
 if(req.method!=='GET')return json({error:'METHOD_NOT_ALLOWED'},405);
 const who=await auth.verify(req);
 let jobs=[],tenders=[],approvals=0,jobsAvailable=true,tendersAvailable=true;
 try{
  const db=store.db;
  if(who.role==='owner'){
   const response=await db.prepare('SELECT job_id,title,state,updated_at FROM aqex_jobs ORDER BY updated_at DESC LIMIT 120').all();
   jobs=response.results||[];
   const count=await db.prepare("SELECT COUNT(*) AS count FROM aqex_approvals WHERE state='pending'").first();
   approvals=Number(count?.count)||0;
  }else{
   const response=await db.prepare('SELECT job_id,title,state,updated_at FROM aqex_jobs WHERE user_id=? ORDER BY updated_at DESC LIMIT 120').bind(who.userId).all();
   jobs=response.results||[];
  }
 }catch{jobsAvailable=false;}
 try{tenders=await businessPorts.listTenders();if(!Array.isArray(tenders))throw Error('NOT_LIST');}
 catch{tendersAvailable=false;}
 return json(buildBriefing({identity:who,jobs,approvals,tenders,now:now(),jobsAvailable,tendersAvailable,telegramConfigured}));
}
