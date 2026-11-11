// بطاقة EVIDENCE-MEMORY: ذاكرة أدلة بالصفحة. D1 = SQLite محلي بالهجرة الحقيقية 011 (tests/helpers/d1.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {sqliteD1} from './helpers/d1.mjs';
import {createEvidenceApi} from '../bot/cloudflare/aqsa-integration/evidence-api.mjs';
import {createD1EvidenceStore,keysForQuestion,validateFactoryEvidence,factView,normalizeAr} from '../bot/cloudflare/suhail-memory/evidence.mjs';
import {createLiveService} from '../bot/cloudflare/aqsa-integration/service.mjs';
import {MemoryStore} from '../bot/cloudflare/aqsa-executor/memory-store.mjs';
import {ApiError} from '../bot/cloudflare/aqsa-executor/validation.mjs';

const MIGRATION='aqsa_executor_011_evidence_REVIEW_ONLY.sql';
const sql=readFileSync(new URL('../bot/cloudflare/aqsa-executor/'+MIGRATION,import.meta.url),'utf8');
const sha=s=>createHash('sha256').update(s).digest('hex');
const origin='https://office.test';
const A='aqsa-alfurat',B='other-co';
const people={
 owner:{verified:true,userId:'harith',role:'owner',companyId:A},
 director:{verified:true,userId:'hussein',role:'director',companyId:A},
 ownerB:{verified:true,userId:'harith',role:'owner',companyId:B}
};

// No AI and no network anywhere in this card: any fetch during these tests is a failure.
const realFetch=globalThis.fetch;
test.before(()=>{globalThis.fetch=()=>{throw new Error('NETWORK_CALL_FORBIDDEN_IN_EVIDENCE_MEMORY');};});
test.after(()=>{globalThis.fetch=realFetch;});

/** A condense result as factory_agent reports it (synthetic document, no real tender). */
function condenseResult(bytes,{payment='شروط الدفع: تدفع المستحقات خلال 30 يوماً من الاستلام',extraFact=null}={}){
 const s=sha(bytes);
 const p1='الكلفة التخمينية: 75000000 دينار',p2=payment;
 return {op:'tender_condense',data:{source:{name:'synthetic.pdf',sha256:s},complete:true,pages:2,
  evidence:{schema:1,source_sha256:s,
   pages:[{page:1,text_sha256:sha(p1),chars:p1.length,ocr:false,readable:true},{page:2,text_sha256:sha(p2),chars:p2.length,ocr:false,readable:true}],
   facts:[{key:'estimated_cost',value:p1,page:1,quote:p1,origin:'rules'},{key:'payment',value:p2,page:2,quote:p2,origin:'rules'},...(extraFact?[extraFact]:[])]}}};
}
function setup({migrate=true}={}){
 const {db,adapter}=sqliteD1();
 if(migrate)db.exec(sql);
 let t=1_800_000_000;
 const store=createD1EvidenceStore(adapter,{now:()=>t});
 const jobs=new Map();
 const addJob=(jobId,result,{target='factory',op='tender_condense',state='completed',type='laptop_command'}={})=>
  jobs.set(jobId,{job:{jobId,type,state,params:{op,target,args:{}},result},data:result?.data??null});
 const api=createEvidenceApi({store,
  verifySession:async req=>{const who=people[req.headers.get('x-test-who')];if(!who)throw new ApiError('UNAUTHENTICATED',401);return who;},
  readFactoryResult:async id=>jobs.get(id)??null});
 const call=async(who,path,body)=>{
  const r=await api.fetch(new Request(origin+path,body===undefined?{headers:{'x-test-who':who}}:
   {method:'POST',headers:{'x-test-who':who,'content-type':'application/json'},body:JSON.stringify(body)}));
  return {status:r.status,body:await r.json()};
 };
 return {db,store,addJob,call,tick:(n=1)=>{t+=n;}};
}

test('migration 011 applies on top of 001..003 and its CHECKs hold the rules',()=>{
 const {db}=setup();
 const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'suhail_doc_%' ORDER BY name").all().map(r=>r.name);
 assert.deepEqual(tables,['suhail_doc_facts','suhail_doc_pages','suhail_doc_sources']);
 const ins=(origin,by)=>db.prepare(`INSERT INTO suhail_doc_facts(fact_id,company_id,source_sha256,key,value,page,quote,origin,verified_by,verified_at,created_at)
  VALUES(?,?,?,?,?,?,?,?,?,?,1)`).run(sha(origin+by),A,'a'.repeat(64),'payment','v',1,'q',origin,by,by?1:null);
 assert.throws(()=>ins('model',null),/CHECK/);              // origin ∈ rules|ai|human
 assert.throws(()=>ins('human',null),/CHECK/);              // a human fact is a verified fact
 ins('ai',null);ins('rules',null);ins('human','harith');
 assert.match(sql,/REVIEW ONLY/);assert.doesNotMatch(sql,/DROP TABLE(?! suhail_doc)/);
});

