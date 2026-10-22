import test from 'node:test';
import assert from 'node:assert/strict';
import {createApprovedSuhailAI,safeToClassifyRemotely} from '../bot/cloudflare/suhail-brain/approved-ai.mjs';

const config=(model,maxInputTokens=512,maxOutputTokens=160)=>JSON.stringify({
 provider:'openai',model,prices:{
  inputMicrosPerMillionTokens:500000,outputMicrosPerMillionTokens:1500000
 },maxInputTokens,maxOutputTokens
});
const model='operator-approved-model';
const goodEnv={
 SUHAIL_PAID_ROUTINE_ENABLED:'1', OPENAI_API_KEY:'TEST_ONLY_NOT_A_REAL_SECRET_1234',
 SUHAIL_ROUTINE_MODEL:model,SUHAIL_AI_BUDGET_CONFIG:config(model)
};
const store=()=>({
 reserveAI:async()=>({invoke:true}),startAI:async()=>({}),
 reportAI:async()=>({}),events:[]
});

test('default paid lanes remain OFF even if keys or model fields exist',()=>{
 const r=createApprovedSuhailAI({env:{OPENAI_API_KEY:goodEnv.OPENAI_API_KEY,SUHAIL_ROUTINE_MODEL:model}});
 assert.equal(r.routineEnabled,false);assert.equal(r.expertEnabled,false);
 assert.equal(r.provider,null);assert.equal(r.reasoner,null);
});

test('missing budget store, secret, approval or mismatched model fail closed',()=>{
 assert.throws(()=>createApprovedSuhailAI({env:goodEnv}),/DURABLE_AI_BUDGET_STORE_REQUIRED/);
 assert.throws(()=>createApprovedSuhailAI({env:{...goodEnv,OPENAI_API_KEY:''},store:store()}),/SERVER_SIDE_AI_KEY_REQUIRED/);
 assert.throws(()=>createApprovedSuhailAI({env:{...goodEnv,SUHAIL_ROUTINE_MODEL:'different'},store:store()}),/AI_APPROVED_PRICES_AND_MODEL_REQUIRED/);
 assert.throws(()=>createApprovedSuhailAI({env:{...goodEnv,SUHAIL_AI_BUDGET_CONFIG:'not-json'},store:store()}),/AI_BUDGET_CONFIGURATION_INVALID/);
 assert.throws(()=>createApprovedSuhailAI({env:{...goodEnv,SUHAIL_AI_BUDGET_CONFIG:config(model,5000)},store:store()}),/AI_APPROVED_PRICES_AND_MODEL_REQUIRED/);
});

test('routine classifier is budgeted, does not call provider until explicitly invoked',async()=>{
 const events=[];
 const s={
  reserveAI:async data=>{events.push(['reserve',data]);return {invoke:true};},
  startAI:async id=>{events.push(['start',id]);},
  reportAI:async(id,usage)=>{events.push(['report',usage]);}
 };
 const fetchImpl=async(url,options)=>{
  events.push(['external',url]);
  assert.equal(new URL(url).hostname,'api.openai.com');
  const data=JSON.parse(options.body);
  assert.equal(data.model,model);
  const input=JSON.parse(data.input[0].content);
  assert.deepEqual(input,{utterance:'اريد مناقصات كركوك',hasSelectedTender:true,hasTenderResults:false});
  return {ok:true,json:async()=>({output:[{content:[{type:'output_text',text:JSON.stringify({
   intent:'search_tenders',args:{governorate:'Kirkuk',sector:null,query:null},confidence:0.97
  })}]}],usage:{input_tokens:25,output_tokens:15}})};
 };
 const r=createApprovedSuhailAI({env:goodEnv,store:s,fetchImpl});
 assert.equal(r.provider.enabled,true);assert.equal(r.provider.classify.aqsaBudgeted,true);
 assert.equal(events.length,0);
 const result=await r.provider.classify({text:'اريد مناقصات كركوك',requestId:'request_1',userId:'user_1',
  context:{hasSelectedTender:true,hasTenderResults:false}});
 assert.equal(result.intent,'search_tenders');
 assert.equal(result.args.governorate,'Kirkuk');
 assert.deepEqual(events.map(x=>x[0]),['reserve','start','external','report']);
 assert.ok(events[3][1].chargedMicros>=0);
});

test('expert lane requires separately approved model/price and remains advisory only',()=>{
 const r=createApprovedSuhailAI({env:{...goodEnv,SUHAIL_PAID_ROUTINE_ENABLED:'0',
  SUHAIL_PAID_EXPERT_ENABLED:'1',SUHAIL_REASONING_MODEL:'operator-expert',
  SUHAIL_REASONING_BUDGET_CONFIG:config('operator-expert',2048,500)},store:store()});
 assert.equal(r.provider,null);assert.equal(r.reasoner.enabled,true);
 assert.equal(r.reasoner.reason.aqsaBudgeted,true);
});

test('private strings and sensitive actions are never exported to unknown-intent paid classifier',()=>{
 for(const text of ['اطبع الملف الرسمي','وافق على المناقصة','لا ندخل',
    'api_key abc123','كلمة مرور جديدة','المناقصة رقم 2 مع password']){
  assert.equal(safeToClassifyRemotely(text),false,text);
 }
 assert.equal(safeToClassifyRemotely('شنو آخر أخبار المناقصات بكركوك؟'),true);
 assert.equal(safeToClassifyRemotely('x'.repeat(241)),false);
});
