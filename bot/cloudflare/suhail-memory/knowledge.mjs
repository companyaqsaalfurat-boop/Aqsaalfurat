/**
 * Explicit owner-curated company reference index. Never store chat histories, passwords,
 * customer documents, AI interpretations or claims of independent verification.
 * Source hash is DECLARED by owner and NOT validated against the original file here.
 */
import {ApiError} from '../aqsa-executor/validation.mjs';
import {can} from '../aqsa-integration/policy.mjs';
const ID=/^[A-Za-z0-9_-]{1,128}$/;
const HASH=/^[a-f0-9]{64}$/;
const forbid=/\b(?:sk-[A-Za-z0-9_-]{16,}|Bearer\s+\S+|AKIA[0-9A-Z]{16})\b/i;
function scope(identity){
 if(!ID.test(identity?.companyId??'')||!ID.test(identity?.userId??'')||
    !['owner','director'].includes(identity?.role)||identity?.verified!==true)
  throw new ApiError('UNAUTHENTICATED',401);
 return identity;
}
function clean(value,max,code){
 if(typeof value!=='string'||!value.trim()||value.length>max||/[\x00-\x1f\x7f]/.test(value)||forbid.test(value))
  throw new ApiError(code,400);
 return value.trim();
}
function row(r){
 return {id:r.knowledge_id,title:r.title,excerpt:r.excerpt,source_ref:r.source_ref,
  source_sha256:r.source_sha256,content_sha256:r.content_sha256,source_status:r.source_status,
  visibility:r.visibility,created_at:r.created_at};
}
export function createCompanyKnowledge(db,{now=()=>Math.floor(Date.now()/1000),policyEnv={}}={}){
 if(!db?.prepare)throw new Error('D1_REQUIRED_FOR_KNOWLEDGE');
 return Object.freeze({
  async add(identity,payload){
   scope(identity);
   if(!can(identity,'op.knowledge.approve',policyEnv))throw new ApiError('OWNER_ONLY',403);
   if(!payload||typeof payload!=='object'||Array.isArray(payload)||
      Object.keys(payload).some(x=>!['id','title','excerpt','source_ref','source_sha256','visibility'].includes(x)))
    throw new ApiError('INVALID_KNOWLEDGE',400);
   const id=clean(payload.id,128,'INVALID_ID');
   if(!ID.test(id))throw new ApiError('INVALID_ID',400);
   const title=clean(payload.title,140,'INVALID_TITLE');
   const excerpt=clean(payload.excerpt,1000,'INVALID_EXCERPT');
   const ref=clean(payload.source_ref,300,'INVALID_SOURCE');
   if(!HASH.test(payload.source_sha256??''))throw new ApiError('SOURCE_DIGEST_REQUIRED',400);
   if(!['owner','company'].includes(payload.visibility))throw new ApiError('INVALID_VISIBILITY',400);
   const serialized=JSON.stringify({title,excerpt,ref,source_sha256:payload.source_sha256});
   const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(serialized))),
    x=>x.toString(16).padStart(2,'0')).join('');
   const st=db.prepare(`INSERT INTO suhail_v2_knowledge
    (company_id,knowledge_id,title,excerpt,source_ref,source_sha256,content_sha256,source_status,visibility,created_by,created_at)
    VALUES(?,?,?,?,?,?,?,'owner_declared_unverified',?,?,?)`)
    .bind(identity.companyId,id,title,excerpt,ref,payload.source_sha256,digest,payload.visibility,identity.userId,now());
   await st.run();
   return {id,content_sha256:digest,source_status:'owner_declared_unverified'};
  },
  async search(identity,query){
   scope(identity);
   const q=clean(query,160,'INVALID_QUERY');
   // Escape SQLite LIKE wildcards. Case folding for Arabic is not claimed.
   const token=q.replace(/[\\%_]/g,'\\$&');
   const res=await db.prepare(`SELECT * FROM suhail_v2_knowledge
    WHERE company_id=? AND (visibility='company' OR ?='owner')
      AND (title LIKE ? ESCAPE '\\' OR excerpt LIKE ? ESCAPE '\\')
    ORDER BY created_at DESC, knowledge_id DESC LIMIT 10`)
    .bind(identity.companyId,identity.role,'%'+token+'%','%'+token+'%').all();
   return (res.results??[]).map(row);
  },
  async remove(identity,id){
   scope(identity);
   if(!can(identity,'op.knowledge.approve',policyEnv))throw new ApiError('OWNER_ONLY',403);
   if(!ID.test(id??''))throw new ApiError('INVALID_ID',400);
   const r=await db.prepare('DELETE FROM suhail_v2_knowledge WHERE company_id=? AND knowledge_id=?')
    .bind(identity.companyId,id).run();
   return {deleted:r.meta?.changes===1};
  }
 });
}
