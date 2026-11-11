/**
 * ذاكرة الأدلة بالصفحة (بطاقة EVIDENCE-MEMORY) — OFF unless SUHAIL_EVIDENCE_ENABLED=1 and migration 011 is applied.
 *
 *   POST /api/aqsa/v1/evidence/ingest  {job_id, tender_id?}           op.tenders.read
 *        Indexes the evidence of a COMPLETED signed factory job (op tender_condense). The browser sends only the job id;
 *        the facts come from the device-signed result stored server-side, so a person cannot inject "document" facts.
 *   GET  /api/aqsa/v1/evidence/sources?tender_id=                     op.tenders.read
 *   GET  /api/aqsa/v1/evidence/ask?(source=<sha256>|tender_id=<id>)&(q=<question>|key=<key>)   op.tenders.read
 *        Rules only, never an AI call. tender_id answers from that tender's newest source only.
 *   POST /api/aqsa/v1/evidence/approve {fact_id}                      op.knowledge.approve
 *
 * Every query carries the session's company. Answers are data for textContent rendering; quotes are untrusted text.
 */
import {json} from './session.mjs';
import {ApiError,safeError} from '../aqsa-executor/validation.mjs';
import {requireCapability} from './policy.mjs';
import {validateFactoryEvidence,keysForQuestion,factView,EVIDENCE_KEYS} from '../suhail-memory/evidence.mjs';

const JOB=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/;
const TENDER=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/;
const HEX64=/^[a-f0-9]{64}$/;
const ROUTES={'/api/aqsa/v1/evidence/ingest':'POST','/api/aqsa/v1/evidence/sources':'GET',
 '/api/aqsa/v1/evidence/ask':'GET','/api/aqsa/v1/evidence/approve':'POST'};

async function readJson(req,max=1024){
 if(req.headers.get('content-type')?.split(';')[0]?.trim()!=='application/json')throw new ApiError('JSON_REQUIRED',415);
 const raw=await req.text();
 if(raw.length>max)throw new ApiError('PAYLOAD_TOO_LARGE',413);
 try{const v=JSON.parse(raw);if(!v||typeof v!=='object'||Array.isArray(v))throw 0;return v;}catch{throw new ApiError('BAD_JSON',400);}
}
const only=(body,keys)=>{for(const k of Object.keys(body))if(!keys.includes(k))throw new ApiError('UNKNOWN_FIELD',400);};
const sourceView=s=>s&&{source_sha256:s.sourceSha,name:s.name,tender_id:s.tenderId,pages:s.pages,complete:s.complete,created_at:s.createdAt};

/**
 * @param readFactoryResult async (jobId) => {job, data}|null   job = canonical D1 row; data = the result's data
 *        (including a long result kept as a file). Supplied by the Worker; tests pass a fake.
 */
export function createEvidenceApi({verifySession,store,readFactoryResult,policyEnv={}}){
 if(typeof verifySession!=='function'||!store||typeof readFactoryResult!=='function')throw Error('EVIDENCE_API_PORTS_REQUIRED');
 return Object.freeze({async fetch(req){
  const url=new URL(req.url),path=url.pathname,method=ROUTES[path];
  if(!method)return null;
  try{
   if(req.method!==method)return json({error:'METHOD_NOT_ALLOWED'},405);
   const who=await verifySession(req,{mutation:method==='POST'});
   const companyId=who.companyId;
   if(path==='/api/aqsa/v1/evidence/approve'){
    requireCapability(who,'op.knowledge.approve',policyEnv);
    const body=await readJson(req);only(body,['fact_id']);
    if(!HEX64.test(body.fact_id??''))throw new ApiError('INVALID_FACT',400);
    const r=await store.approve({companyId,factId:body.fact_id,by:who.userId});
    return json({approved:r.approved,fact:factView(r.fact)});
   }
   requireCapability(who,'op.tenders.read',policyEnv);
   if(path==='/api/aqsa/v1/evidence/ingest'){
    const body=await readJson(req);only(body,['job_id','tender_id']);
    if(!JOB.test(body.job_id??''))throw new ApiError('INVALID_JOB',400);
    const tenderId=body.tender_id===undefined||body.tender_id===null?null:String(body.tender_id);
    if(tenderId!==null&&!TENDER.test(tenderId))throw new ApiError('INVALID_TENDER',400);
    const found=await readFactoryResult(body.job_id);
    const j=found?.job;
    // Only a finished condense job from Harith's laptop (signed device channel) can feed evidence.
    if(!j||j.type!=='laptop_command'||j.params?.target!=='factory'||j.params?.op!=='tender_condense')throw new ApiError('NOT_FOUND',404);
    if(j.state!=='completed'||j.result?.op!=='tender_condense')throw new ApiError('JOB_NOT_COMPLETED',409);
    const data=found.data;
    if(!data||typeof data!=='object')throw new ApiError('RESULT_GONE',410);
    if(!data.evidence)throw new ApiError('NO_EVIDENCE',422);  // laptop program older than this card
    const sourceSha=data.source?.sha256;
    const checked=validateFactoryEvidence(data.evidence,{sourceSha});
    const name=String(data.source?.name??'').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,160)||'document';
    const r=await store.ingest({companyId,sourceSha,name,tenderId,complete:data.complete===true,reader:'condense',
     jobId:j.jobId,createdBy:who.userId,pages:checked.pages,facts:checked.facts});
    return json({source_sha256:r.sourceSha,new_source:r.newSource,pages:r.pages,facts:r.facts,
     complete:data.complete===true,note:'الحقائق مأخوذة حرفياً من صفحاتها؛ راجع الأصل قبل أي قرار.'});
   }
   if(path==='/api/aqsa/v1/evidence/sources'){
    const t=url.searchParams.get('tender_id');
    if(t!==null&&!TENDER.test(t))throw new ApiError('INVALID_TENDER',400);
    return json({sources:(await store.listSources(companyId,{tenderId:t})).map(sourceView)});
   }
   // ask
   const sha=url.searchParams.get('source'),tender=url.searchParams.get('tender_id');
   if((sha===null)===(tender===null))throw new ApiError('SOURCE_OR_TENDER_REQUIRED',400);
   if(sha!==null&&!HEX64.test(sha))throw new ApiError('INVALID_SOURCE',400);
   if(tender!==null&&!TENDER.test(tender))throw new ApiError('INVALID_TENDER',400);
   const key=url.searchParams.get('key'),question=url.searchParams.get('q');
   if((key===null)===(question===null))throw new ApiError('QUESTION_OR_KEY_REQUIRED',400);
   if(key!==null&&!Object.hasOwn(EVIDENCE_KEYS,key))throw new ApiError('UNKNOWN_KEY',400);
   if(question!==null&&question.length>300)throw new ApiError('QUESTION_TOO_LONG',400);
   const source=sha!==null?await store.readSource(companyId,sha):await store.latestForTender(companyId,tender);
   if(!source)throw new ApiError('SOURCE_NOT_FOUND',404);
   const keys=key!==null?[key]:keysForQuestion(question);
   const facts=keys.length?await store.facts(companyId,source.sourceSha,keys):[];
   const answers=facts.map(factView);
   return json({source:sourceView(source),keys,matched:keys.length>0,
    answers,ai_used:false,
    // The rules found nothing: say so plainly. Asking the AI is a separate, paid, explicit step (not this route).
    reason:!keys.length?'NO_RULE_FOR_QUESTION':!answers.length?'NOT_FOUND_IN_DOCUMENT':null,
    incomplete_document:!source.complete});
  }catch(e){const {code,status}=safeError(e);return json({error:code},status);}
 }});
}
