import test from 'node:test';
import assert from 'node:assert/strict';
import {createApprovedSuhailAI} from '../bot/cloudflare/suhail-brain/approved-ai.mjs';
import {createSuhailBrain} from '../bot/cloudflare/suhail-brain/controller.mjs';
import {MemoryStore} from '../bot/cloudflare/aqsa-executor/memory-store.mjs';
import {createToolRegistry} from '../bot/cloudflare/suhail-brain/registry.mjs';
import {consensus} from '../bot/cloudflare/suhail-brain/multi-provider.mjs';
const profile=(provider,model)=>JSON.stringify({provider,model,prices:{
 inputMicrosPerMillionTokens:1000000,outputMicrosPerMillionTokens:1000000},maxInputTokens:256,maxOutputTokens:100});
const good={
 SUHAIL_PAID_ROUTINE_ENABLED:'1', SUHAIL_AI_COMPARE_ENABLED:'1',
 ANTHROPIC_API_KEY:'SYNTHETIC_ANTHROPIC_SECRET_NOT_REAL',
 OPENAI_API_KEY:'SYNTHETIC_OPENAI_SECRET_NOT_REAL',
 GEMINI_API_KEY:'SYNTHETIC_GEMINI_SECRET_NOT_REAL',
 SUHAIL_CLAUDE_MODEL:'claude-review-test',SUHAIL_ROUTINE_MODEL:'openai-review-test',
 SUHAIL_GEMINI_MODEL:'gemini-review-test',
 SUHAIL_CLAUDE_BUDGET_CONFIG:profile('claude','claude-review-test'),
 SUHAIL_AI_BUDGET_CONFIG:profile('openai','openai-review-test'),
 SUHAIL_GEMINI_BUDGET_CONFIG:profile('gemini','gemini-review-test'),
 SUHAIL_AI_PROVIDER_DEFAULT:'claude'
};
const interpreted={intent:'search_tenders',args:{governorate:'Kirkuk',sector:null,query:null},confidence:.97};
const loggingStore=()=>{
 const calls=[];
 return {calls,
  reserveAI:async opts=>{calls.push(['reserve',opts]);return {invoke:true};},
  startAI:async id=>{calls.push(['start',id]);},
  reportAI:async(id,u)=>{calls.push(['report',id,u]);}};
};
function simulated(outputOverrides={}){
 const calls=[];
 const fetchImpl=async(url,opts)=>{
  const v=new URL(url).hostname.includes('anthropic')?'claude':new URL(url).hostname.includes('googleapis')?'gemini':'openai';
  calls.push([v,JSON.parse(opts.body),opts.headers]);
  const value=outputOverrides[v]??interpreted;
  if(value==='fail')return {ok:false,status:429};
  return {ok:true,json:async()=>v==='claude'
   ?{content:[{type:'text',text:JSON.stringify(value)}],usage:{input_tokens:40,output_tokens:20}}
   :v==='gemini'
    ?{candidates:[{content:{parts:[{text:JSON.stringify(value)}]}}],usageMetadata:{promptTokenCount:41,candidatesTokenCount:21}}
    :{output:[{content:[{type:'output_text',text:JSON.stringify(value)}]}],usage:{input_tokens:42,output_tokens:22}}};
 };
 return {calls,fetchImpl};
}
const opts={text:'شنو مناقصات كركوك الجديدة',requestId:'req-001',userId:'owner-001',context:{}};
test('Claude primary, user switches Gemini / OpenAI: all billed on same durable store',async()=>{
 const s=loggingStore(),net=simulated();
 const ai=createApprovedSuhailAI({env:good,store:s,fetchImpl:net.fetchImpl});
 assert.equal(ai.provider.name,'claude');
 assert.deepEqual(ai.provider.available,['claude','openai','gemini']);
 for(const name of ['claude','gemini','openai']){
  const provider=ai.provider.select(name,'single','owner');
  const answer=await provider.classify({...opts,requestId:'req-'+name});
  assert.equal(answer.intent,'search_tenders');
 }
 assert.deepEqual(net.calls.map(x=>x[0]),['claude','gemini','openai']);
 assert.equal(s.calls.filter(x=>x[0]==='reserve').length,3);
 assert.equal(s.calls.filter(x=>x[0]==='report').length,3);
 for(const [,body,headers] of net.calls){
  assert.ok(!JSON.stringify(body).includes('SYNTHETIC_ANTHROPIC_SECRET'));
  assert.ok(headers['x-api-key']||headers.Authorization||headers['x-goog-api-key']);
 }
});
test('three-provider compare only owner and enabled, never silently substituted',async()=>{
 const s=loggingStore(),net=simulated(),ai=createApprovedSuhailAI({env:good,store:s,fetchImpl:net.fetchImpl});
 assert.throws(()=>ai.provider.select('all','compare','staff'),/COMPARE_NOT_ALLOWED/);
 assert.throws(()=>ai.provider.select('unknown','single','owner'),/NOT_APPROVED/);
 const answer=await ai.provider.select('all','compare','owner').classify(opts);
 assert.equal(answer.intent,'search_tenders');
 assert.deepEqual(net.calls.map(x=>x[0]),['claude','openai','gemini']);
 const ids=s.calls.filter(x=>x[0]==='reserve').map(x=>x[1].requestId);
 assert.equal(new Set(ids).size,3);
 const disabled=createApprovedSuhailAI({env:{...good,SUHAIL_AI_COMPARE_ENABLED:'0'},store:loggingStore(),fetchImpl:simulated().fetchImpl});
 assert.throws(()=>disabled.provider.select('all','compare','owner'),/COMPARE_NOT_ALLOWED/);
});
test('disagreeing or malformed model output cannot become tool action',async()=>{
 const net=simulated({gemini:{intent:'estimate_cost',args:{},confidence:1}});
 const ai=createApprovedSuhailAI({env:good,store:loggingStore(),fetchImpl:net.fetchImpl});
 const r=await ai.provider.select('all','compare','owner').classify(opts);
 assert.deepEqual(r,{intent:'clarification',args:{},confidence:1});
 assert.throws(()=>consensus([interpreted,{intent:'prepare_tender_package',args:{},confidence:1},interpreted]),/INVALID_AI_OUTPUT/);
});
test('no automatic fallback or use of unapproved providers when Claude fails',async()=>{
 const net=simulated({claude:'fail'}),s=loggingStore();
 const ai=createApprovedSuhailAI({env:good,store:s,fetchImpl:net.fetchImpl});
 await assert.rejects(()=>ai.provider.classify(opts),/AI_PROVIDER_UNAVAILABLE/);
 assert.deepEqual(net.calls.map(x=>x[0]),['claude']);
 assert.equal(s.calls.filter(x=>x[0]==='report').length,1);
});
test('missing secrets, pricing, model approval or durable budget => refused',()=>{
 for(const patch of [{ANTHROPIC_API_KEY:''},{SUHAIL_GEMINI_BUDGET_CONFIG:'{"provider":"gemini"}'},
 {SUHAIL_AI_PROVIDER_DEFAULT:'unapproved'}]){
  assert.throws(()=>createApprovedSuhailAI({env:{...good,...patch},store:loggingStore()}));
 }
 assert.throws(()=>createApprovedSuhailAI({env:good}),/DURABLE_AI_BUDGET_STORE_REQUIRED/);
});
test('Brain rejects illegal selection and owner-only compare before any charge',async()=>{
 const s=new MemoryStore();
 const reg={execute:async()=>{throw Error('NO_TOOLS_EXPECTED');}};
 const ai=createApprovedSuhailAI({env:good,store:{
  ...loggingStore(),loadSession:s.loadSession.bind(s),saveSession:s.saveSession.bind(s),
  beginRequest:s.beginRequest.bind(s),finishRequest:s.finishRequest.bind(s),
  lockConversation:s.lockConversation.bind(s),unlockConversation:s.unlockConversation.bind(s)
 },fetchImpl:simulated().fetchImpl});
 const brain=createSuhailBrain({store:s,registry:reg,provider:ai.provider,now:()=>1793010000});
 const req=(extras={})=>({request_id:crypto.randomUUID(),conversation_id:'chat_1',client:'aqsa-live',
  text:'شنو يعني استعمال المكتبة',...extras});
 const who={userId:'staff01',companyId:'COMPANY01',role:'staff',verified:true};
 await assert.rejects(()=>brain.turn(req({ai_provider:'all',ai_mode:'compare'}),who),/AI_PROVIDER_NOT_APPROVED/);
 await assert.rejects(()=>brain.turn(req({ai_provider:'all'}),who),/INVALID_BRAIN_INPUT/);
});