test('ingest from a signed factory job, then «شروط الدفع؟» answers with the page and the verbatim quote, no AI',async()=>{
 const {addJob,call}=setup();
 const res=condenseResult('PDF-v1');
 addJob('job-1',res);
 const ing=await call('owner','/api/aqsa/v1/evidence/ingest',{job_id:'job-1',tender_id:'T-1'});
 assert.equal(ing.status,200);
 assert.deepEqual([ing.body.pages,ing.body.facts,ing.body.new_source],[2,2,true]);
 const again=await call('owner','/api/aqsa/v1/evidence/ingest',{job_id:'job-1',tender_id:'T-1'});
 assert.equal(again.body.new_source,false,'re-ingest is idempotent');
 const ask=await call('director','/api/aqsa/v1/evidence/ask?tender_id=T-1&q='+encodeURIComponent('شروط الدفع؟'));
 assert.equal(ask.status,200);
 assert.equal(ask.body.ai_used,false);
 assert.deepEqual(ask.body.keys,['payment']);
 assert.equal(ask.body.answers.length,1);
 const a=ask.body.answers[0];
 assert.equal(a.page,2);assert.equal(a.quote,res.data.evidence.facts[1].quote);
 assert.equal(a.origin,'rules');assert.equal(a.kind,'document');assert.equal(a.display,'من الوثيقة صفحة 2');
 assert.equal(a.verified,false,'a rules fact is document text, but nobody approved it yet');
 const none=await call('owner','/api/aqsa/v1/evidence/ask?tender_id=T-1&q='+encodeURIComponent('شنو لون الغلاف'));
 assert.equal(none.body.matched,false);assert.equal(none.body.reason,'NO_RULE_FOR_QUESTION');assert.deepEqual(none.body.answers,[]);
 const missing=await call('owner','/api/aqsa/v1/evidence/ask?tender_id=T-1&key=penalties');
 assert.equal(missing.body.reason,'NOT_FOUND_IN_DOCUMENT');
});

test('one changed byte = new sha256 = new facts; the tender never answers from the old version again',async()=>{
 const {addJob,call,tick}=setup();
 const v1=condenseResult('PDF-v1'),v2=condenseResult('PDF-v2',{payment:'شروط الدفع: دفعة واحدة بعد 60 يوماً'});
 addJob('j1',v1);addJob('j2',v2);
 await call('owner','/api/aqsa/v1/evidence/ingest',{job_id:'j1',tender_id:'T-9'});
 tick(60);
 await call('owner','/api/aqsa/v1/evidence/ingest',{job_id:'j2',tender_id:'T-9'});
 assert.notEqual(v1.data.source.sha256,v2.data.source.sha256);
 const now=await call('owner','/api/aqsa/v1/evidence/ask?tender_id=T-9&key=payment');
 assert.equal(now.body.source.source_sha256,v2.data.source.sha256);
 assert.deepEqual(now.body.answers.map(a=>a.quote),['شروط الدفع: دفعة واحدة بعد 60 يوماً']);
 // The old source is still addressable by its own exact hash (history), and only ever returns its own facts.
 const old=await call('owner','/api/aqsa/v1/evidence/ask?source='+v1.data.source.sha256+'&key=payment');
 assert.deepEqual(old.body.answers.map(a=>a.quote),[v1.data.evidence.facts[1].quote]);
 const list=await call('owner','/api/aqsa/v1/evidence/sources?tender_id=T-9');
 assert.deepEqual(list.body.sources.map(s=>s.source_sha256),[v2.data.source.sha256,v1.data.source.sha256]);
});

