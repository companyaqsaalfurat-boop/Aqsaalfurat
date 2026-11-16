/**
 * V3 app routes (OFF unless AQSA_APP_V3_ENABLED=1; the factory is then not even built, so every path is 404).
 *
 *   POST /api/aqsa/v1/app/decision   {tender_id, decision:'enter'|'skip', title?, note?, company?, analysis_job_id?, analysis_reviewed?}
 *   GET  /api/aqsa/v1/app/decisions  -> {ok, decisions:[...], evals:[...]} (safe fields only)
 *
 * The decision uses the SAME core as the legacy PIN route /office/decide (worker.js recordManagerDecision): same validation,
 * same fail-closed D1/gate binding, same KV record (by:'manager'), same notifications. Only the authentication differs:
 * a normal login session in mutation mode (Origin + CSRF). Only role 'director' may decide (legacy: «القرار للمدير بس»),
 * on top of capability op.tenders.decide; owner + director may read (op.tenders.read). policy.mjs is not changed.
 */
import {json} from './session.mjs';
import {ApiError,safeError} from '../aqsa-executor/validation.mjs';
import {canSession} from './policy.mjs';

const BODY_MAX=8*1024;
const pick=(o,keys)=>Object.fromEntries(keys.filter(k=>o?.[k]!==undefined).map(k=>[k,o[k]]));

async function readJson(req){
 if(req.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()!=='application/json')throw new ApiError('JSON_REQUIRED',415);
 const text=await req.text();
 if(text.length>BODY_MAX)throw new ApiError('PAYLOAD_TOO_LARGE',413);
 try{const v=JSON.parse(text);if(!v||typeof v!=='object'||Array.isArray(v))throw 0;return v;}catch{throw new ApiError('BAD_JSON',400);}
}

export const studyKey=(companyId,tenderId)=>'study:'+companyId+':'+tenderId;
export const STUDY_MAX_BYTES=64*1024;
/** Strip anything that is not plain study data (never a pdf/base64 blob); used on write and on read. */
export function safeStudy(st){
 const o={};
 for(const k of ['schema_version','source','tender','contradictions','eligibility_notes','study_text','missing_information','recommendation','facts','facts_pages','legal_checks','recipe_id'])
  if(st?.[k]!==undefined)o[k]=st[k];
 return JSON.parse(JSON.stringify(o));
}
const VERDICT_AR={enter:'ندخل',skip:'ما ندخل',unclear:'مو واضح'};
const DAY=86400;
/**
 * V3-7c: persist a finished new_study so the manager's app (ai:jobs readers) and the decision gate can see it.
 * All writes go through functions supplied by worker.js (jobs.get/save use its aiJobs/aiSave, so AI_MAX applies).
 * Idempotent by requestId: a retry finds the existing job and creates no second one.
 */
