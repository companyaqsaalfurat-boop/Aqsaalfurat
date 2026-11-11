import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {MemoryStore} from '../../aqsa-executor/memory-store.mjs';
import {createDocumentLane,countPages} from '../document-lane.mjs';
import {createMemoryResultCache,createD1ResultCache,resultCacheKey,promptVersion} from '../result-cache.mjs';
import {sqliteD1} from '../../../../tests/helpers/d1.mjs';

const KEY='synthetic-anthropic-key-for-tests-only-0123456789';
const NOW=Date.UTC(2026,10,11,9,0,0)/1000,MONTH='2026-11';
const env={SUHAIL_DOCUMENT_LANE_ENABLED:'1',ANTHROPIC_API_KEY:KEY,
 SUHAIL_DOCUMENT_LANE_CONFIG:JSON.stringify({models:{study:'claude-sonnet-5-5',light:'claude-haiku-5-5'},maxInputTokens:150000,maxOutputTokens:6000})};
const pdf=(tag='a',pages=3)=>new TextEncoder().encode(`%PDF-1.4\n%${tag}\n`+Array.from({length:pages},(_,i)=>`${i+1} 0 obj <</Type /Page>> endobj\n`).join('')+'%%EOF');
const study={recipe_id:null,tender:{number:'8/2026',entity:'شركة غاز الشمال',title:'كنس وتنظيف',closing:'2026-11-05',closing_time:null,
 estimated_cost:null,validity_days:120,performance_pct:5,similar_years:null,similar_pct:null,items:[]},contradictions:[],
 eligibility_notes:[],study_text:'دراسة أولية للمناقصة 8/2026: الأهلية، الفلوس، الدفع، الغرامات. الحكم: لا ندخل.',missing_information:[]};
const reply=(body,usage={input_tokens:30000,output_tokens:2000,cache_creation_input_tokens:0,cache_read_input_tokens:0})=>
 new Response(JSON.stringify({stop_reason:'end_turn',content:[{type:'text',text:JSON.stringify(body)}],usage}),{status:200});
function harness({cache=createMemoryResultCache({now:()=>NOW}),answer=()=>reply({study,recipe_proposal:null})}={}){
 const store=new MemoryStore();store.provisionBudget(MONTH,5_000_000);
 const calls=[];
 const fetchImpl=async(url,options)=>{calls.push(JSON.parse(options.body));return answer(calls.length);};
 return {store,calls,cache,lane:createDocumentLane({env,store,fetchImpl,now:()=>NOW,staticContext:'ثوابت',resultCache:cache})};
}
const run=(lane,over={})=>lane.run({requestId:'req-'+Math.random().toString(36).slice(2,12),tenderId:'8-2026',task:'new_study',
 pdf:pdf(),name:'8.pdf',companyId:'aqsa-alfurat',...over});

test('the same tender studied twice costs one paid call; the second answer is the stored, validated one',async()=>{
 const {lane,calls,store}=harness();
 const first=await run(lane);
 assert.equal(calls.length,1);assert.deepEqual(first.cache,{hit:false});
 assert.ok(first.cost.estimatedCostMicros>0);
 const again=await run(lane,{name:'نسخة ثانية.pdf'});
 assert.equal(calls.length,1,'no second paid call');
 assert.equal(again.cache.hit,true);
 assert.equal(again.cost.estimatedCostMicros,0);
 assert.equal(again.cache.saved_micros,first.cost.estimatedCostMicros);
 assert.equal(again.study.source.name,'نسخة ثانية.pdf');
 assert.equal(again.study.source.sha256,first.study.source.sha256);
 assert.equal(again.study.authorized_to_build,false);
 assert.equal(store.usage.size,1,'the budget ledger saw one call only');
});

test('a retried request id is answered from the cache instead of failing as a replay',async()=>{
 const {lane,calls}=harness();
 await run(lane,{requestId:'req-retry-0001'});
 const retry=await run(lane,{requestId:'req-retry-0001'});
 assert.equal(retry.cache.hit,true);assert.equal(calls.length,1);
});

test('a changed file, another company, another task or no company always pays again (no stale or leaked answers)',async()=>{
 const {lane,calls}=harness();
 await run(lane);
 await run(lane,{pdf:pdf('b')});
 assert.equal(calls.length,2,'one changed byte = a new key');
 await run(lane,{companyId:'other-co'});
 assert.equal(calls.length,3,'company is part of the key');
 const noCompany=await run(lane,{companyId:null});
 assert.equal(calls.length,4);assert.equal(noCompany.cache,undefined,'without a company the cache is not used at all');
});

