/**
 * «مشروع مناقصة» — المرحلة 1 (قراءة فقط) من docs/TENDER_WORKSPACE_DESIGN_AR.md.
 *
 *   GET /api/aqsa/v1/tenders/<tender_id>/workspace      op.tenders.read (+ صلاحية كل قسم)
 *
 * OFF (404 NOT_FOUND، بدون أي استعلام) unless SUHAIL_TENDER_WORKSPACE==='1'. لا هجرات، لا كتابة، لا POST.
 * السجل (aqsa_tender_register) هو المرساة؛ كل قسم يُحسب لحاله بـ Promise.allSettled، وفشله لا يُسقط الباقي.
 * ما يطلع بالرد: أسرار، binding_hash، lease_token، params_json، نص الدراسة الكامل، روابط R2، أرقام حسابات، أجور.
 */
import {json} from './session.mjs';
import {ApiError,safeError} from '../aqsa-executor/validation.mjs';
import {can,requireCapability} from './policy.mjs';
import {verifyPackageAuthorization,PACKAGE_PURPOSE} from './decisions.mjs';
import {readGateState} from './decision-gate.mjs';
import {summarizeCosts} from '../aqsa-executor/tender-costs.mjs';
import {createD1EvidenceStore} from '../suhail-memory/evidence.mjs';
import {createPricingStore} from '../suhail-pricing/store.mjs';

const TENDER=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/;
const ROUTE=/^\/api\/aqsa\/v1\/tenders\/([^/]+)\/workspace$/;
const LIST_MAX=20,TEXT_MAX=300,BODY_MAX=64*1024,KV_MAX=1_500_000,JOBS_TTL_MS=60_000;
/** نفس حدود bot/laptop/factory/engine/checker.py: ≥20% بالاتجاهين مستبعد (م13/ثالثاً/أ). */
export const WARN_PCT=15,EXCLUDE_PCT=20;

const missingTable=e=>/no such table|no such column/i.test(String(e?.message??e));
// أي نص يطلع للمتصفح: بدون محارف تحكم، مقصوص، وأرقام طويلة/IBAN تنحجب (القوالب بيها حسابات مصرفية).
const IBAN=/\b[A-Za-z]{2}\d{2}[A-Za-z0-9]{10,30}\b/g,LONG_DIGITS=/\d(?:[ -]?\d){11,}/g;
export function clean(v,max=TEXT_MAX){
 if(v===null||v===undefined)return '';
 return String(v).replace(/[\u0000-\u001f\u007f]/g,' ').replace(IBAN,'[محجوب]').replace(LONG_DIGITS,'[محجوب]').trim().slice(0,max);
}
const num=v=>Number.isSafeInteger(v)&&v>=0?v:null;
const cap=(list,n=LIST_MAX)=>({items:list.slice(0,n),truncated:list.length>n});

/** انحراف السعر عن التخميني بحساب صحيح (بدون كسور عشرية): <15 ok، 15–<20 warn، ≥20 excluded بالاتجاهين. */
export function deviation(total,estimate){
 if(!Number.isSafeInteger(total)||!Number.isSafeInteger(estimate)||estimate<=0||total<0)return {deviation_pct:null,band:null};
 const diff100=(total-estimate)*100,abs=Math.abs(diff100);
 const band=abs>=estimate*EXCLUDE_PCT?'excluded':abs>=estimate*WARN_PCT?'warn':'ok';
 return {deviation_pct:Math.round(diff100*100/estimate)/100,band};
}
const baghdad=nowSec=>new Date((nowSec+3*3600)*1000).toISOString();
export function daysLeft(closing,nowSec){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(closing??''))return null;
 return Math.floor((Date.parse(closing+'T00:00:00Z')-Date.parse(baghdad(nowSec).slice(0,10)+'T00:00:00Z'))/86400000);
}

const ok=(extra={})=>({state:'ok',...extra});
const empty=reason=>({state:'empty',reason});
const disabled=reason=>({state:'disabled',reason});
const FAILED=Object.freeze({state:'error',code:'SECTION_UNAVAILABLE'});

