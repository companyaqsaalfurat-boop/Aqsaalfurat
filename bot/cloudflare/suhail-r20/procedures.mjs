/**
 * R20: explicit, immutable, company-scoped procedure notes with owner approval.
 * Declared hashes stay unverified until actual uploaded bytes match their digest.
 * Byte verification proves integrity, not the accuracy of a human-written summary.
 * No third-party AI or task execution is triggered by procedures.
 */
import {ApiError} from '../aqsa-executor/validation.mjs';
import {can} from '../aqsa-integration/policy.mjs';
const ID=/^[A-Za-z0-9_-]{1,96}$/;
const HASH=/^[a-f0-9]{64}$/;
const BAD=/[\x00-\x1f\x7f]/;
const SECRET=/(?:sk-[A-Za-z0-9_-]{16,}|Bearer\s+\S+|AKIA[0-9A-Z]{16})/i;
const KINDS=new Set(['letter_draft','tender_review','document_format','company_procedure_lookup']);
export const MAX_SOURCE_BYTES=1024*1024;
const checked=(x,max,label)=>{
 if(typeof x!=='string'||!x.trim()||x.length>max||BAD.test(x)||SECRET.test(x))
  throw new ApiError('INVALID_'+label,400);
 return x.trim();
};
function identity(who,owner=false,policyEnv={}){
 if(who?.verified!==true||!['owner','director'].includes(who?.role)||!ID.test(who.companyId??'')||
    !ID.test(who.userId??''))throw new ApiError('UNAUTHORIZED',401);
 if(owner&&!can(who,'op.knowledge.approve',policyEnv))throw new ApiError('OWNER_ONLY',403);
 return who;
}
const hex=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
 typeof value==='string'?new TextEncoder().encode(value):value)),
 b=>b.toString(16).padStart(2,'0')).join('');
const mapped=x=>({id:x.procedure_id,title:x.title,summary:x.summary,source_ref:x.source_ref,
 source_sha256:x.source_sha256,content_sha256:x.content_sha256,
 status:x.status,created_at:x.created_at,approved_at:x.approved_at??null,
 source_status:x.verified_source_sha256?'source_bytes_sha256_verified':'owner_declared_not_independently_verified',
 source_bytes:x.source_bytes??null,source_verified_at:x.source_verified_at??null});
