import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {D1Store} from '../bot/cloudflare/aqsa-executor/d1-store.mjs';
import {MemoryStore} from '../bot/cloudflare/aqsa-executor/memory-store.mjs';
import {sqliteD1} from './helpers/d1.mjs';

const MONTH='2026-11',NOW=1_800_000_000;
const sql=n=>readFileSync(new URL('../bot/cloudflare/aqsa-executor/'+n,import.meta.url),'utf8');
async function paidCall(store,id,{estimate,charged,error=null}){
 const r=await store.reserveAI({month:MONTH,requestId:id,estimateMicros:estimate,provider:'claude-document',model:'claude-sonnet-5-5',now:NOW});
 assert.equal(r.invoke,true);
 await store.startAI(id);
 return store.reportAI(id,error?{providerError:error}:{inputTokens:1000,outputTokens:100,chargedMicros:charged});
}

for(const [name,make] of [
 ['D1',()=>{const {db,adapter}=sqliteD1();db.exec(sql('aqsa_executor_009_budget_reconcile_REVIEW_ONLY.sql'));return {db,store:o=>new D1Store(adapter,o)};}],
 ['memory',()=>({db:null,store:o=>new MemoryStore(o)})]]){
 test(`${name}: the monthly cap counts real cost once a call reports it, so it no longer blocks early`,async()=>{
  const {db,store:mk}=make();
  const store=mk({reconcileBudget:true});
  await store.provisionBudget(MONTH,1_000_000);                 // $1 cap
  await paidCall(store,'a1',{estimate:400_000,charged:120_000});
  await paidCall(store,'a2',{estimate:400_000,charged:130_000});
  // Old behaviour: 800k reserved, a third 400k call would be refused although only $0.25 was spent.
  assert.equal((await store.monthTotal(MONTH)).reservedMicros,250_000);
  await paidCall(store,'a3',{estimate:400_000,charged:100_000});
  // A failed call keeps its worst-case reservation (the provider may still bill it).
  await paidCall(store,'a4',{estimate:300_000,error:'PROVIDER_ERROR'});
  assert.equal((await store.monthTotal(MONTH)).reservedMicros,650_000);
  // Reporting twice never reconciles twice.
  await store.reportAI('a1',{inputTokens:1000,outputTokens:100,chargedMicros:120_000});
  assert.equal((await store.monthTotal(MONTH)).reservedMicros,650_000);
  await assert.rejects(()=>store.reserveAI({month:MONTH,requestId:'a5',estimateMicros:400_000,provider:'x',model:'y',now:NOW}),{code:'BUDGET_EXCEEDED'});
  db?.close();
 });
}

test('without the flag nothing changes (existing deployments keep the old accounting)',async()=>{
 const {db,adapter}=sqliteD1();                                   // migration 009 NOT applied
 const store=new D1Store(adapter);
 await store.provisionBudget(MONTH,1_000_000);
 await paidCall(store,'b1',{estimate:400_000,charged:120_000});
 assert.equal((await store.monthTotal(MONTH)).reservedMicros,400_000);
 db.close();
});

test('flag on before migration 009: the paid answer is kept and the old reservation simply stays',async()=>{
 const {db,adapter}=sqliteD1();                                   // reconciled_at column missing on purpose
 const store=new D1Store(adapter,{reconcileBudget:true});
 await store.provisionBudget(MONTH,1_000_000);
 const row=await paidCall(store,'c1',{estimate:400_000,charged:120_000});
 assert.equal(row.charged_micros,120_000);
 assert.equal((await store.monthTotal(MONTH)).reservedMicros,400_000);
 db.close();
});
