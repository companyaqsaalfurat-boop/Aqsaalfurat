import {ApiError} from './validation.mjs';
// Card A: the single authority for outgoing-letter numbers. No default start value: an unseeded counter refuses.
const MAX_RESERVE=20,MAX_TRIES=40;
const text=(v,n)=>String(v??'').slice(0,n);
const company=v=>{if(typeof v!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(v))throw new ApiError('INVALID_COMPANY',400);return v;};
const positive=(v,code)=>{if(!Number.isSafeInteger(v)||v<1)throw new ApiError(code,400);return v;};
const parseSkipped=raw=>{try{const a=JSON.parse(raw||'[]');return Array.isArray(a)?a.filter(n=>Number.isSafeInteger(n)&&n>=1):[];}catch{return [];}};
export function createOutgoing(db,{now=()=>Math.floor(Date.now()/1000)}={}){
 if(!db?.prepare||!db?.batch)throw new Error('D1_BINDING_REQUIRED');
 const first=(sql,...p)=>db.prepare(sql).bind(...p).first();
 const all=async(sql,...p)=>(await db.prepare(sql).bind(...p).all()).results;
 async function counter(companyId){
  const row=await first('SELECT next_number,skipped_json FROM aqsa_outgoing_counter WHERE company_id=?',companyId);
  if(!row)throw new ApiError('counter_not_seeded',409);
  return {next:row.next_number,skipped:parseSkipped(row.skipped_json)};
 }
 return {
  async next(companyId){
   const c=await counter(company(companyId));
   let n=c.next;const skip=new Set(c.skipped);
   while(skip.has(n))n++;
   return {company_id:companyId,next_number:n};
  },
  async reserve({companyId,count,meta={},by}){
   company(companyId);
   if(!Number.isSafeInteger(count)||count<1||count>MAX_RESERVE)throw new ApiError('INVALID_COUNT',400);
   if(typeof by!=='string'||!by)throw new ApiError('INVALID_RESERVER',400);
   const ref=text(meta.ref,120);
   // A retried call whose answer was lost gets the same numbers back instead of burning new ones.
  for(let attempt=0;attempt<MAX_TRIES;attempt++){
   if(ref){
    const done=await all('SELECT number FROM aqsa_outgoing_log WHERE company_id=? AND ref=? ORDER BY number',companyId,ref);
    if(done.length===count)return {company_id:companyId,numbers:done.map(r=>r.number),replayed:true};
    if(done.length)throw new ApiError('REF_COUNT_CONFLICT',409);
   }
    const c=await counter(companyId);
    const skip=new Set(c.skipped),nums=[];
    let n=c.next;
    while(nums.length<count){if(!skip.has(n))nums.push(n);n++;}
    const at=now(),newNext=nums[nums.length-1]+1;
    const stmts=[db.prepare("UPDATE aqsa_outgoing_counter SET next_number=?,updated_at=? WHERE company_id=? AND next_number=? AND (?='' OR NOT EXISTS (SELECT 1 FROM aqsa_outgoing_log WHERE company_id=? AND ref=?))").bind(newNext,at,companyId,c.next,ref,companyId,ref)];
    for(const k of nums)stmts.push(db.prepare(`INSERT INTO aqsa_outgoing_log(company_id,number,subject,entity,tender_number,reserved_by,ref,reserved_at)
     SELECT ?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM aqsa_outgoing_counter WHERE company_id=? AND next_number=?)`)
     .bind(companyId,k,text(meta.subject,300),text(meta.entity,300),text(meta.tender_number,100),by,ref,at,companyId,newNext));
    let res;
    try{res=await db.batch(stmts);}catch{await new Promise(r=>setTimeout(r,Math.random()*15));continue;} // UNIQUE clash = another reservation won; the batch rolled back, retry
    if(res[0]?.meta?.changes!==1){await new Promise(r=>setTimeout(r,Math.random()*15));continue;}
    return {company_id:companyId,numbers:nums};
   }
   throw new ApiError('COUNTER_BUSY',503);
  },
  async log(companyId,limit=50){
   company(companyId);
   const n=Math.min(Math.max(Number.isSafeInteger(limit)?limit:50,1),200);
   return {company_id:companyId,entries:await all('SELECT number,subject,entity,tender_number,reserved_by,ref,reserved_at FROM aqsa_outgoing_log WHERE company_id=? ORDER BY number DESC LIMIT ?',companyId,n)};
  },
  /** Only an empty counter row can be seeded; a second seed is refused, never overwritten. */
  async seed({companyId,nextNumber,skipped=[]}){
   company(companyId);positive(nextNumber,'INVALID_NEXT_NUMBER');
   if(!Array.isArray(skipped)||skipped.length>200||!skipped.every(n=>Number.isSafeInteger(n)&&n>=1))throw new ApiError('INVALID_SKIPPED',400);
   const r=await db.prepare('INSERT OR IGNORE INTO aqsa_outgoing_counter(company_id,next_number,skipped_json,updated_at) VALUES(?,?,?,?)')
    .bind(companyId,nextNumber,JSON.stringify([...new Set(skipped)].sort((a,b)=>a-b)),now()).run();
   if(r.meta?.changes!==1)throw new ApiError('already_seeded',409);
   return {company_id:companyId,next_number:nextNumber};
  }
 };
}