/** الخطوة التالية بالأعلى: نص بس بالمرحلة 1. */
export function nextStep(stage,sections,closingDays){
 const blocked=[];
 const p=sections.pricing;
 if(p?.state==='ok'&&p.band==='excluded')blocked.push('pricing_excluded');
 const d=sections.decision;
 const step=(code,text_ar)=>({code,text_ar,blocked_by:blocked});
 if(['won','lost','cancelled'].includes(stage))return step('closed','المناقصة مقفولة');
 if(['submitted','opened'].includes(stage))return step('record_outcome','قُدمت: سجّل النتيجة لمّن تظهر');
 if(closingDays!==null&&closingDays<0)return step('closing_passed','انتهى موعد الغلق');
 if(blocked.includes('pricing_excluded'))return step('fix_pricing_deviation','السعر يبعد 20% أو أكثر عن التخميني: العطاء يُستبعد، راجع التسعير');
 if(d?.state==='ok'){
  if(d.decision==='skip')return step('skipped','المدير قرر لا ندخل');
  if(d.decision==='enter'&&d.package_authorized)return step('ready_to_build','قرار ندخل ساري: الحزمة تنبني من مسارها المعتاد');
  if(d.decision==='enter')return step('decision_not_valid','قرار ندخل مو ساري ('+clean(d.reason,60)+'): يحتاج قرار جديد');
 }
 if(sections.study?.state==='ok')return step('await_manager_decision','الدراسة جاهزة، تنتظر قرار المدير');
 return step('run_study','ماكو دراسة مربوطة بالمناقصة بعد');
}

/**
 * @param {object} p
 * @param verifySession async (req) => identity   (يرمي ApiError إذا الجلسة غلط)
 * @param db  D1 binding (AQSA_LIVE_DB)   @param kv OFFICE_KV   @param gate  AQSA_DECISION_GATE namespace
 * @param flags  نسخة محدودة من env: SUHAIL_TENDER_WORKSPACE, TENDER_REGISTER_ENABLED, ... , hasFilesBucket
 */