test('a rejected model answer is never cached',async()=>{
 const {lane,calls}=harness({answer:n=>n===1?reply({study:{...study,study_text:'x'}}):reply({study,recipe_proposal:null})});
 await assert.rejects(()=>run(lane),e=>e.code==='INVALID_AI_OUTPUT');
 const ok=await run(lane);
 assert.equal(calls.length,2);assert.deepEqual(ok.cache,{hit:false});
});

test('a broken cache is a miss, not an outage',async()=>{
 const broken={async get(){throw Error('no such table');},async put(){throw Error('no such table');}};
 const {lane,calls}=harness({cache:broken});
 const a=await run(lane),b=await run(lane);
 assert.equal(a.ok,true);assert.equal(b.ok,true);assert.equal(calls.length,2);
});

test('the route can hand over the base64 it already holds (no 20 MB re-encode)',async()=>{
 const {lane,calls}=harness();
 const bytes=pdf('c');
 const b64=Buffer.from(bytes).toString('base64');
 await run(lane,{pdf:bytes,pdfBase64:b64});
 assert.equal(calls[0].messages[0].content[0].source.data,b64);
});

test('the cache key ignores JSON key order but not content, prompt or model',async()=>{
 const pv=await promptVersion({rules:'r',staticContext:'s'});
 const base={companyId:'aqsa-alfurat',task:'fill_fields',model:'claude-haiku-5-5',promptVersion:pv,sourceSha:'a'.repeat(64),documentMode:'pdf'};
 const k1=await resultCacheKey({...base,recipe:{a:1,b:{c:2,d:3}},missingFields:['x','y'],baseStudy:{t:1,u:2}});
 const k2=await resultCacheKey({...base,recipe:{b:{d:3,c:2},a:1},missingFields:['y','x'],baseStudy:{u:2,t:1}});
 assert.equal(k1,k2);
 assert.notEqual(k1,await resultCacheKey({...base,recipe:{a:2,b:{c:2,d:3}},missingFields:['x','y'],baseStudy:{t:1,u:2}}));
 assert.notEqual(k1,await resultCacheKey({...base,model:'claude-sonnet-5-5',recipe:{a:1,b:{c:2,d:3}},missingFields:['x','y'],baseStudy:{t:1,u:2}}));
 assert.notEqual(pv,await promptVersion({rules:'r2',staticContext:'s'}));
 await assert.rejects(()=>resultCacheKey({...base,companyId:''}),/CACHE_COMPANY_REQUIRED/);
});

test('D1 cache with the real migration: company isolation, expiry, hit counter and saving report',async()=>{
 const {db,adapter}=sqliteD1();
 db.exec(readFileSync(new URL('../../aqsa-executor/aqsa_executor_007_ai_result_cache_REVIEW_ONLY.sql',import.meta.url),'utf8'));
 let t=NOW;
 const cache=createD1ResultCache(adapter,{now:()=>t,ttlSeconds:100});
 const entry={key:'k'.repeat(64),companyId:'aqsa-alfurat',task:'new_study',model:'claude-sonnet-5-5',sourceSha:'a'.repeat(64),
  promptVersion:'b'.repeat(64),result:{ok:true,study:{x:1}},costMicros:92500};
 await cache.put(entry);
 await cache.put({...entry,result:{ok:true,study:{x:'overwrite'}}});
 assert.equal(await cache.get(entry.key,'other-co'),null);
 const hit=await cache.get(entry.key,'aqsa-alfurat');
 assert.deepEqual(hit.result,{ok:true,study:{x:1}},'first validated answer wins');
 await cache.get(entry.key,'aqsa-alfurat');
 assert.deepEqual(await cache.stats('aqsa-alfurat'),{entries:1,hits:2,savedMicros:185000});
 t+=101;
 assert.equal(await cache.get(entry.key,'aqsa-alfurat'),null,'expired entries are not served');
});

test('countPages counts objects that cross a window boundary exactly once',()=>{
 const bytes=pdf('d',9);
 for(const w of [7,13,16,64,1<<20])assert.equal(countPages(bytes,w),9,'window '+w);
 assert.equal(countPages(new TextEncoder().encode('%PDF-1.7 compressed'),8),null);
});