test('AI facts are stored unverified, shown as suggestions, and only a person with op.knowledge.approve verifies them',async()=>{
 const {addJob,call,store}=setup();
 const r=condenseResult('PDF-ai');addJob('j',r);
 await call('owner','/api/aqsa/v1/evidence/ingest',{job_id:'j'});
 const s=r.data.source.sha256;
 const {factIds}=await store.addAiSuggestions({companyId:A,sourceSha:s,facts:[{key:'penalties',value:'غرامة 10%',page:2,quote:'غرامة 10%',verified_by:'ai'}]});
 await assert.rejects(()=>store.addAiSuggestions({companyId:A,sourceSha:s,facts:[{key:'penalties',value:'x',page:9,quote:'x'}]}),{code:'INVALID_EVIDENCE'});
 await assert.rejects(()=>store.addAiSuggestions({companyId:B,sourceSha:s,facts:[{key:'penalties',value:'x',page:1,quote:'x'}]}),{code:'SOURCE_NOT_FOUND'});
 const ask=await call('owner','/api/aqsa/v1/evidence/ask?source='+s+'&q='+encodeURIComponent('شكد الغرامات'));
 const ai=ask.body.answers.find(a=>a.origin==='ai');
 assert.equal(ai.verified,false,'a model cannot verify its own fact');
 assert.equal(ai.kind,'ai_suggestion');assert.match(ai.display,/اقتراح الذكاء — غير موثّق/);
 assert.equal((await call('director','/api/aqsa/v1/evidence/approve',{fact_id:factIds[0]})).status,403,'legacy policy: the director cannot approve');
 assert.equal((await call('ownerB','/api/aqsa/v1/evidence/approve',{fact_id:factIds[0]})).status,404,'another company cannot even see it');
 const ok=await call('owner','/api/aqsa/v1/evidence/approve',{fact_id:factIds[0]});
 assert.equal(ok.status,200);assert.equal(ok.body.approved,true);
 assert.equal(ok.body.fact.verified_by,'harith');assert.equal(ok.body.fact.kind,'ai_suggestion');assert.match(ok.body.fact.display,/اعتُمد/);
 const twice=await call('owner','/api/aqsa/v1/evidence/approve',{fact_id:factIds[0]});
 assert.equal(twice.body.approved,false);assert.equal(twice.body.fact.verified_by,'harith');
});

test('company isolation: another company reads nothing, not even that the source exists',async()=>{
 const {addJob,call,store}=setup();
 const r=condenseResult('PDF-iso');addJob('j',r);
 await call('owner','/api/aqsa/v1/evidence/ingest',{job_id:'j',tender_id:'T-1'});
 const s=r.data.source.sha256;
 assert.equal((await call('ownerB','/api/aqsa/v1/evidence/ask?source='+s+'&key=payment')).body.error,'SOURCE_NOT_FOUND');
 assert.equal((await call('ownerB','/api/aqsa/v1/evidence/ask?tender_id=T-1&key=payment')).body.error,'SOURCE_NOT_FOUND');
 assert.deepEqual((await call('ownerB','/api/aqsa/v1/evidence/sources')).body.sources,[]);
 assert.deepEqual(await store.facts(B,s),[]);
 assert.deepEqual(await store.pages(B,s),[]);
 assert.equal((await store.pages(A,s)).length,2);
});

test('ingest accepts only a completed factory condense job and refuses injected or malformed evidence',async()=>{
 const {addJob,call}=setup();
 const good=condenseResult('PDF-x');
 addJob('office',good,{target:'office'});
 addJob('study',good,{op:'tender_study'});
 addJob('run',good,{state:'running'});
 addJob('old',{op:'tender_condense',data:{source:good.data.source,complete:true}});
 const inject=condenseResult('PDF-y',{extraFact:{key:'payment',value:'x',page:1,quote:'x',origin:'human'}});addJob('inject',inject);
 const aiInject=condenseResult('PDF-z',{extraFact:{key:'payment',value:'x',page:1,quote:'x',origin:'ai'}});addJob('ai',aiInject);
 const wrongPage=condenseResult('PDF-w',{extraFact:{key:'payment',value:'x',page:7,quote:'x',origin:'rules'}});addJob('page',wrongPage);
 const ctrl=condenseResult('PDF-c',{extraFact:{key:'payment',value:'x\u0007',page:1,quote:'x\u0007',origin:'rules'}});addJob('ctrl',ctrl);
 const unknownKey=condenseResult('PDF-k',{extraFact:{key:'bank_account',value:'x',page:1,quote:'x',origin:'rules'}});addJob('key',unknownKey);
 const mismatch=condenseResult('PDF-m');mismatch.data.source={...mismatch.data.source,sha256:sha('other')};addJob('mismatch',mismatch);
 const expect={missing:404,office:404,study:404,run:409,old:422,inject:422,ai:422,page:422,ctrl:422,key:422,mismatch:422};
 for(const [job,status] of Object.entries(expect))
  assert.equal((await call('owner','/api/aqsa/v1/evidence/ingest',{job_id:job})).status,status,job);
 assert.equal((await call('owner','/api/aqsa/v1/evidence/ingest',{job_id:'j',origin:'rules'})).status,400,'no extra fields');
 assert.equal((await call('nobody','/api/aqsa/v1/evidence/ingest',{job_id:'office'})).status,401,'no session = 401');
 assert.deepEqual((await call('owner','/api/aqsa/v1/evidence/sources')).body.sources,[],'nothing was written');
});

