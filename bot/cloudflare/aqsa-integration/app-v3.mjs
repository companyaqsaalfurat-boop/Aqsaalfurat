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

export function createAppV3Api({verifySession,policyEnv={},decide,read}){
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
   return null;
  }catch(e){const {code,status}=safeError(e);return json({error:code},status);}
 }};
}
