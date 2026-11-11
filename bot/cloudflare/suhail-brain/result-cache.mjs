/**
 * ذاكرة نتائج الذكاء (كاش مطابق): نفس الملف بالبايت + نفس المهمة + نفس الموديل + نفس نص التعليمات + نفس الشركة
 * = نفس النتيجة الموثّقة، بدون استدعاء مدفوع ثاني. أي تغيير بالملف أو التعليمات أو الموديل أو الوصفة يطلع مفتاح جديد،
 * فالنتيجة القديمة ما تنرجع أبداً لمحتوى تغيّر (إبطال تلقائي).
 *
 * Only validated, successful results are stored. A read or write failure (table not migrated, D1 down) is a
 * cache miss: the lane then behaves exactly as before and the paid call stays behind the budget ledger.
 * Company id is part of the key AND of every query, so one company's study can never answer another company.
 */
import {sha256,stable} from '../aqsa-executor/crypto.mjs';

export const RESULT_CACHE_SCHEMA=1;
export const RESULT_CACHE_TTL_SECONDS=180*24*3600;
const MAX_RESULT_BYTES=500_000;   // D1 row limit is 2 MB; a validated study is far below this
const HEX64=/^[a-f0-9]{64}$/;
const ID=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/;

/** Version of everything that shapes the model's answer and is not part of the per-document input. */
export async function promptVersion({rules,staticContext='',requestShape=''}){
 if(typeof rules!=='string'||!rules)throw Error('PROMPT_RULES_REQUIRED');
 return sha256(stable({rules,staticContext:String(staticContext),requestShape:String(requestShape)}));
}

/**
 * Canonical key. `recipe` and `baseStudy` are hashed through stable() so key order in JSON never changes the key.
 * condensedSha binds a condensed-text run to its exact summary (a different summary is a different input).
 */
export async function resultCacheKey({companyId,task,model,promptVersion:pv,sourceSha,documentMode,condensedSha=null,
  recipe=null,missingFields=[],baseStudy=null}){
 if(!ID.test(companyId??''))throw Error('CACHE_COMPANY_REQUIRED');
 if(!ID.test(task??'')||!ID.test(model??'')||!HEX64.test(pv??'')||!HEX64.test(sourceSha??''))throw Error('CACHE_KEY_INVALID');
 if(!['pdf','condensed','first_page'].includes(documentMode))throw Error('CACHE_KEY_INVALID');
 if(condensedSha!==null&&!HEX64.test(condensedSha))throw Error('CACHE_KEY_INVALID');
 return sha256(stable({schema:RESULT_CACHE_SCHEMA,companyId,task,model,promptVersion:pv,sourceSha,documentMode,condensedSha,
  recipe:recipe===null?null:await sha256(stable(recipe)),
  missingFields:[...missingFields].map(String).sort(),
  baseStudy:baseStudy===null?null:await sha256(stable(baseStudy))}));
}

function serialise(result){
 const text=JSON.stringify(result);
 if(text.length>MAX_RESULT_BYTES)throw Error('CACHE_RESULT_TOO_LARGE');
 return text;
}

/** D1 implementation (table from aqsa_executor_007_ai_result_cache_REVIEW_ONLY.sql). */
export function createD1ResultCache(db,{now=()=>Math.floor(Date.now()/1000),ttlSeconds=RESULT_CACHE_TTL_SECONDS}={}){
 if(!db?.prepare)throw Error('D1_BINDING_REQUIRED');
 return Object.freeze({
  async get(key,companyId){
   const t=now();
   const row=await db.prepare(`SELECT result_json,cost_micros,created_at FROM suhail_ai_result_cache
     WHERE cache_key=? AND company_id=? AND expires_at>?`).bind(key,companyId,t).first();
   if(!row)return null;
   // The hit counter feeds the saving report; losing one increment never changes a result.
   await db.prepare('UPDATE suhail_ai_result_cache SET hits=hits+1,last_hit_at=? WHERE cache_key=?').bind(t,key).run().catch(()=>{});
   return {result:JSON.parse(row.result_json),costMicros:row.cost_micros,createdAt:row.created_at};
  },
  async put({key,companyId,task,model,sourceSha,promptVersion:pv,result,costMicros}){
   const t=now();
   // First validated answer wins; a concurrent identical call cannot overwrite it.
   await db.prepare(`INSERT OR IGNORE INTO suhail_ai_result_cache(cache_key,company_id,task,model,source_sha256,prompt_version,
     result_json,cost_micros,hits,created_at,last_hit_at,expires_at) VALUES(?,?,?,?,?,?,?,?,0,?,NULL,?)`)
    .bind(key,companyId,task,model,sourceSha,pv,serialise(result),Math.max(0,costMicros|0),t,t+ttlSeconds).run();
  },
  /** Owner report: how much the cache saved (estimated, from the original call's charged cost). */
  async stats(companyId){
   const r=await db.prepare(`SELECT COUNT(*) AS entries,COALESCE(SUM(hits),0) AS hits,COALESCE(SUM(hits*cost_micros),0) AS saved
     FROM suhail_ai_result_cache WHERE company_id=? AND expires_at>?`).bind(companyId,now()).first();
   return {entries:r?.entries??0,hits:r?.hits??0,savedMicros:r?.saved??0};
  }
 });
}

/** In-memory twin for tests and local studio. Same semantics as the D1 one. */
export function createMemoryResultCache({now=()=>Math.floor(Date.now()/1000),ttlSeconds=RESULT_CACHE_TTL_SECONDS}={}){
 const rows=new Map();
 return Object.freeze({rows,
  async get(key,companyId){
   const r=rows.get(key);
   if(!r||r.companyId!==companyId||r.expiresAt<=now())return null;
   r.hits++;r.lastHitAt=now();
   return {result:JSON.parse(r.json),costMicros:r.costMicros,createdAt:r.createdAt};
  },
  async put({key,companyId,task,model,sourceSha,promptVersion:pv,result,costMicros}){
   if(rows.has(key))return;
   rows.set(key,{companyId,task,model,sourceSha,promptVersion:pv,json:serialise(result),costMicros:Math.max(0,costMicros|0),
    hits:0,createdAt:now(),lastHitAt:null,expiresAt:now()+ttlSeconds});
  },
  async stats(companyId){
   const live=[...rows.values()].filter(r=>r.companyId===companyId&&r.expiresAt>now());
   return {entries:live.length,hits:live.reduce((a,r)=>a+r.hits,0),savedMicros:live.reduce((a,r)=>a+r.hits*r.costMicros,0)};
  }
 });
}
