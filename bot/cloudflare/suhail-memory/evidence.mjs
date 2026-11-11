/**
 * ذاكرة الأدلة بالصفحة (بطاقة EVIDENCE-MEMORY): الوثيقة تنقرا مرة وحدة على لابتوب حارث (condense.py)، وتنفهرس
 * بالصفحة، وسؤال مثل «شروط الدفع؟» ينجاوب من نص الصفحة الحرفي بالقواعد — بدون أي استدعاء ذكاء.
 *
 * Invariants (each one has a test):
 *  - A fact is bound to source_sha256 + page + verbatim quote. One changed byte = new sha256 = new rows; the old
 *    sha's facts are never returned for the new one, and a tender always answers from its LATEST source only.
 *  - origin ∈ rules|ai|human. AI facts are stored unverified and stay so until a person approves them.
 *  - Document text is untrusted data: it is validated for shape/size and returned as data, never interpreted.
 *  - company_id is part of every key and every query.
 *  - A missing table (migration 011 not applied) answers EVIDENCE_DISABLED (404), never a 500.
 */
import {sha256,stable} from '../aqsa-executor/crypto.mjs';
import {ApiError} from '../aqsa-executor/validation.mjs';

export const EVIDENCE_SCHEMA=1;
const HEX64=/^[a-f0-9]{64}$/;
const COMPANY=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/;
const TENDER=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/;
const CONTROL=/[\u0000-\u0008\u000b-\u001f\u007f]/;
const MAX_PAGES=5000,MAX_FACTS=400,MAX_TEXT=600;

/** Fields condense.py extracts (FIELDS there) with their Arabic labels and the question words that reach them. */
export const EVIDENCE_KEYS=Object.freeze({
 estimated_cost:{label:'الكلفة التخمينية',words:['التخميني','الكلفه','الكلفة','القيمه التخمينيه','المبلغ التخميني','كم السعر','السعر التخميني']},
 closing:{label:'موعد الغلق',words:['الغلق','اخر موعد','موعد التقديم','تاريخ التقديم','متى تغلق','يغلق','تسد']},
 bid_security:{label:'التأمينات الأولية',words:['التامينات','تامينات','ضمان العطاء','كفاله العطاء','التامينات الاوليه']},
 performance:{label:'حسن التنفيذ',words:['حسن التنفيذ','حسن الاداء','كفاله حسن','ضمان حسن']},
 similar_work:{label:'العمل المماثل',words:['مماثل','العمل المماثل','الاعمال المماثله']},
 liquidity:{label:'السيولة',words:['السيوله','الملاءه','الملائه','كشف مصرف','كشف حساب']},
 execution_duration:{label:'مدة التنفيذ',words:['مده التنفيذ','فتره التنفيذ','مده التجهيز','مده الانجاز','كم يوم','كم مده','التنفيذ']},
 offer_validity:{label:'نفاذ العطاء',words:['نفاذ','نفاذيه','صلاحيه العطاء']},
 penalties:{label:'الغرامات',words:['غرام','الغرامات','غرامه التاخير','تاخير']},
 payment:{label:'شروط الدفع',words:['الدفع','الدفعات','سداد','المستحقات','التسديد','الصرف','الفلوس شلون']}
});
const KEYS=new Set(Object.keys(EVIDENCE_KEYS));

