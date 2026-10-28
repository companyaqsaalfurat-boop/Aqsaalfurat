import test from 'node:test';
import assert from 'node:assert/strict';
import {MemoryStore} from '../../aqsa-executor/memory-store.mjs';
import {createBatchLane,parseBatchConfig,buildBatchRequests,customId,BATCH_LIMITS} from '../batch-lane.mjs';

const KEY='synthetic-anthropic-key-for-tests-only-0123456789';
const NOW=Date.UTC(2026,9,28,22,0,0)/1000,MONTH='2026-10';
const env={SUHAIL_BATCH_ENABLED:'1',ANTHROPIC_API_KEY:KEY,
 SUHAIL_BATCH_CONFIG:JSON.stringify({model:'claude-haiku-5-5',maxRequests:50,maxOutputTokens:200})};
const tenders=[{key:'itp-1',title:'صيانة شبكة 11 كف',entity:'كهرباء كركوك',gov:'كركوك',category:'كهرباء',cost:'600000000',closing:'2026-11-10'},
 {key:'itp-2',title:'تجهيز مواد',entity:'نفط الشمال',gov:'كركوك',category:'تجهيز',cost:'',closing:'2026-11-12'}];
const verdict=v=>JSON.stringify({fit:'medium',needs_study:true,reason:'الكلفة غير واضحة',...v});
const line=(key,text,usage)=>JSON.stringify({custom_id:customId(key),result:{type:'succeeded',message:{stop_reason:'end_turn',
 content:[{type:'text',text}],usage}}});

function harness(handler){
 const store=new MemoryStore();store.provisionBudget(MONTH,5_000_000);
 const calls=[];
 const fetchImpl=async(url,options={})=>{calls.push({url,options});return handler(url,options,calls.length);};
 return {store,calls,lane:createBatchLane({env,store,fetchImpl,now:()=>NOW})};
}

test('batch lane is off by default and rejects bad configuration',()=>{
 assert.equal(parseBatchConfig({}),null);
 assert.equal(createBatchLane({env:{}}).enabled,false);
 assert.throws(()=>parseBatchConfig({SUHAIL_BATCH_ENABLED:'1',SUHAIL_BATCH_CONFIG:env.SUHAIL_BATCH_CONFIG}),/SERVER_SIDE_AI_KEY_REQUIRED/);
 assert.throws(()=>parseBatchConfig({...env,SUHAIL_BATCH_CONFIG:JSON.stringify({model:'nope',maxRequests:5,maxOutputTokens:200})}),/BATCH_CONFIG_INVALID/);
 assert.throws(()=>parseBatchConfig({...env,SUHAIL_BATCH_CONFIG:JSON.stringify({model:'claude-haiku-5-5',maxRequests:5000,maxOutputTokens:200})}),/BATCH_CONFIG_INVALID/);
 assert.equal(BATCH_LIMITS.maxRequests,200);
});

test('requests carry only public announcement fields, a cacheable static prefix and safe custom ids',()=>{
 const reqs=buildBatchRequests([{...tenders[0],key:'a b/../x',secret:'TOP-SECRET',pin:'1234'}],{model:'claude-haiku-5-5',maxOutputTokens:200});
 assert.match(reqs[0].custom_id,/^[A-Za-z0-9_-]{1,64}$/);
 assert.deepEqual(reqs[0].params.system[0].cache_control,{type:'ephemeral'});
 const sent=JSON.stringify(reqs);
 assert.equal(sent.includes('TOP-SECRET'),false);assert.equal(sent.includes('1234'),false);
 assert.equal(reqs[0].params.output_config.effort,'low');
});

test('submit reserves a batch-priced estimate once, then posts to the batch endpoint',async()=>{
 const {lane,calls,store}=harness(()=>new Response(JSON.stringify({id:'msgbatch_01ABC',processing_status:'in_progress'}),{status:200}));
 const out=await lane.submit({nightKey:'2026-10-28',tenders});
 assert.equal(out.ok,true);assert.equal(out.batchId,'msgbatch_01ABC');assert.equal(out.count,2);
 assert.equal(calls[0].url,'https://api.anthropic.com/v1/messages/batches');
 assert.equal(calls[0].options.headers['x-api-key'],KEY);
 assert.equal(JSON.parse(calls[0].options.body).requests.length,2);
 assert.equal(store.usage.get('batch-2026-10-28').chargedMicros,out.estimateMicros);
 assert.equal(JSON.stringify(out).includes(KEY),false);
 await assert.rejects(()=>lane.submit({nightKey:'2026-10-28',tenders}),/AI_REQUEST_REPLAY/);
});

