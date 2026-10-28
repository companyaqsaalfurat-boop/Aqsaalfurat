import test from 'node:test';
import assert from 'node:assert/strict';
import {createVendorClassifier,createVendorReasoner} from '../bot/cloudflare/suhail-brain/multi-provider.mjs';
import {createWordingAdapter} from '../bot/cloudflare/suhail-brain/wording.mjs';
const apiKey='synthetic-secret-for-test-only';
const capture=(answer,requests)=>async(_url,options)=>{requests.push(JSON.parse(options.body));return new Response(JSON.stringify({content:[{type:'thinking'},{type:'text',text:answer}],usage:{input_tokens:10,output_tokens:15},stop_reason:'end_turn'}),{status:200});};
test('Haiku 5.5 classifier omits unsupported sampling and reads text after thinking',async()=>{
 const requests=[];
 const client=createVendorClassifier({name:'claude',apiKey,model:'claude-haiku-5-5',fetchImpl:capture(JSON.stringify({intent:'clarification',args:{},confidence:1}),requests)});
 await client.invoke({text:'ساعدني',maxOutputTokens:220});
 assert.equal('temperature' in requests[0],false);
 assert.equal(requests[0].output_config.effort,'low');
});
test('Sonnet 5.5 reasoner and wording omit sampling and use between-tools thinking',async()=>{
 const requests=[];
 const reason=createVendorReasoner({name:'claude',apiKey,model:'claude-sonnet-5-5',fetchImpl:capture(JSON.stringify({findings:[],missing_information:[]}),requests)});
 await reason.invoke({text:JSON.stringify({sources:[]}),maxOutputTokens:500});
 const wording=createWordingAdapter({name:'claude',apiKey,model:'claude-sonnet-5-5',fetchImpl:capture('يرجى مراجعة المستند المرفق.',requests)});
 await wording.invoke({text:'يرجى مراجعة المستند المرفق.',maxOutputTokens:500});
 for(const body of requests){assert.equal('temperature' in body,false);assert.equal(body.thinking.type,'between_tools');}
});
test('Claude refusal and output limit never become accepted advice',async()=>{
 const make=reason=>async()=>new Response(JSON.stringify({stop_reason:reason,content:[{type:'text',text:JSON.stringify({intent:'clarification',args:{},confidence:1})}],usage:{input_tokens:10,output_tokens:15}}));
 for(const stop of ['refusal','max_tokens']){
  const adapter=createVendorClassifier({name:'claude',apiKey,model:'claude-haiku-5-5',fetchImpl:make(stop)});
  await assert.rejects(()=>adapter.invoke({text:'ساعدني',maxOutputTokens:220}),/CLAUDE_RESPONSE_INCOMPLETE/);
 }
});
test('approved model IDs and short-prompt prices agree with configured token limits',async()=>{
 const {readFileSync}=await import('node:fs');
 const cfg=JSON.parse(readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8').split(/\r?\n/).filter(x=>!/^\s*\/\//.test(x)).join('\n'));
 const routine=JSON.parse(cfg.vars.SUHAIL_CLAUDE_BUDGET_CONFIG),reason=JSON.parse(cfg.vars.SUHAIL_CLAUDE_REASONING_BUDGET_CONFIG);
 assert.equal(cfg.vars.SUHAIL_CLAUDE_MODEL,'claude-haiku-5-5');
 assert.equal(routine.model,cfg.vars.SUHAIL_CLAUDE_MODEL);
 assert.deepEqual(routine.prices,{inputMicrosPerMillionTokens:100000,outputMicrosPerMillionTokens:500000});
 assert.ok(routine.maxInputTokens<=100000);
 assert.equal(cfg.vars.SUHAIL_CLAUDE_REASONING_MODEL,'claude-sonnet-5-5');
 assert.equal(reason.model,cfg.vars.SUHAIL_CLAUDE_REASONING_MODEL);
 assert.deepEqual(reason.prices,{inputMicrosPerMillionTokens:2000000,outputMicrosPerMillionTokens:10000000});
});