/** Same folding as condense.normalize(): tashkeel, Arabic-Indic digits, alef/ya/ta-marbuta forms, case, spaces. */
export function normalizeAr(text){
 return String(text??'').normalize('NFKC').replace(/[ً-ٰٟـ]/g,'')
  .replace(/[٠-٩]/g,d=>String(d.charCodeAt(0)-0x660)).replace(/[۰-۹]/g,d=>String(d.charCodeAt(0)-0x6f0))
  .replace(/[أإآ]/g,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه').replace(/\s+/g,' ').trim().toLowerCase();
}

/**
 * Rules-only routing of a question to evidence keys. The longest matching phrase wins, so «مدة نفاذ العطاء» goes to
 * offer_validity, not execution_duration. No match = [] (the caller says the rules are not enough; no AI is called).
 */
export function keysForQuestion(question){
 const q=normalizeAr(question).slice(0,300);
 if(!q)return [];
 const exact=Object.keys(EVIDENCE_KEYS).find(k=>q===k);
 if(exact)return [exact];
 const score={};
 for(const [key,{label,words}] of Object.entries(EVIDENCE_KEYS))
  for(const w of [normalizeAr(label),...words.map(normalizeAr)])if(q.includes(w))score[key]=Math.max(score[key]??0,w.length);
 const best=Math.max(0,...Object.values(score));
 return best?Object.keys(score).filter(k=>score[k]===best).sort():[];
}

const str=(v,max,{min=0}={})=>{
 if(typeof v!=='string'||v.length<min||v.length>max||CONTROL.test(v))throw new ApiError('INVALID_EVIDENCE',422);
 return v;
};
const int=(v,lo,hi)=>{if(!Number.isSafeInteger(v)||v<lo||v>hi)throw new ApiError('INVALID_EVIDENCE',422);return v;};

/**
 * Validates the evidence block of a signed factory condense result. Everything in it came from a document, so it is
 * checked for shape and size only, and the origin is forced: the laptop can only ever contribute 'rules' facts.
 */
export function validateFactoryEvidence(evidence,{sourceSha}){
 if(!evidence||typeof evidence!=='object'||Array.isArray(evidence)||evidence.schema!==EVIDENCE_SCHEMA)throw new ApiError('INVALID_EVIDENCE',422);
 if(!HEX64.test(sourceSha??'')||evidence.source_sha256!==sourceSha)throw new ApiError('EVIDENCE_SOURCE_MISMATCH',422);
 if(!Array.isArray(evidence.pages)||evidence.pages.length>MAX_PAGES||!Array.isArray(evidence.facts)||evidence.facts.length>MAX_FACTS)
  throw new ApiError('INVALID_EVIDENCE',422);
 const pages=new Map();
 for(const p of evidence.pages){
  if(!p||typeof p!=='object')throw new ApiError('INVALID_EVIDENCE',422);
  const page=int(p.page,1,MAX_PAGES);
  if(pages.has(page)||!HEX64.test(p.text_sha256??'')||typeof p.ocr!=='boolean'||typeof p.readable!=='boolean')throw new ApiError('INVALID_EVIDENCE',422);
  pages.set(page,{page,textSha256:p.text_sha256,chars:int(p.chars,0,10_000_000),ocr:p.ocr,readable:p.readable});
 }
 const facts=evidence.facts.map(f=>{
  if(!f||typeof f!=='object'||f.origin!=='rules'||!KEYS.has(f.key))throw new ApiError('INVALID_EVIDENCE',422);
  const page=int(f.page,1,MAX_PAGES);
  if(!pages.has(page))throw new ApiError('INVALID_EVIDENCE',422);   // a fact must point at an indexed page
  return {key:f.key,value:str(f.value,MAX_TEXT,{min:1}),page,quote:str(f.quote,MAX_TEXT,{min:1}),origin:'rules'};
 });
 return {pages:[...pages.values()],facts};
}

export async function factId({companyId,sourceSha,key,page,quote,origin}){
 return sha256(stable({schema:EVIDENCE_SCHEMA,companyId,sourceSha,key,page,quote,origin}));
}

/** How the UI must present a fact: a document page, or a model suggestion (never shown as a document fact). */
export function factView(row){
 const verified=row.verified_by!==null&&row.verified_by!==undefined;
 const fromDocument=row.origin!=='ai';
 return {fact_id:row.fact_id,key:row.key,label:EVIDENCE_KEYS[row.key]?.label??row.key,value:row.value,page:row.page,quote:row.quote,
  origin:row.origin,verified,verified_by:verified?row.verified_by:null,verified_at:verified?row.verified_at:null,
  kind:fromDocument?'document':'ai_suggestion',
  display:fromDocument?`من الوثيقة صفحة ${row.page}`:(verified?`اقتراح الذكاء (اعتُمد) — صفحة ${row.page}`:`اقتراح الذكاء — غير موثّق، راجع صفحة ${row.page}`)};
}

const missingTable=e=>/no such table|no such column/i.test(String(e?.message??e));
async function guard(fn){
 try{return await fn();}
 catch(e){if(e instanceof ApiError)throw e;if(missingTable(e))throw new ApiError('EVIDENCE_DISABLED',404);throw e;}
}
const checkCompany=c=>{if(!COMPANY.test(c??''))throw new ApiError('COMPANY_REQUIRED',400);return c;};
const checkSha=s=>{if(!HEX64.test(s??''))throw new ApiError('INVALID_SOURCE',400);return s;};

/** D1 store over migration 011. Every statement filters by company_id. */
export function createD1EvidenceStore(db,{now=()=>Math.floor(Date.now()/1000)}={}){
 if(!db?.prepare)throw Error('D1_BINDING_REQUIRED');
 const q=(sql,...v)=>db.prepare(sql).bind(...v);
 const source=r=>r?{sourceSha:r.source_sha256,name:r.name,tenderId:r.tender_id??null,pages:r.pages,complete:r.complete===1,
  reader:r.reader,jobId:r.job_id??null,createdBy:r.created_by,createdAt:r.created_at}:null;
 return Object.freeze({
  /** Idempotent: the same source (same sha) ingested twice adds nothing; its first record stays. */
  ingest:({companyId,sourceSha,name,tenderId=null,complete,reader,jobId=null,createdBy,pages,facts})=>guard(async()=>{
   checkCompany(companyId);checkSha(sourceSha);
   if(tenderId!==null&&!TENDER.test(tenderId))throw new ApiError('INVALID_TENDER',400);
   const t=now();
   const ids=await Promise.all(facts.map(f=>factId({companyId,sourceSha,...f})));
   const stmts=[q(`INSERT OR IGNORE INTO suhail_doc_sources(company_id,source_sha256,name,tender_id,pages,complete,reader,job_id,created_by,created_at)
     VALUES(?,?,?,?,?,?,?,?,?,?)`,companyId,sourceSha,str(name,160,{min:1}),tenderId,pages.length,complete?1:0,str(reader,80,{min:1}),jobId,createdBy,t),
    ...pages.map(p=>q(`INSERT OR IGNORE INTO suhail_doc_pages(company_id,source_sha256,page,text_sha256,chars,ocr,readable,created_at)
     VALUES(?,?,?,?,?,?,?,?)`,companyId,sourceSha,p.page,p.textSha256,p.chars,p.ocr?1:0,p.readable?1:0,t)),
    ...facts.map((f,i)=>q(`INSERT OR IGNORE INTO suhail_doc_facts(fact_id,company_id,source_sha256,key,value,page,quote,origin,verified_by,verified_at,created_at)
     VALUES(?,?,?,?,?,?,?,?,NULL,NULL,?)`,ids[i],companyId,sourceSha,f.key,f.value,f.page,f.quote,f.origin,t))];
   const res=await db.batch(stmts);
   return {sourceSha,newSource:(res[0]?.meta?.changes??0)>0,facts:facts.length,pages:pages.length};
  }),
  /**
   * AI suggestions (a later card supplies them; this card never calls a model). Stored unverified, always.
   * The source must already be indexed for this company and every page must exist in its index.
   */
  addAiSuggestions:({companyId,sourceSha,facts})=>guard(async()=>{
   checkCompany(companyId);checkSha(sourceSha);
   const src=await q('SELECT pages FROM suhail_doc_sources WHERE company_id=? AND source_sha256=?',companyId,sourceSha).first();
   if(!src)throw new ApiError('SOURCE_NOT_FOUND',404);
   const t=now(),clean=[];
   for(const f of facts){
    if(!f||!KEYS.has(f.key))throw new ApiError('INVALID_EVIDENCE',422);
    const page=int(f.page,1,src.pages);
    clean.push({key:f.key,value:str(f.value,MAX_TEXT,{min:1}),page,quote:str(f.quote,MAX_TEXT,{min:1}),origin:'ai'});
   }
   const ids=await Promise.all(clean.map(f=>factId({companyId,sourceSha,...f})));
   if(clean.length)await db.batch(clean.map((f,i)=>q(`INSERT OR IGNORE INTO suhail_doc_facts(fact_id,company_id,source_sha256,key,value,page,quote,origin,verified_by,verified_at,created_at)
     VALUES(?,?,?,?,?,?,?,'ai',NULL,NULL,?)`,ids[i],companyId,sourceSha,f.key,f.value,f.page,f.quote,t)));
   return {added:clean.length,factIds:ids};
  }),
  readSource:(companyId,sourceSha)=>guard(async()=>source(await q('SELECT * FROM suhail_doc_sources WHERE company_id=? AND source_sha256=?',
   checkCompany(companyId),checkSha(sourceSha)).first())),
  /** The newest source of a tender: an older version of the document is never answered from again. */
  latestForTender:(companyId,tenderId)=>guard(async()=>{
   if(!TENDER.test(tenderId??''))throw new ApiError('INVALID_TENDER',400);
   return source(await q(`SELECT * FROM suhail_doc_sources WHERE company_id=? AND tender_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1`,
    checkCompany(companyId),tenderId).first());
  }),
  listSources:(companyId,{tenderId=null,limit=20}={})=>guard(async()=>{
   checkCompany(companyId);
   const n=Math.min(100,Math.max(1,limit|0));
   const r=tenderId===null
    ?await q('SELECT * FROM suhail_doc_sources WHERE company_id=? ORDER BY created_at DESC,rowid DESC LIMIT ?',companyId,n).all()
    :await q('SELECT * FROM suhail_doc_sources WHERE company_id=? AND tender_id=? ORDER BY created_at DESC,rowid DESC LIMIT ?',companyId,tenderId,n).all();
   return (r.results??[]).map(source);
  }),
  pages:(companyId,sourceSha)=>guard(async()=>(await q(`SELECT page,text_sha256,chars,ocr,readable FROM suhail_doc_pages
    WHERE company_id=? AND source_sha256=? ORDER BY page`,checkCompany(companyId),checkSha(sourceSha)).all()).results??[]),
  /** Facts of exactly this source. Document facts (rules/human) first, then AI suggestions; then by page. */
  facts:(companyId,sourceSha,keys=null)=>guard(async()=>{
   checkCompany(companyId);checkSha(sourceSha);
   const list=keys===null?null:[...new Set(keys)].filter(k=>KEYS.has(k));
   if(list&&!list.length)return [];
   const r=await q(`SELECT * FROM suhail_doc_facts WHERE company_id=? AND source_sha256=?${list?` AND key IN (${list.map(()=>'?').join(',')})`:''}
     ORDER BY CASE origin WHEN 'ai' THEN 1 ELSE 0 END,key,page,created_at`,companyId,sourceSha,...(list??[])).all();
   return r.results??[];
  }),
  /** A person approves one fact (any origin). Already-approved facts keep their first approver. */
  approve:({companyId,factId:id,by})=>guard(async()=>{
   checkCompany(companyId);
   if(!HEX64.test(id??''))throw new ApiError('INVALID_FACT',400);
   const t=now();
   const row=await q(`UPDATE suhail_doc_facts SET verified_by=?,verified_at=? WHERE fact_id=? AND company_id=? AND verified_by IS NULL
     RETURNING *`,str(by,60,{min:1}),t,id,companyId).first();
   if(row)return {approved:true,fact:row};
   const old=await q('SELECT * FROM suhail_doc_facts WHERE fact_id=? AND company_id=?',id,companyId).first();
   if(!old)throw new ApiError('NOT_FOUND',404);           // another company's fact answers exactly like a missing one
   return {approved:false,fact:old};
  })
 });
}