test('without migration 011 every route answers EVIDENCE_DISABLED (404), never a 500',async()=>{
 const {addJob,call}=setup({migrate:false});
 addJob('j',condenseResult('PDF-n'));
 for(const [path,body] of [['/api/aqsa/v1/evidence/ingest',{job_id:'j'}],['/api/aqsa/v1/evidence/sources'],
  ['/api/aqsa/v1/evidence/ask?source='+'a'.repeat(64)+'&key=payment'],['/api/aqsa/v1/evidence/approve',{fact_id:'b'.repeat(64)}]]){
  const r=await call('owner',path,body);
  assert.deepEqual([r.status,r.body.error],[404,'EVIDENCE_DISABLED'],path);
 }
});

test('flag off: the live service answers EVIDENCE_DISABLED on every evidence path',async()=>{
 const service=createLiveService({store:new MemoryStore(),businessPorts:{},secret:'s'.repeat(40),origin,companies:[A],
  resolvePin:async()=>null,currentFp:async()=>null});
 for(const p of ['/api/aqsa/v1/evidence/ask?key=payment','/api/aqsa/v1/evidence/sources']){
  const r=await service.fetch(new Request(origin+p));
  assert.equal(r.status,404);assert.equal((await r.json()).error,'EVIDENCE_DISABLED');
 }
});

test('question routing is rules only and picks the most specific field',()=>{
 const cases={'شروط الدفع؟':['payment'],'شلون الدفعات':['payment'],'مدة نفاذ العطاء':['offer_validity'],'مدة التنفيذ؟':['execution_duration'],
  'كفالة حسن التنفيذ':['performance'],'شكد الكلفة التخمينية':['estimated_cost'],'التأمينات الأولية':['bid_security'],
  'آخر موعد للتقديم':['closing'],'العمل المماثل':['similar_work'],'الملاءة المالية':['liquidity'],'غرامة التأخير':['penalties'],
  'payment':['payment'],'شنو لون الغلاف':[],'':[]};
 for(const [q,keys] of Object.entries(cases))assert.deepEqual(keysForQuestion(q),keys,q);
 assert.equal(normalizeAr('الكلفةُ ٧٥'),'الكلفه 75');
});

test('validator: the laptop contributes rules facts only, bound to an indexed page of the same source',()=>{
 const r=condenseResult('PDF-v');
 const ok=validateFactoryEvidence(r.data.evidence,{sourceSha:r.data.source.sha256});
 assert.equal(ok.facts.every(f=>f.origin==='rules'),true);
 assert.throws(()=>validateFactoryEvidence({...r.data.evidence,schema:2},{sourceSha:r.data.source.sha256}),{code:'INVALID_EVIDENCE'});
 assert.throws(()=>validateFactoryEvidence({...r.data.evidence,pages:[...r.data.evidence.pages,r.data.evidence.pages[0]]},{sourceSha:r.data.source.sha256}),{code:'INVALID_EVIDENCE'});
 assert.equal(factView({fact_id:'f',key:'payment',value:'v',page:3,quote:'q',origin:'human',verified_by:'harith',verified_at:1}).display,'من الوثيقة صفحة 3');
});

test('the study page renders evidence with textContent only and hides the box when the server says disabled',()=>{
 const ui=readFileSync(new URL('../bot/cloudflare/suhail-app/src/tender-study.mjs',import.meta.url),'utf8');
 const html=readFileSync(new URL('../bot/cloudflare/suhail-app/study.html',import.meta.url),'utf8');
 assert.match(html,/id="evidenceCard" hidden/);
 for(const id of ['evidenceQ','evidenceAsk','evidenceAnswers'])assert.match(html,new RegExp(`id="${id}"`));
 assert.doesNotMatch(ui,/innerHTML/);
 assert.match(ui,/quote\.textContent=a\.quote/);
 assert.match(ui,/EVIDENCE_DISABLED/);
 assert.match(ui,/ai_suggestion/);
});
