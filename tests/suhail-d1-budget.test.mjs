import test from 'node:test';
import assert from 'node:assert/strict';
import {sqliteD1} from './helpers/d1.mjs';
import {D1Store} from '../bot/cloudflare/aqsa-executor/d1-store.mjs';
import {createBudgetedClassifier} from '../bot/cloudflare/aqsa-executor/budgeted-ai.mjs';

const reservation={month:'2026-10',requestId:'text-request',estimateMicros:100,provider:'openai',model:'test-model',now:1793000000};

test('a trigger-backed D1 reservation permits one paid call and records its usage',async()=>{
 const {db,adapter}=sqliteD1();
 try{
  const store=new D1Store(adapter);
  await store.provisionBudget('2026-10',1000);
  let providerCalls=0;
  const classify=createBudgetedClassifier({store,now:()=>1793000000,
   config:{provider:'openai',model:'test-model',prices:{inputMicrosPerMillionTokens:1000000,outputMicrosPerMillionTokens:1000000},maxInputTokens:32,maxOutputTokens:20},
   invoke:async()=>{providerCalls++;return {result:{intent:'clarification'},usage:{inputTokens:12,outputTokens:8}};}});
  assert.deepEqual(await classify({text:'a short test',requestId:'text-request',userId:'harith'}),{intent:'clarification'});
  assert.equal(providerCalls,1);
  const usage=await store.monthTotal('2026-10');
  assert.equal(usage.apiCalls,1);
  assert.equal(usage.estimatedActualMicros,20);
  assert.equal(usage.reservedMicros,65);
  await assert.rejects(classify({text:'a short test',requestId:'text-request',userId:'harith'}),{code:'AI_REQUEST_REPLAY'});
  assert.equal(providerCalls,1);
 }finally{db.close();}
});

test('concurrent reservations of one request have exactly one winner',async()=>{
 const {db,adapter}=sqliteD1();
 try{
  const store=new D1Store(adapter);
  await store.provisionBudget('2026-10',1000);
  const attempts=await Promise.all([store.reserveAI(reservation),store.reserveAI(reservation)]);
  assert.equal(attempts.filter(x=>x.invoke).length,1);
  assert.equal((await store.monthTotal('2026-10')).reservedMicros,100);
 }finally{db.close();}
});

test('an exhausted monthly budget cannot reserve or start another paid call',async()=>{
 const {db,adapter}=sqliteD1();
 try{
  const store=new D1Store(adapter);
  await store.provisionBudget('2026-10',100);
  assert.equal((await store.reserveAI(reservation)).invoke,true);
  await assert.rejects(store.reserveAI({...reservation,requestId:'over-limit'}),{code:'BUDGET_EXCEEDED'});
  assert.equal((await store.monthTotal('2026-10')).reservedMicros,100);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM aqex_usage').get().n,1);
 }finally{db.close();}
});