export function makeStudyPersister({kv,jobs,notifyManager=null,now=()=>Date.now()}){
 if(!kv||typeof jobs?.get!=='function'||typeof jobs?.save!=='function')return null;
 return async function persist({requestId,tenderId,companyId,study}){
  try{
   if(!/^[\w-]{1,64}$/.test(String(tenderId))||!requestId||!companyId)return {persisted:false};
   const st=safeStudy(study);
   const txt=typeof st.study_text==='string'?st.study_text:'';
   if(txt.trim().length<20)return {persisted:false};
   const rec=st.recommendation,t=now();
   const result=(rec?.headline?String(rec.headline)+'\n':'')+(rec&&VERDICT_AR[rec.verdict]?'الحكم: '+VERDICT_AR[rec.verdict]+'\n\n':'')+txt;
   const title=String(st.tender?.title||st.tender?.name||'دراسة مناقصة '+tenderId).slice(0,200);
   const id=String(requestId);
   if(!/^[a-zA-Z0-9_-]{1,80}$/.test(id))return {persisted:false}; // the decision gate only binds ids of this shape
   const list=await jobs.get();
   let created=false;
   if(!list.some(j=>j&&j.id===id)){
    list.unshift({id,to:'claude',title,body:'',ref:{tender:String(tenderId)},purpose:'tender_analysis',status:'done',
     result:result.slice(0,20000),by:'site',from:'suhail-opus',at:t,upd:t,done_at:t});
    await jobs.save(list);created=true;
   }
   let value=JSON.stringify({job_id:id,at:t,study:st});
   if(value.length>STUDY_MAX_BYTES){
    // oversize: drop the long free text first, the structured verdict/checks stay
    const slim={...st,study_text:txt.slice(0,8000),contradictions:(st.contradictions||[]).slice(0,10),eligibility_notes:(st.eligibility_notes||[]).slice(0,10)};
    value=JSON.stringify({job_id:id,at:t,study:slim});
    if(value.length>STUDY_MAX_BYTES)return {persisted:false,job_id:id};
   }
   await kv.put(studyKey(companyId,tenderId),value,{expirationTtl:365*DAY});
   if(created&&typeof notifyManager==='function'){
    try{await notifyManager('دراسة مناقصة جاهزة: '+title+'. افتح التطبيق وقرّر.',{key:'study:'+companyId+':'+tenderId+':'+id,tenderId:String(tenderId),title});}catch(e){console.warn('STUDY_NOTIFY_FAILED',e?.message);}
   }
   return {persisted:true,job_id:id};
  }catch(e){console.warn('STUDY_PERSIST_FAILED',e?.message);return {persisted:false};}
 };
}
export function createAppV3Api({verifySession,policyEnv={},decide,read,kv=null,extra=null}){
 if(typeof verifySession!=='function'||typeof decide!=='function'||typeof read!=='function')throw new Error('APP_V3_DEPENDENCIES_REQUIRED');
 return {async fetch(req){
  const path=new URL(req.url).pathname;
  try{
   if(path==='/api/aqsa/v1/app/decision'){
    if(req.method!=='POST')return json({error:'METHOD_NOT_ALLOWED'},405);
    const who=await verifySession(req,{mutation:true});
    if(who.role!=='director'||!canSession(who,'op.tenders.decide',policyEnv))return json({ok:false,error:'القرار للمدير بس'},403);
    const b=await readJson(req);
    return await decide({tender:b.tender_id,title:b.title,decision:b.decision,note:b.note,company:b.company,
     analysis_job_id:b.analysis_job_id,analysis_reviewed:b.analysis_reviewed});
   }
   if(path==='/api/aqsa/v1/app/decisions'){
    if(req.method!=='GET')return json({error:'METHOD_NOT_ALLOWED'},405);
    const who=await verifySession(req,{mutation:false});
    if(!canSession(who,'op.tenders.read',policyEnv))return json({error:'NOT_AUTHORIZED'},403);
    const data=await read();
    return json({ok:true,
     decisions:(data.decisions||[]).map(r=>({...pick(r,['tender','title','decision','note','by','at']),
      ...(r.bound?{bound:pick(r.bound,['ok','why'])}:{})})),
     // id = رقم مهمة الدراسة: «ندخل» ينربط بيه (analysis_job_id) مثل hq القديم بالضبط.
     evals:(data.evals||[]).map(e=>({...pick(e,['id','tender','title','purpose','status','at','upd']),result:String(e.result??'').slice(0,300)}))});
   }
   const sm=/^\/api\/aqsa\/v1\/app\/study\/([\w-]{1,64})$/.exec(path);
   if(sm){
    if(req.method!=='GET')return json({error:'METHOD_NOT_ALLOWED'},405);
    const who=await verifySession(req,{mutation:false});
    if(!canSession(who,'op.tenders.read',policyEnv))return json({error:'NOT_AUTHORIZED'},403);
    if(!kv)return json({error:'STUDY_NOT_FOUND'},404);
    const raw=await kv.get(studyKey(who.companyId,sm[1]));
    let rec=null;try{rec=raw?JSON.parse(raw):null;}catch{rec=null;}
    if(!rec||typeof rec!=='object'||!rec.study)return json({error:'STUDY_NOT_FOUND'},404);
    return json({ok:true,tender_id:sm[1],job_id:rec.job_id??null,at:rec.at??null,study:safeStudy(rec.study)});
   }
   if(extra)return await extra.fetch(req,path);
   return null;
  }catch(e){const {code,status}=safeError(e);return json({error:code},status);}
 }};
}