export function createTenderWorkspaceApi({verifySession,db,kv,gate,policyEnv={},flags={},jobsTtlMs=JOBS_TTL_MS,now=()=>Math.floor(Date.now()/1000)}){
 if(typeof verifySession!=='function')throw Error('TENDER_WORKSPACE_PORTS_REQUIRED');
 let jobsCache=null;
 const on=name=>flags[name]==='1';
 const q=(sql,...v)=>db.prepare(sql).bind(...v);
 // قسم واحد: صلاحية ← علم ← حساب. الجدول الناقص = disabled/missing_table، أي خطأ ثاني = SECTION_UNAVAILABLE.
 const section=async(who,capability,flag,fn)=>{
  if(capability&&!can(who,capability,policyEnv))return disabled('not_authorized');
  if(flag&&!on(flag))return disabled('flag_off');
  try{return await fn();}
  catch(e){if(missingTable(e)||e?.code==='EVIDENCE_DISABLED')return disabled('missing_table');return FAILED;}
 };
 async function aiJobs(){
  const t=Date.now();
  if(jobsCache&&t-jobsCache.at<jobsTtlMs)return jobsCache.jobs;
  const raw=await kv.get('ai:jobs');
  if(raw&&raw.length>KV_MAX)throw Error('AI_JOBS_TOO_LARGE');
  const jobs=raw?JSON.parse(raw):[];
  jobsCache={at:t,jobs:Array.isArray(jobs)?jobs:[]};
  return jobsCache.jobs;
 }

 const sections=(who,tender,reg)=>{
  const company=who.companyId,id=tender,ids={tender_id:id,company_id:company};
  const todaySec=now();
  const jobs={
   files:()=>section(who,'op.files',null,async()=>{
    if(!on('SUHAIL_FILES_R2_ENABLED'))return disabled('flag_off');
    if(!flags.hasFilesBucket)return disabled('missing_binding');
    const r=await q('SELECT id,name,size,mime,created_at FROM suhail_files WHERE company_id=? AND tender_id=? ORDER BY created_at DESC LIMIT ?',company,id,LIST_MAX+1).all();
    const rows=(r.results??[]).map(f=>({id:clean(f.id,40),name:clean(f.name,120),size:num(f.size),mime:clean(f.mime,80),created_at:num(f.created_at)}));
    return rows.length?ok(cap(rows)):empty('no_data');
   }),
   evidence:()=>section(who,'op.tenders.read','SUHAIL_EVIDENCE_ENABLED',async()=>{
    const rows=(await createD1EvidenceStore(db).listSources(company,{tenderId:id,limit:LIST_MAX+1}))
     .map(s=>({source_sha256:s.sourceSha,name:clean(s.name,160),pages:num(s.pages),complete:s.complete===true,created_at:num(s.createdAt)}));
    return rows.length?ok(cap(rows)):empty('no_data');
   }),
   study:()=>section(who,'op.tenders.read',null,async()=>{
    if(!kv)return disabled('missing_binding');
    const found=(await aiJobs()).filter(j=>j&&j.purpose==='tender_analysis'&&j.status==='done'&&String(j.ref?.tender)===id
     &&typeof j.result==='string'&&j.result.trim().length>0);
    if(!found.length)return empty('no_data');
    const j=found.reduce((a,b)=>(Number(b.done_at??b.at??b.created??0)>=Number(a.done_at??a.at??a.created??0)?b:a));
    let reviewed=false;
    try{const d=await q('SELECT decision,analysis_ref FROM aqsa_decisions WHERE tender_id=? AND company_id=? AND purpose=? ORDER BY decided_at DESC, rowid DESC LIMIT 1',id,company,PACKAGE_PURPOSE).first();
     reviewed=d?.decision==='enter'&&d.analysis_ref===String(j.id);}catch{reviewed=false;}
    const at=Number(j.done_at??j.at??j.created??0);
    return ok({origin:'ai_jobs',task:'study',at:Number.isFinite(at)&&at>0?Math.floor(at>1e11?at/1000:at):null,
     summary_ar:clean(j.result,TEXT_MAX),verdict:'unknown',reviewed});
   }),
   decision:()=>section(who,'op.tenders.read','AQSA_LIVE_ENABLED',async()=>{
    if(!gate)return disabled('missing_binding');
    const state=await readGateState(gate,ids);
    const v=on('AQSA_DECISIONS_FROZEN')?{authorized:false,reason:'management_decisions_frozen'}
     :await verifyPackageAuthorization(db,kv,ids,todaySec,async()=>state);
    return ok({package_authorized:v.authorized===true,decision:state?.decision??'pending',decision_id:v.decision_id?clean(v.decision_id,80):null,
     expires_at:num(v.expires_at),reason:v.authorized?null:clean(v.reason??'NO_DECISION',80)});
   }),
   pricing:()=>section(who,'op.pricing','SUHAIL_PRICE_ENGINE_ENABLED',async()=>{
    const row=await createPricingStore(db).latest(company,id);
    if(!row)return empty('no_version');
    const total=Number.isSafeInteger(row.result?.total_point_iqd)?row.result.total_point_iqd:null;
    const est=num(reg.estimated_cost_iqd)??num(row.input?.workbook?.settings?.estimate_iqd);
    return ok({revision:num(row.revision),total_iqd:total,estimate_iqd:est,...deviation(total,est)});
   }),
   package:()=>section(who,'op.package.build',null,async()=>empty('not_linked')),
   approvals:()=>section(who,'op.tenders.read',null,async()=>({...empty('not_linked'),items:[]})),
   print:()=>section(who,'op.print',null,async()=>empty('not_linked')),
   archive:()=>section(who,'op.archive','SUHAIL_ARCHIVE_ENABLED',async()=>empty('not_linked')),
   deadlines:()=>section(who,'op.tenders.read',null,async()=>{
    const closing=reg.closing_date??null;
    // الكفالات ما بيها ربط بالمناقصة (مفتاحها رقم الكفالة) — تبقى فارغة لحد هجرة الروابط بالمرحلة 2.
    return ok({closing_date:closing,days_left:daysLeft(closing,todaySec),guarantees:[],guarantees_linked:false});
   }),
   ai_cost:()=>section(who,'admin.ai.budget',null,async()=>{
    const month=baghdad(todaySec).slice(0,7);
    const r=await q('SELECT * FROM aqsa_tender_costs WHERE month=? AND tender_id=? ORDER BY created_at LIMIT 500',month,id).all();
    const rows=(r.results??[]).map(x=>({requestId:x.request_id,month:x.month,tenderId:x.tender_id,recipeId:x.recipe_id,entity:x.entity,tier:x.tier,
     task:x.task,model:x.model,inputTokens:x.input_tokens,outputTokens:x.output_tokens,cacheReadTokens:x.cache_read_tokens,
     cacheWriteTokens:x.cache_write_tokens,estimatedCostMicros:x.estimated_cost_micros,batch:x.batch===1,createdAt:x.created_at}));
    const t=summarizeCosts(rows,month).tenders[0];
    // الجدول بدون company_id (هجرة 003): الرقم لكل المنظومة وهي شركة وحدة حالياً.
    return ok({month,cost_micros:t?.cost_micros??0,runs:t?.runs??0});
   }),
   night:()=>section(who,'op.tenders.batch','SUHAIL_BATCH_ENABLED',async()=>{
    const row=await q('SELECT status,note,verdict_json,added_at FROM suhail_batch_queue WHERE company_id=? AND tender_key=? ORDER BY added_at DESC LIMIT 1',company,id).first();
    if(!row)return empty('no_data');
    let v=null;try{v=row.verdict_json?JSON.parse(row.verdict_json):null;}catch{v=null;}
    return ok({status:clean(row.status,20),fit:typeof v?.fit==='string'?clean(v.fit,20):null,reason:clean(v?.reason??row.note??'',TEXT_MAX)});
   })
  };
  return jobs;
 };

 async function events(who,tender){
  if(!can(who,'op.register',policyEnv))return {events:[],events_state:disabled('not_authorized')};
  try{
   const r=await q('SELECT stage,actor,at,notes FROM aqsa_tender_events WHERE company_id=? AND tender_id=? ORDER BY at DESC LIMIT ?',who.companyId,tender,LIST_MAX).all();
   const rows=(r.results??[]).map(e=>({stage:clean(e.stage,20),actor:clean(e.actor,40),at:num(e.at),notes:clean(e.notes)}));
   return {events:rows,events_state:rows.length?ok():empty('no_data')};
  }catch(e){return {events:[],events_state:missingTable(e)?disabled('missing_table'):FAILED};}
 }

 /** الرد ≤64KiB: إذا زاد تنقص القوائم (مو خطأ) وينعلّم truncated. */
 function fit(body){
  let size=JSON.stringify(body).length;
  for(let n=LIST_MAX;size>BODY_MAX&&n>0;n=Math.floor(n/2)){
   body.events=body.events.slice(0,n);
   for(const s of Object.values(body.sections))if(Array.isArray(s.items)){s.truncated=s.truncated||s.items.length>n;s.items=s.items.slice(0,n);}
   size=JSON.stringify(body).length;
  }
  if(size>BODY_MAX){body.events=[];for(const s of Object.values(body.sections))if(Array.isArray(s.items)){s.items=[];s.truncated=true;}}
  return body;
 }

 return Object.freeze({async fetch(req){
  const url=new URL(req.url),m=ROUTE.exec(url.pathname);
  if(!m)return null;
  // مطفي: نفس جواب أي مسار مجهول، وقبل أي جلسة أو استعلام.
  if(!on('SUHAIL_TENDER_WORKSPACE'))return json({error:'NOT_FOUND'},404);
  try{
   if(req.method!=='GET')return json({error:'METHOD_NOT_ALLOWED'},405);
   const who=await verifySession(req);
   requireCapability(who,'op.tenders.read',policyEnv);
   let tender;try{tender=decodeURIComponent(m[1]);}catch{throw new ApiError('INVALID_TENDER',400);}
   if(!TENDER.test(tender))throw new ApiError('INVALID_TENDER',400);
   if([...url.searchParams.keys()].length)throw new ApiError('INVALID_QUERY',400);
   if(!on('TENDER_REGISTER_ENABLED'))throw new ApiError('TENDER_REGISTER_DISABLED',503);
   let reg;
   try{
    reg=await q(`SELECT tender_id,entity,tender_number,title,governorate,estimated_cost_iqd,closing_date,stage
     FROM aqsa_tender_register WHERE company_id=? AND tender_id=?`,who.companyId,tender).first();
   }catch(e){if(missingTable(e))throw new ApiError('TENDER_REGISTER_DISABLED',503);throw e;}
   if(!reg)throw new ApiError('TENDER_NOT_FOUND',404);

   const defs=sections(who,tender,reg),keys=Object.keys(defs);
   const settled=await Promise.allSettled(keys.map(k=>defs[k]()));
   const out={};keys.forEach((k,i)=>{out[k]=settled[i].status==='fulfilled'?settled[i].value:FAILED;});
   const ev=await events(who,tender);
   const days=daysLeft(reg.closing_date,now());
   const header=ok({title:clean(reg.title,400),entity:clean(reg.entity),number:clean(reg.tender_number,120),governorate:clean(reg.governorate,80),
    estimated_cost_iqd:num(reg.estimated_cost_iqd),closing_date:reg.closing_date??null,stage:clean(reg.stage,20),
    ...(/^\d{1,20}$/.test(tender)?{itp_url:'https://itp.iq/BUSINESS/tenders/'+tender}:{})});
   const body=fit({schema:1,tender_id:tender,generated_at:new Date(now()*1000).toISOString(),header,
    next_step:nextStep(reg.stage,out,days),sections:out,events:ev.events,events_state:ev.events_state});
   return json(body);
  }catch(e){const {code,status}=safeError(e);return json({error:code},status);}
 }});
}
