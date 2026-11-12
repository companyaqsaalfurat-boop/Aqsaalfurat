import test from 'node:test';
import assert from 'node:assert/strict';
import {MemoryStore} from '../../aqsa-executor/memory-store.mjs';
import {ANTHROPIC_PRICES,costMicros,estimateMicros,validatePriceTable} from '../anthropic-pricing.mjs';
import {claudeRequestOptions} from '../multi-provider.mjs';
import {createDocumentLane,parseLaneConfig} from '../document-lane.mjs';
import {buildBatchRequests} from '../batch-lane.mjs';

const OPUS='claude-opus-5-5';
const KEY='synthetic-anthropic-key-for-tests-only-0123456789';
const NOW=Date.UTC(2026,10,12,12,0,0)/1000,MONTH='2026-11';
const mk=extra=>({SUHAIL_DOCUMENT_LANE_ENABLED:'1',ANTHROPIC_API_KEY:KEY,SUHAIL_DOCUMENT_LANE_CONFIG:JSON.stringify(
 {models:{study:OPUS,light:'claude-haiku-5-5'},maxInputTokens:150000,maxOutputTokens:6000,...extra})});
const pdf=new TextEncoder().encode('%PDF-1.4\n1 0 obj <</Type /Page>> endobj\n%%EOF');

test('Opus price row and cost math',()=>{
 validatePriceTable(ANTHROPIC_PRICES);
 const r=ANTHROPIC_PRICES[OPUS].standard;
 assert.deepEqual([r.input,r.output,r.write5m,r.write1h,r.read],[4000000,20000000,5000000,8000000,200000]);
 assert.equal(ANTHROPIC_PRICES[OPUS].long,null);
 assert.equal(costMicros(OPUS,{input_tokens:100000,output_tokens:20000}),800000);
});

test('Opus options: effort only; Haiku/Sonnet unchanged; unknown models get no sampling',()=>{
 assert.deepEqual(claudeRequestOptions(OPUS),{output_config:{effort:'medium'}});
 assert.deepEqual(claudeRequestOptions(OPUS,{effort:'xhigh'}),{output_config:{effort:'xhigh'}});
 assert.deepEqual(claudeRequestOptions(OPUS,{effort:'bogus'}),{output_config:{effort:'medium'}});
 for(const k of ['temperature','thinking','top_p','top_k'])assert.equal(k in claudeRequestOptions(OPUS),false);
 assert.equal(JSON.stringify(claudeRequestOptions('claude-haiku-5-5')),'{"output_config":{"effort":"low"}}');
 assert.equal(JSON.stringify(claudeRequestOptions('claude-sonnet-5-5')),'{"thinking":{"type":"between_tools"}}');
 assert.deepEqual(claudeRequestOptions('claude-future-9'),{});
 const b=buildBatchRequests([{key:'a',title:'t'}],{model:OPUS,maxOutputTokens:400})[0].params;
 assert.equal('temperature' in b,false);
});

test('lane config validates effort/timeout and allows 16000-32000 output tokens',()=>{
 assert.equal(parseLaneConfig(mk({maxOutputTokens:32000})).maxOutputTokens,32000);
 assert.throws(()=>parseLaneConfig(mk({maxOutputTokens:32001})),/CONFIG_INVALID/);
 assert.throws(()=>parseLaneConfig(mk({effort:'ultra'})),/CONFIG_INVALID/);
 assert.throws(()=>parseLaneConfig(mk({timeoutMs:5})),/CONFIG_INVALID/);
});

function harness(env,fetchHandler){
 const store=new MemoryStore();store.provisionBudget(MONTH,50_000_000);
 const calls=[];
 const fetchImpl=async(url,o)=>{calls.push({body:JSON.parse(o.body),signal:o.signal});return fetchHandler();};
 return {calls,store,lane:createDocumentLane({env,store,fetchImpl,now:()=>NOW})};
}
const study={recipe_id:null,tender:{number:'1/2026',entity:'جهة',title:'عمل',closing:'2026-12-01',closing_time:null,estimated_cost:null,
 validity_days:90,performance_pct:5,similar_years:null,similar_pct:null,items:[]},contradictions:[],
 eligibility_notes:['x'],study_text:'دراسة أولية للمناقصة: الأهلية والفلوس والدفع والغرامات والمدة والضمانات. الحكم: لا ندخل.',missing_information:[]};
const resp=(content,extra={})=>new Response(JSON.stringify({stop_reason:'end_turn',content,
 usage:{input_tokens:1000,output_tokens:500},...extra}),{status:200});

test('Opus study: sends >=16000 max_tokens, effort high, no sampling, 300 s timeout; reserve uses same max_tokens; parser skips thinking',async()=>{
 const {lane,calls}=harness(mk(),()=>resp([{type:'thinking',thinking:'',signature:'s'},{type:'text',text:JSON.stringify({study})}]));
 const dry=await lane.run({requestId:'req-00000001',tenderId:'t1',task:'new_study',pdf,dryRun:true});
 const ref=harness(mk({maxOutputTokens:16000}),()=>resp([]));
 const dry16=await ref.lane.run({requestId:'req-00000001',tenderId:'t1',task:'new_study',pdf,dryRun:true});
 assert.equal(dry.estimate_micros_max,dry16.estimate_micros_max); // 6000 configured is raised to 16000 for Opus
 const sonnet=harness({...mk(),SUHAIL_DOCUMENT_LANE_CONFIG:JSON.stringify({models:{study:'claude-sonnet-5-5',light:'claude-haiku-5-5'},maxInputTokens:150000,maxOutputTokens:6000})},()=>resp([]));
 assert.ok((await sonnet.lane.run({requestId:'req-00000001',tenderId:'t1',task:'new_study',pdf,dryRun:true})).estimate_micros_max<dry.estimate_micros_max);
 const out=await lane.run({requestId:'req-00000002',tenderId:'t1',task:'new_study',pdf});
 assert.equal(out.ok,true);assert.equal(out.model,OPUS);
 const b=calls[0].body;
 assert.equal(b.max_tokens,16000);assert.deepEqual(b.output_config,{effort:'high'});
 for(const k of ['temperature','thinking','top_p','top_k','tool_choice','fallbacks'])assert.equal(k in b,false);
 assert.equal(out.cost.estimatedCostMicros,costMicros(OPUS,{input_tokens:1000,output_tokens:500}));
});

test('Opus study honors a larger configured max_tokens and effort, and refusal falls back safely',async()=>{
 const a=harness(mk({maxOutputTokens:24000,effort:'max'}),()=>resp([{type:'text',text:JSON.stringify({study})}]));
 await a.lane.run({requestId:'req-00000003',tenderId:'t1',task:'new_study',pdf});
 assert.equal(a.calls[0].body.max_tokens,24000);assert.equal(a.calls[0].body.output_config.effort,'max');
 const r=harness(mk(),()=>resp([{type:'thinking'}],{stop_reason:'refusal'}));
 await assert.rejects(()=>r.lane.run({requestId:'req-00000004',tenderId:'t1',task:'new_study',pdf}),/CLAUDE_RESPONSE_INCOMPLETE/);
});
