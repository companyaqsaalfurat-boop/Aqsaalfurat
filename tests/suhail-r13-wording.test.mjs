import test from 'node:test';
import assert from 'node:assert/strict';
import {createApprovedSuhailAI} from '../bot/cloudflare/suhail-brain/approved-ai.mjs';
import {createSuhailV2Routes} from '../bot/cloudflare/aqsa-integration/suhail-v2.mjs';
import {D1Store} from '../bot/cloudflare/aqsa-executor/d1-store.mjs';
import {sqliteD1} from './helpers/d1.mjs';
import {ApiError} from '../bot/cloudflare/aqsa-executor/validation.mjs';
const cfg=provider=>JSON.stringify({provider,model:'synthetic-review-model',prices:{inputMicrosPerMillionTokens:1000000,outputMicrosPerMillionTokens:1000000},maxInputTokens:4096,maxOutputTokens:750});
const env={SUHAIL_PAID_EXPERT_ENABLED:'1',ANTHROPIC_API_KEY:'SYNTHETIC_CLAUDE_KEY_NOT_REAL',SUHAIL_CLAUDE_REASONING_MODEL:'synthetic-review-model',SUHAIL_CLAUDE_REASONING_BUDGET_CONFIG:cfg('claude')};
const body=()=>({request_id:crypto.randomUUID(),text:'Please preserve reference number 42 in the revised letter.',purpose:'wording_only',consent:'I_APPROVE_PAID_AI_REQUEST',provider:'claude'});
const request=data=>new Request('https://office.test/api/aqsa/v1/suhail/wording/suggest',{method:'POST',headers:{'content-type':'application/json','x-aqsa-csrf':'test-valid'},body:JSON.stringify(data)});

test('paragraph suggestions use the shared D1 budget and cannot replay a paid request',async()=>{
 const {db,adapter}=sqliteD1();
 try{
  const store=new D1Store(adapter);await store.provisionBudget(new Date().toISOString().slice(0,7),20000);
  let calls=0;
  const ai=createApprovedSuhailAI({env,store,fetchImpl:async()=>{calls++;return new Response(JSON.stringify({stop_reason:'end_turn',content:[{type:'text',text:'The revised letter retains reference number 42.'}],usage:{input_tokens:100,output_tokens:20}}));}});
  assert.ok(ai.wording?.select,'configured expert lane supplies a budgeted wording adapter');
  const routes=createSuhailV2Routes({store,enabledBrain:true,wording:ai.wording,verifySession:async()=>({userId:'harith',role:'owner',companyId:'aqsa-alfurat',verified:true})});
  const payload=body();const res=await routes.fetch(request(payload));assert.equal(res?.status,200);
  const result=await res.json();assert.match(result.suggestion,/42/);assert.equal(result.requires_human_approval,true);assert.equal(result.provider,'claude');
  assert.equal((await routes.fetch(request(payload))).status,409);assert.equal(calls,1);
  const usage=await store.monthTotal(new Date().toISOString().slice(0,7));assert.equal(usage.apiCalls,1);assert.equal(usage.estimatedActualMicros,120);
 }finally{db.close();}
});

test('consent, role, CSRF and monthly budget are checked before any paragraph leaves the server',async()=>{
 const {db,adapter}=sqliteD1();
 try{
  const store=new D1Store(adapter);let calls=0,role='owner';
  const ai=createApprovedSuhailAI({env,store,fetchImpl:async()=>{calls++;throw Error('NETWORK_MUST_NOT_RUN');}});
  const routes=createSuhailV2Routes({store,enabledBrain:true,wording:ai.wording,verifySession:async(req)=>{if(!req.headers.get('x-aqsa-csrf'))throw new ApiError('CSRF_VERIFICATION_REQUIRED',403);return {role,userId:'harith',verified:true};}});
  assert.equal((await routes.fetch(request({...body(),consent:false})))?.status,422);
  role='staff';assert.equal((await routes.fetch(request(body())))?.status,403);role='owner';
  const noCsrf=request(body());noCsrf.headers.delete('x-aqsa-csrf');assert.equal((await routes.fetch(noCsrf))?.status,403);
  assert.equal((await routes.fetch(request(body())))?.status,503);assert.equal(calls,0);
 }finally{db.close();}
});

test('truncated suggestions and changed numeric facts cannot be offered for document application',async()=>{
 for(const [stop,text,want] of [['max_tokens','Reference 42 remains','WORDING_OUTPUT_INCOMPLETE'],['end_turn','Reference 43 remains','WORDING_NUMERIC_FACTS_CHANGED']]){
  const {db,adapter}=sqliteD1();
  try{
   const store=new D1Store(adapter);await store.provisionBudget(new Date().toISOString().slice(0,7),20000);
   const ai=createApprovedSuhailAI({env,store,fetchImpl:async()=>new Response(JSON.stringify({stop_reason:stop,content:[{type:'text',text}],usage:{input_tokens:80,output_tokens:20}}))});
   assert.ok(ai.wording?.select);
   await assert.rejects(ai.wording.select('claude').suggest({text:body().text,requestId:crypto.randomUUID(),userId:'harith'}),{code:want});
  }finally{db.close();}
 }
});

test('Gemini billable output includes thought tokens',async()=>{
 let report;
 const store={reserveAI:async()=>({invoke:true}),startAI:async()=>{},reportAI:async(id,r)=>{report=r;}};
 const ai=createApprovedSuhailAI({env:{SUHAIL_PAID_ROUTINE_ENABLED:'1',GEMINI_API_KEY:'SYNTHETIC_GEMINI_KEY_NOT_REAL',SUHAIL_GEMINI_MODEL:'synthetic-review-model',SUHAIL_GEMINI_BUDGET_CONFIG:cfg('gemini').replace('4096','1024').replace('750','220')},store,
  fetchImpl:async()=>new Response(JSON.stringify({candidates:[{content:{parts:[{text:JSON.stringify({intent:'clarification',args:{},confidence:1})}]}}],usageMetadata:{promptTokenCount:41,candidatesTokenCount:21,thoughtsTokenCount:7}}))});
 await ai.provider.classify({text:'A short ambiguous office request',requestId:'test-gemini',context:{}});
 assert.equal(report.outputTokens,28);assert.equal(report.chargedMicros,69);
});
