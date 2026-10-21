import test from 'node:test';
import assert from 'node:assert/strict';
import {createOptInOpenAIClassifier} from '../openai-classifier.mjs';
import {safeAiIntent} from '../intents.mjs';
import {createExecutor} from '../executor.mjs';
import {createRoutes} from '../routes.mjs';
import {MemoryStore} from '../memory-store.mjs';

const CLOCK=Math.floor(Date.UTC(2026,9,21,12)/1000);
const env={
 AQSA_OPENAI_ENABLED:'1',OPENAI_API_KEY:'test-key-replace-with-secret-in-cloudflare',
 AQSA_OPENAI_MODEL:'owner-approved-model',
 AQSA_OPENAI_INPUT_MICROS_PER_MILLION:'500000',
 AQSA_OPENAI_OUTPUT_MICROS_PER_MILLION:'2000000'
};
const uuid=()=>crypto.randomUUID();
const body=text=>({request_id:uuid(),conversation_id:'ai-test',text,client:'aqsa-live'});
const owner={verified:true,userId:'harith',role:'owner',companyId:'aqsa-alfurat'};
const director={verified:true,userId:'hussein',role:'director',companyId:'aqsa-alfurat'};
const reply=(intent='search_tenders',filters={})=>Response.json({
 choices:[{message:{content:JSON.stringify({
  intent,governorate:null,sector:null,query:null,...filters
 })}}],
 usage:{prompt_tokens:120,completion_tokens:36}
});
test('AI is OFF with no flag or secret; explicit opt-in needs a secret, approved model and prices',()=>{
 let called=0;
 const store=new MemoryStore();
 assert.equal(createOptInOpenAIClassifier({env:{},store,fetchImpl:()=>{called++;}}),null);
 assert.equal(createOptInOpenAIClassifier({env:{AQSA_OPENAI_ENABLED:'0'},store,fetchImpl:()=>{called++;}}),null);
 assert.throws(()=>createOptInOpenAIClassifier({env:{...env,OPENAI_API_KEY:''},store}),/AI_SECRET/);
 assert.throws(()=>createOptInOpenAIClassifier({env:{...env,AQSA_OPENAI_INPUT_MICROS_PER_MILLION:'0'},store}),/AI_APPROVED_PRICE/);
 assert.equal(called,0);
});
test('missing D1 monthly budget blocks OpenAI fetch; funded request uses fixed endpoint and reports tokens without transcript',async()=>{
 const store=new MemoryStore();
 let calls=0;
 const fakeFetch=async(url,init)=>{
  calls++;
  assert.equal(url,'https://api.openai.com/v1/chat/completions');
  assert.equal(init.headers.authorization,'Bearer '+env.OPENAI_API_KEY);
  const data=JSON.parse(init.body);
  assert.equal(data.model,env.AQSA_OPENAI_MODEL);
  assert.equal(data.response_format.type,'json_schema');
  assert.equal(data.response_format.json_schema.strict,true);
  assert.equal(data.messages.length,2);
  assert.equal(data.messages[1].content,'شنو جديد بالمناقصات؟');
  assert.equal(data.messages[0].content.includes(env.OPENAI_API_KEY),false);
  return reply('search_tenders',{governorate:'Kirkuk'});
 };
 const classifier=createOptInOpenAIClassifier({env,store,fetchImpl:fakeFetch,now:()=>CLOCK});
 await assert.rejects(()=>classifier({text:'شنو جديد بالمناقصات؟',requestId:uuid(),userId:'harith'}),{code:'BUDGET_NOT_CONFIGURED'});
 assert.equal(calls,0);
 await store.provisionBudget('2026-10',15000);
 const id=uuid();
 const output=await classifier({text:'شنو جديد بالمناقصات؟',requestId:id,userId:'harith'});
 assert.deepEqual(safeAiIntent(output),{intent:'search_tenders',args:{governorate:'Kirkuk'}});
 assert.equal(calls,1);
 await assert.rejects(()=>classifier({text:'مكرر',requestId:id,userId:'harith'}),{code:'AI_REQUEST_REPLAY'});
 assert.equal(calls,1);
 const summary=await store.monthTotal('2026-10');
 assert.equal(summary.apiCalls,1);
 assert.ok(summary.estimatedActualMicros>0&&summary.reservedMicros>=summary.estimatedActualMicros);
 const metadata=store.usage.get(id);
 assert.equal(metadata.text,undefined);
 assert.equal(metadata.result,undefined);
});
test('budget exhaustion and provider error do not break free/typed commands; no billable retry',async()=>{
 const store=new MemoryStore();let calls=0;
 const classifier=createOptInOpenAIClassifier({env,store,now:()=>CLOCK,fetchImpl:async()=>{calls++;return Response.json({error:'mock'}, {status:429});}});
 const executor=createExecutor({store,ports:{classifyWithAI:classifier}});
 const noBudget=await executor.turn(body('شغلة مالتنا غير معروفة'),owner);
 assert.equal(noBudget.status,'clarification');
 assert.equal(calls,0);
 await store.provisionBudget('2026-10',3500);
 const bad=await executor.turn(body('شنو لون دفتر المعاملات'),owner);
 assert.equal(bad.status,'clarification');
 assert.equal(calls,1);
 const normal=await executor.turn(body('نعم موافق'),owner);
 assert.equal(normal.data.kind,'voice_approval_rejected');
 assert.equal(calls,1);
 const over=await executor.turn(body('شنو لون قلم المدير'),owner);
 assert.equal(over.status,'clarification');
 assert.equal(calls,1);
 assert.equal((await store.monthTotal('2026-10')).providerErrors,1);
});
test('provider cannot issue sensitive actions and no malformed content reaches execution',async()=>{
 const store=new MemoryStore();
 await store.provisionBudget('2026-10',25000);
 const classify=createOptInOpenAIClassifier({env,store,now:()=>CLOCK,fetchImpl:async()=>reply('request_print')});
 await assert.rejects(()=>classify({text:'غريب',requestId:uuid(),userId:'harith'}),{code:'AI_PROVIDER_RESPONSE_INVALID'});
 for(const unsafe of ['request_print','prepare_tender_package','create_authorization_letter_draft','enter_tender']){
  assert.equal(safeAiIntent({intent:unsafe,args:{}}).intent,'clarification',unsafe);
 }
});
test('owner usage report requires actual server-verified owner identity, validates month and exposes totals only',async()=>{
 const store=new MemoryStore();
 await store.provisionBudget('2026-10',20000000);
 const engine=createExecutor({store});
 let identity=owner;
 const routes=createRoutes({executor:engine,store,now:()=>CLOCK,verifyHumanRequest:async()=>identity});
 const url='https://example.invalid/api/aqsa/v1/owner/ai-usage';
 const get=async(extra='')=>routes.fetch(new Request(url+extra));
 identity=director;
 assert.equal((await get()).status,403);
 identity={role:'owner',userId:'visitor'};
 assert.equal((await get()).status,401);
 identity=owner;
 assert.equal((await get('?month=2026-13')).status,400);
 const success=await get('?month=2026-10');
 assert.equal(success.status,200);
 const data=await success.json();
 assert.equal(data.limitMicros,20000000);
 assert.equal(data.apiCalls,0);
 assert.equal('text' in data,false);
 assert.equal('apiKey' in data,false);
 assert.equal(success.headers.get('cache-control'),'no-store');
});

test('compiled Worker includes same-origin owner-only cost dashboard assets',async()=>{
 const {readFileSync}=await import('node:fs');
 const assets=JSON.parse(readFileSync(new URL('../../aqsa-integration/dev-assets.json',import.meta.url),'utf8'));
 assert.match(assets['/aqsa-live/ai-costs.html']?.body??'',/مصروف الذكاء الاصطناعي|استهلاك الذكاء الاصطناعي/);
 assert.match(assets['/aqsa-live/src/ai-costs.mjs']?.body??'',/owner\/ai-usage/);
 const built=readFileSync(new URL('../../../single/worker.js',import.meta.url),'utf8');
 assert.match(built,/OPENAI_API_KEY/);
 assert.match(built,/SuhailDecisionGate/);
});