test('submit refuses oversized, duplicate or malformed batches and respects the monthly cap',async()=>{
 const {lane,calls,store}=harness(()=>assert.fail('provider must not be called'));
 await assert.rejects(()=>lane.submit({nightKey:'x',tenders}),/INVALID_REQUEST_ID/);
 await assert.rejects(()=>lane.submit({nightKey:'night-0001',tenders:[]}),/INVALID_BATCH/);
 await assert.rejects(()=>lane.submit({nightKey:'night-0001',tenders:[tenders[0],tenders[0]]}),/INVALID_BATCH/);
 await assert.rejects(()=>lane.submit({nightKey:'night-0001',tenders:Array.from({length:51},(_,i)=>({...tenders[0],key:'k'+i}))}),/INVALID_BATCH/);
 store.provisionBudget(MONTH,10);
 const out=await lane.submit({nightKey:'night-0002',tenders});
 assert.deepEqual([out.ok,out.fallback,out.reason,out.notify],[false,'skip_tonight','BUDGET_EXCEEDED',true]);
 assert.equal(calls.length,0);
});

test('collect waits until the batch ended, then settles real batch-priced cost and validates every verdict',async()=>{
 let ended=false;
 const results=[line('itp-1',verdict(),{input_tokens:900,output_tokens:60,cache_read_input_tokens:0,cache_creation_input_tokens:0}),
  line('itp-2','not json',{input_tokens:900,output_tokens:60}),
  JSON.stringify({custom_id:customId('itp-3'),result:{type:'expired'}})].join('\n');
 const {lane,store}=harness(url=>{
  if(url.endsWith('/results'))return new Response(results,{status:200});
  return new Response(JSON.stringify({id:'msgbatch_01ABC',processing_status:ended?'ended':'in_progress',
   results_url:'https://api.anthropic.com/v1/messages/batches/msgbatch_01ABC/results',request_counts:{succeeded:2,expired:1}}),{status:200});
 });
 await lane.submit({nightKey:'night-0003',tenders});
 assert.deepEqual(await lane.collect({batchId:'msgbatch_01ABC',nightKey:'night-0003',keys:['itp-1','itp-2','itp-3']}),{ready:false,status:'in_progress'});
 ended=true;
 const done=await lane.collect({batchId:'msgbatch_01ABC',nightKey:'night-0003',keys:['itp-1','itp-2','itp-3'],tenderMeta:{'itp-1':{entity:'كهرباء كركوك'}}});
 assert.equal(done.ready,true);
 assert.deepEqual(done.verdicts['itp-1'],{fit:'medium',needs_study:true,reason:'الكلفة غير واضحة'});
 assert.deepEqual(done.failed.map(f=>[f.key,f.type]).sort(),[['itp-2','invalid_output'],['itp-3','expired']]);
 // 900 in + 60 out on Haiku 5.5, 50% batch discount: ceil((900*100000+60*500000)/1e6/2)=ceil(60)=60 each
 assert.equal(done.costMicros,120);
 assert.equal(store.usage.get('batch-night-0003').chargedMicros,120);
 const report=await store.tenderCostReport(MONTH);
 assert.equal(report.total_micros,120);
 assert.equal(report.tenders.length,2);
});

test('collect never follows a results URL that is not the provider host',async()=>{
 const {lane}=harness(()=>new Response(JSON.stringify({processing_status:'ended',results_url:'https://evil.example/results'}),{status:200}));
 await assert.rejects(()=>lane.collect({batchId:'msgbatch_01ABC',keys:[]}),/AI_PROVIDER_UNAVAILABLE/);
 await assert.rejects(()=>lane.collect({batchId:'../x',keys:[]}),/INVALID_BATCH/);
});