test('Claude advisory is default, Gemini optional, citations remain server-validated',async()=>{
 const src=['SOURCE_1'],s=loggingStore();
 const facts=JSON.stringify({sources:src,flags:[],missing:[],assessment:'preliminary'});
 const net=async(url,opts)=>{
  const vendor=new URL(url).hostname.includes('anthropic')?'claude':'gemini';
  const body={findings:[{claim:'تحقق من أصل الملف',source_id:'SOURCE_1'}],missing_information:[]};
  return {ok:true,json:async()=>vendor==='claude'
   ?{content:[{type:'text',text:JSON.stringify(body)}],usage:{input_tokens:12,output_tokens:9}}
   :{candidates:[{content:{parts:[{text:JSON.stringify(body)}]}}],usageMetadata:{promptTokenCount:12,candidatesTokenCount:9}}};
 };
 const env={SUHAIL_PAID_EXPERT_ENABLED:'1',
  ANTHROPIC_API_KEY:good.ANTHROPIC_API_KEY,GEMINI_API_KEY:good.GEMINI_API_KEY,
  SUHAIL_CLAUDE_REASONING_MODEL:'claude-advisory-test',
  SUHAIL_GEMINI_REASONING_MODEL:'gemini-advisory-test',
  SUHAIL_CLAUDE_REASONING_BUDGET_CONFIG:profile('claude','claude-advisory-test').replace('"maxOutputTokens":100','"maxOutputTokens":100'),
  SUHAIL_GEMINI_REASONING_BUDGET_CONFIG:profile('gemini','gemini-advisory-test')};
 const ai=createApprovedSuhailAI({env,store:s,fetchImpl:net});
 assert.equal(ai.reasoner.name,'claude');
 assert.equal((await ai.reasoner.reason({text:facts,requestId:'exp1',userId:'o'})).findings[0].source_id,'SOURCE_1');
 assert.equal((await ai.reasoner.select('gemini').reason({text:facts,requestId:'exp2',userId:'o'})).findings[0].source_id,'SOURCE_1');
 assert.equal(s.calls.filter(x=>x[0]==='reserve').length,2);
});
test('approved deterministic formatting recipes do not need AI or arbitrary source',async()=>{
 const {getApprovedFormattingRecipe}=await import('../bot/local-studio/format-recipes.mjs');
 assert.deepEqual(getApprovedFormattingRecipe('aqsa-letter-large-v1'),
   {font:'Tahoma',size:22,spacing:1.6,break_colon:true,headings:'structured'});
 assert.throws(()=>getApprovedFormattingRecipe('../powershell'),/UNAPPROVED_RECIPE/);
 assert.throws(()=>getApprovedFormattingRecipe('__proto__'),/UNAPPROVED_RECIPE/);
});

test('provider capabilities endpoint is authenticated and never leaks secrets',async()=>{
 const {createSuhailV2Routes}=await import('../bot/cloudflare/aqsa-integration/suhail-v2.mjs');
 let role='staff';
 const api=createSuhailV2Routes({verifySession:async()=>({role}),store:{},
  aiCapabilities:{available:['claude','openai','gemini'],default:'claude',compareEnabled:true}});
 const url='https://staging.example/api/aqsa/v1/suhail/ai/providers';
 assert.equal((await api.fetch(new Request(url))).status,403);
 role='owner';
 const res=await api.fetch(new Request(url)),data=await res.json();
 assert.equal(res.status,200);
 assert.deepEqual(data.available,['claude','openai','gemini']);
 assert.equal(data.compare_enabled,true);
 assert.ok(!JSON.stringify(data).includes('API_KEY'));
 assert.ok(!JSON.stringify(data).includes('SYNTHETIC_'));
});