export function localFirstRoute({kind,approvedCount=0}={}){
 // This planner CANNOT invoke paid services or generate a misleading cost estimate.
 if(!KINDS.has(kind))return {route:'manual_review',paid_api_calls:0,reason:'UNSUPPORTED_OPERATION'};
 return {route:'local',paid_api_calls:0,reason:'DETERMINISTIC_PATH',
  approved_procedure_references:approvedCount};
}
export function createApprovedProcedures(db,{now=()=>Math.floor(Date.now()/1000),policyEnv={}}={}){
 if(!db?.prepare)throw new Error('D1_REQUIRED');
 return Object.freeze({
  async propose(who,p){
   identity(who,true,policyEnv);
   if(!p||Array.isArray(p)||typeof p!=='object'||
      Object.keys(p).some(k=>!['id','title','summary','source_ref','source_sha256'].includes(k)))
    throw new ApiError('INVALID_PROCEDURE',400);
   const id=checked(p.id,96,'ID');
   if(!ID.test(id))throw new ApiError('INVALID_ID',400);
   const title=checked(p.title,140,'TITLE'),summary=checked(p.summary,1200,'SUMMARY');
   const source_ref=checked(p.source_ref,300,'SOURCE');
   if(!HASH.test(p.source_sha256??''))throw new ApiError('INVALID_SOURCE_HASH',400);
   const content_sha256=await hex(JSON.stringify({id,title,summary,source_ref,source_sha256:p.source_sha256}));
   await db.prepare(`INSERT INTO suhail_r20_procedures
    (company_id,procedure_id,title,summary,source_ref,source_sha256,content_sha256,status,created_by,created_at)
    VALUES(?,?,?,?,?,?,?,'pending',?,?)`)
    .bind(who.companyId,id,title,summary,source_ref,p.source_sha256,content_sha256,who.userId,now()).run();
   return {id,content_sha256,status:'pending',source_status:'owner_declared_not_independently_verified'};
  },
  async verifySource(who,id,contentHash,bytes){
   identity(who,true,policyEnv);
   if(!ID.test(id??'')||!HASH.test(contentHash??''))throw new ApiError('INVALID_SOURCE_VERIFICATION',400);
   if(!(bytes instanceof Uint8Array)||bytes.byteLength===0)throw new ApiError('SOURCE_BYTES_REQUIRED',400);
   if(bytes.byteLength>MAX_SOURCE_BYTES)throw new ApiError('PAYLOAD_TOO_LARGE',413);
   const sourceHash=await hex(bytes),verifiedAt=now();
   const verifiedContentHash=await hex(JSON.stringify({version:2,declared_content_sha256:contentHash,
    source_sha256:sourceHash,source_bytes:bytes.byteLength}));
   // Both statements guard company, pending state and the original fingerprint. A retry
   // after an interrupted second write can complete the same immutable attestation.
   // Raw bytes are deliberately not persisted or forwarded to any model/service.
   await db.prepare(`INSERT OR IGNORE INTO suhail_r20_source_verifications
    (company_id,procedure_id,declared_content_sha256,verified_content_sha256,source_sha256,
     source_bytes,verified_by,verified_at)
    SELECT company_id,procedure_id,?,?,?,?,?,? FROM suhail_r20_procedures
    WHERE company_id=? AND procedure_id=? AND status='pending' AND content_sha256=? AND source_sha256=?`)
    .bind(contentHash,verifiedContentHash,sourceHash,bytes.byteLength,who.userId,verifiedAt,
     who.companyId,id,contentHash,sourceHash).run();
   const res=await db.prepare(`UPDATE suhail_r20_procedures SET content_sha256=?
    WHERE company_id=? AND procedure_id=? AND status='pending' AND content_sha256=? AND source_sha256=?
    AND EXISTS(SELECT 1 FROM suhail_r20_source_verifications v
     WHERE v.company_id=suhail_r20_procedures.company_id AND v.procedure_id=suhail_r20_procedures.procedure_id
     AND v.declared_content_sha256=? AND v.verified_content_sha256=? AND v.source_sha256=? AND v.source_bytes=?)`)
    .bind(verifiedContentHash,who.companyId,id,contentHash,sourceHash,contentHash,verifiedContentHash,
     sourceHash,bytes.byteLength).run();
   if(res.meta?.changes!==1)throw new ApiError('SOURCE_VERIFICATION_CONFLICT',409);
   return {id,status:'pending',content_sha256:verifiedContentHash,source_sha256:sourceHash,
    source_bytes:bytes.byteLength,source_status:'source_bytes_sha256_verified'};
  },
  async approve(who,id,contentHash){
   identity(who,true,policyEnv);
   if(!ID.test(id??'')||!HASH.test(contentHash??''))throw new ApiError('INVALID_APPROVAL',400);
   const res=await db.prepare(`UPDATE suhail_r20_procedures
     SET status='approved',approved_by=?,approved_at=? WHERE company_id=? AND procedure_id=?
     AND status='pending' AND content_sha256=?
     AND EXISTS(SELECT 1 FROM suhail_r20_source_verifications v
      WHERE v.company_id=suhail_r20_procedures.company_id AND v.procedure_id=suhail_r20_procedures.procedure_id
      AND v.verified_content_sha256=suhail_r20_procedures.content_sha256
      AND v.source_sha256=suhail_r20_procedures.source_sha256)`)
    .bind(who.userId,now(),who.companyId,id,contentHash).run();
   if(res.meta?.changes!==1)throw new ApiError('APPROVAL_CONFLICT',409);
   return {id,status:'approved',content_sha256:contentHash};
  },
  async retire(who,id,contentHash){
   identity(who,true,policyEnv);
   if(!ID.test(id??'')||!HASH.test(contentHash??''))throw new ApiError('INVALID_RETIRE',400);
   const res=await db.prepare(`UPDATE suhail_r20_procedures SET status='retired',
     retired_by=?,retired_at=? WHERE company_id=? AND procedure_id=?
     AND status='approved' AND content_sha256=?`)
    .bind(who.userId,now(),who.companyId,id,contentHash).run();
   if(res.meta?.changes!==1)throw new ApiError('RETIRE_CONFLICT',409);
   return {id,status:'retired'};
  },
  async list(who,{q='',status='approved'}={}){
   identity(who,false,policyEnv);
   if(!['approved','pending','retired'].includes(status))throw new ApiError('INVALID_STATUS',400);
   if(status!=='approved'&&!can(who,'op.knowledge.approve',policyEnv))throw new ApiError('OWNER_ONLY',403);
   if(typeof q!=='string'||q.length>120||BAD.test(q))throw new ApiError('INVALID_QUERY',400);
   const token='%'+q.replace(/[\\%_]/g,'\\$&')+'%';
   const rows=await db.prepare(`SELECT p.*,v.source_sha256 AS verified_source_sha256,
    v.source_bytes,v.verified_at AS source_verified_at FROM suhail_r20_procedures p
    LEFT JOIN suhail_r20_source_verifications v ON v.company_id=p.company_id AND v.procedure_id=p.procedure_id
     AND v.source_sha256=p.source_sha256 AND v.verified_content_sha256=p.content_sha256
    WHERE p.company_id=? AND p.status=? AND (p.title LIKE ? ESCAPE '\\' OR p.summary LIKE ? ESCAPE '\\')
    ORDER BY p.created_at DESC,p.procedure_id DESC LIMIT 30`)
    .bind(who.companyId,status,token,token).all();
   return (rows.results??[]).map(mapped);
  }
 });
}
