import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {MemoryStore} from '../../aqsa-executor/memory-store.mjs';
import {summarizeCosts} from '../../aqsa-executor/tender-costs.mjs';
import {ANTHROPIC_PRICES,costMicros,estimateMicros,validatePriceTable} from '../anthropic-pricing.mjs';
import {validateRecipe} from '../recipe-schema.mjs';
import {buildStudyRequest,createDocumentLane,parseLaneConfig,routeTask,validateStudy,countPages,
 STUDY_RULES,recordRulesRun,validateCondensedInput} from '../document-lane.mjs';

const KEY='synthetic-anthropic-key-for-tests-only-0123456789';
const NOW=Date.UTC(2026,9,28,12,0,0)/1000,MONTH='2026-10';
const CONFIG=JSON.stringify({models:{study:'claude-sonnet-5-5',light:'claude-haiku-5-5'},maxInputTokens:150000,maxOutputTokens:6000});
const env={SUHAIL_DOCUMENT_LANE_ENABLED:'1',ANTHROPIC_API_KEY:KEY,SUHAIL_DOCUMENT_LANE_CONFIG:CONFIG};
const pdfBytes=(pages=3)=>new TextEncoder().encode('%PDF-1.4\n'+Array.from({length:pages},(_,i)=>`${i+1} 0 obj <</Type /Page>> endobj\n`).join('')+'%%EOF');
const cases=JSON.parse(readFileSync(new URL('../../../../tests/fixtures/recipe_cases.json',import.meta.url),'utf8'));
const recipe=cases.find(c=>c.name==='good').recipe;
const study={recipe_id:'gas-north-clean',tender:{number:'8/2026',entity:'شركة غاز الشمال',title:'كنس وتنظيف',closing:'2026-11-05',
 closing_time:null,estimated_cost:null,validity_days:120,performance_pct:5,similar_years:null,similar_pct:null,
 items:[{no:'1',name:'كنس',qty:1,unit:'خدمة'}]},contradictions:[],eligibility_notes:['العمل المماثل غير مثبت'],
 study_text:'دراسة أولية للمناقصة 8/2026: الأهلية، الفلوس، الدفع، الغرامات، المدة، الضمانات. الحكم: لا ندخل.',
 missing_information:['شروط الدفع غير واضحة']};
const reply=(content,usage,extra={})=>new Response(JSON.stringify({stop_reason:'end_turn',content:[{type:'thinking'},{type:'text',text:typeof content==='string'?content:JSON.stringify(content)}],usage,...extra}),{status:200});
function harness({fetchHandler}={}){
 const store=new MemoryStore();store.provisionBudget(MONTH,5_000_000);
 const calls=[];
 const fetchImpl=async(url,options)=>{calls.push({url,options,body:JSON.parse(options.body)});return fetchHandler(calls.length,calls.at(-1).body);};
 return {store,calls,lane:createDocumentLane({env,store,fetchImpl,now:()=>NOW,staticContext:'ثوابت الشركة التجريبية'})};
}

test('pricing matches the official table and the wrangler.jsonc Claude rows',()=>{
 const cfg=JSON.parse(readFileSync(new URL('../../../../wrangler.jsonc',import.meta.url),'utf8').split(/\r?\n/).filter(x=>!/^\s*\/\//.test(x)).join('\n'));
 const haiku=JSON.parse(cfg.vars.SUHAIL_CLAUDE_BUDGET_CONFIG).prices,sonnet=JSON.parse(cfg.vars.SUHAIL_CLAUDE_REASONING_BUDGET_CONFIG).prices;
 assert.equal(ANTHROPIC_PRICES['claude-haiku-5-5'].standard.input,haiku.inputMicrosPerMillionTokens);
 assert.equal(ANTHROPIC_PRICES['claude-haiku-5-5'].standard.output,haiku.outputMicrosPerMillionTokens);
 assert.equal(ANTHROPIC_PRICES['claude-sonnet-5-5'].standard.input,sonnet.inputMicrosPerMillionTokens);
 assert.equal(ANTHROPIC_PRICES['claude-sonnet-5-5'].standard.output,sonnet.outputMicrosPerMillionTokens);
 validatePriceTable(ANTHROPIC_PRICES);
});

test('cost counts cache writes and reads separately, the long-prompt tier, and the batch discount',()=>{
 const usage={input_tokens:30000,output_tokens:2500,cache_creation_input_tokens:3000,cache_read_input_tokens:0};
 assert.equal(costMicros('claude-sonnet-5-5',usage),60000+7500+25000);
 const read={input_tokens:30000,output_tokens:300,cache_creation_input_tokens:0,cache_read_input_tokens:3000};
 assert.equal(costMicros('claude-haiku-5-5',read),3000+30+150);
 assert.equal(costMicros('claude-sonnet-5-5',usage,{batch:true}),Math.ceil((60000+7500+25000)/2));
 // 100,001 prompt tokens: the whole request moves to the long-prompt row, cache reads included.
 const long={input_tokens:90000,output_tokens:1000,cache_read_input_tokens:10001};
 assert.equal(costMicros('claude-haiku-5-5',long),Math.ceil((90000*500000+1000*2500000+10001*50000)/1e6));
 assert.throws(()=>costMicros('claude-haiku-5-5',{input_tokens:1}),/AI_USAGE_UNAVAILABLE/);
 assert.throws(()=>costMicros('unknown-model',usage),/MODEL_PRICE_UNKNOWN/);
 assert.ok(estimateMicros('claude-sonnet-5-5',{promptTokens:100000,maxOutputTokens:6000})>costMicros('claude-sonnet-5-5',{input_tokens:100000,output_tokens:6000}));
});

test('recipe schema accepts and rejects exactly what the Python validator does (shared fixtures)',()=>{
 for(const c of cases){
  if(c.valid)assert.ok(validateRecipe(c.recipe),c.name);
  else assert.throws(()=>validateRecipe(c.recipe),/RECIPE_INVALID/,c.name);
 }
});

test('the lane is off by default and fails closed when half-configured',()=>{
 assert.equal(parseLaneConfig({}),null);
 assert.equal(createDocumentLane({env:{}}).enabled,false);
 assert.throws(()=>parseLaneConfig({SUHAIL_DOCUMENT_LANE_ENABLED:'1',SUHAIL_DOCUMENT_LANE_CONFIG:CONFIG}),/SERVER_SIDE_AI_KEY_REQUIRED/);
 assert.throws(()=>parseLaneConfig({SUHAIL_DOCUMENT_LANE_ENABLED:'1',ANTHROPIC_API_KEY:KEY}),/DOCUMENT_LANE_CONFIG_REQUIRED/);
 for(const bad of [{models:{study:'claude-sonnet-5-5',light:'not-priced'},maxInputTokens:150000,maxOutputTokens:6000},
  {models:{study:'claude-sonnet-5-5',light:'claude-haiku-5-5'},maxInputTokens:900000,maxOutputTokens:6000},
  {models:{study:'claude-sonnet-5-5',light:'claude-haiku-5-5'},maxInputTokens:150000,maxOutputTokens:99999}])
  assert.throws(()=>parseLaneConfig({...env,SUHAIL_DOCUMENT_LANE_CONFIG:JSON.stringify(bad)}),/DOCUMENT_LANE_CONFIG_INVALID/);
 assert.throws(()=>createDocumentLane({env,store:{}}),/DURABLE_AI_BUDGET_STORE_REQUIRED/);
});

test('request puts the static prefix first and marks it cacheable; the document stays uncached',()=>{
 const body=buildStudyRequest({model:'claude-sonnet-5-5',task:'new_study',pdfBase64:'JVBERg==',name:'t.pdf',
  staticContext:'facts',recipe:validateRecipe(recipe),maxOutputTokens:6000});
 assert.equal(body.system.length,2);
 assert.equal(body.system[0].text,STUDY_RULES);
 assert.equal(body.system[0].cache_control,undefined);
 assert.deepEqual(body.system[1].cache_control,{type:'ephemeral'});
 assert.match(body.system[1].text,/facts/);assert.match(body.system[1].text,/gas-north-clean/);
 assert.equal(body.messages[0].content[0].type,'document');
 assert.equal(body.messages[0].content[0].source.media_type,'application/pdf');
 assert.equal(JSON.stringify(body.messages).includes('cache_control'),false);
 assert.equal('temperature' in body,false);
 assert.equal(body.thinking.type,'between_tools');
 assert.equal(buildStudyRequest({model:'claude-haiku-5-5',task:'classify',pdfBase64:'x',name:'t',maxOutputTokens:300}).output_config.effort,'low');
});

test('router pays only when it has to: rules, then Haiku, then Sonnet',()=>{
 assert.deepEqual(routeTask({recipeKnown:true,missingFields:[]}),{tier:'rules',task:null});
 assert.deepEqual(routeTask({recipeKnown:true,missingFields:['number']}),{tier:'haiku',task:'fill_fields'});
 assert.deepEqual(routeTask({recipeKnown:false}),{tier:'sonnet',task:'new_study'});
 assert.deepEqual(routeTask({task:'classify',recipeKnown:false}),{tier:'haiku',task:'classify'});
});

test('countPages reads the page objects and returns null when it cannot',()=>{
 assert.equal(countPages(pdfBytes(7)),7);
 assert.equal(countPages(new TextEncoder().encode('%PDF-1.7 compressed')),null);
});

test('new-entity study: Sonnet, validated fixed shape, no authority, proposal kept, cost logged',async()=>{
 const {lane,calls,store}=harness({fetchHandler:()=>reply({study:{...study,authorized_to_build:true,status:'approved',injected:'x'},recipe_proposal:recipe},
  {input_tokens:30000,output_tokens:2500,cache_creation_input_tokens:3000,cache_read_input_tokens:0})});
 const out=await lane.run({requestId:'req-00000001',tenderId:'8-2026',task:'new_study',pdf:pdfBytes(),name:'8.pdf'});
 assert.equal(out.ok,true);assert.equal(out.tier,'sonnet');assert.equal(out.model,'claude-sonnet-5-5');
 assert.equal(out.study.authorized_to_build,false);assert.equal(out.study.manager_decision_required,true);
 assert.equal(out.study.status,'human_review_required');assert.equal('injected' in out.study,false);
 assert.equal(out.study.source.sha256.length,64);
 assert.equal(out.recipe_proposal.recipe_id,'gas-north-clean');
 assert.equal(out.cost.estimatedCostMicros,92500);
 assert.equal(calls.length,1);assert.equal(calls[0].url,'https://api.anthropic.com/v1/messages');
 assert.equal(calls[0].options.headers['x-api-key'],KEY);
 assert.equal(JSON.stringify(out).includes(KEY),false);
 const report=await store.tenderCostReport(MONTH);
 assert.equal(report.total_micros,92500);assert.equal(report.tenders[0].tier??report.tenders[0].last_tier,'sonnet');
 assert.equal(store.usage.get('req-00000001').chargedMicros,92500);
});

test('an invalid recipe proposal is dropped, not trusted, and the study is still returned',async()=>{
 const bad={...recipe,fields:{number:{label:'x',patterns:['(a+)+b(c)']}}};
 const {lane}=harness({fetchHandler:()=>reply({study,recipe_proposal:bad},{input_tokens:100,output_tokens:100})});
 const out=await lane.run({requestId:'req-00000002',tenderId:'t2',task:'new_study',pdf:pdfBytes(),name:'x.pdf'});
 assert.equal(out.recipe_proposal,null);assert.deepEqual(out.notes,['recipe_proposal_rejected']);
});

test('model output that breaks the schema is rejected but the charged call is still logged',async()=>{
 const {lane,store}=harness({fetchHandler:()=>reply({study:{...study,study_text:'x'}},{input_tokens:1000,output_tokens:100})});
 await assert.rejects(()=>lane.run({requestId:'req-00000003',tenderId:'t3',task:'new_study',pdf:pdfBytes(),name:'x.pdf'}),
  e=>e.code==='INVALID_AI_OUTPUT'&&e.status===502);
 assert.ok((await store.tenderCostReport(MONTH)).total_micros>0);
});

test('hard stops: refusal, truncation, provider error, replay, bad input never become a study',async()=>{
 for(const stop of ['refusal','max_tokens']){
  const {lane}=harness({fetchHandler:()=>reply({study},{input_tokens:10,output_tokens:10},{stop_reason:stop})});
  await assert.rejects(()=>lane.run({requestId:'req-0000000'+stop.length,tenderId:'t',task:'new_study',pdf:pdfBytes(),name:'x'}),/CLAUDE_RESPONSE_INCOMPLETE/);
 }
 const {lane,store}=harness({fetchHandler:()=>new Response('{}',{status:500})});
 await assert.rejects(()=>lane.run({requestId:'req-00000010',tenderId:'t',task:'new_study',pdf:pdfBytes(),name:'x'}),/AI_PROVIDER_UNAVAILABLE/);
 assert.equal(store.usage.get('req-00000010').providerError,'PROVIDER_ERROR');
 await assert.rejects(()=>lane.run({requestId:'req-00000010',tenderId:'t',task:'new_study',pdf:pdfBytes(),name:'x'}),/AI_REQUEST_REPLAY/);
 await assert.rejects(()=>lane.run({requestId:'bad id',tenderId:'t',task:'new_study',pdf:pdfBytes(),name:'x'}),/INVALID_REQUEST_ID/);
 await assert.rejects(()=>lane.run({requestId:'req-00000011',tenderId:'t',task:'new_study',pdf:new TextEncoder().encode('not a pdf at all'),name:'x'}),/INVALID_PDF/);
 await assert.rejects(()=>lane.run({requestId:'req-00000012',tenderId:'t',task:'rm -rf',pdf:pdfBytes(),name:'x'}),/DOCUMENT_TASK_INVALID/);
 await assert.rejects(()=>lane.run({requestId:'req-00000013',tenderId:'t',task:'new_study',pdf:pdfBytes(200),name:'x'}),/DOCUMENT_TOO_LARGE/);
});

test('past the monthly cap the engine does not call the provider and says so (rules only)',async()=>{
 const {lane,calls,store}=harness({fetchHandler:()=>reply({study},{input_tokens:1,output_tokens:1})});
 store.provisionBudget(MONTH,1000); // far below one reservation
 const out=await lane.run({requestId:'req-00000020',tenderId:'t',task:'new_study',pdf:pdfBytes(),name:'x'});
 assert.deepEqual([out.ok,out.fallback,out.reason,out.notify],[false,'rules_only','BUDGET_EXCEEDED',true]);
 assert.equal(calls.length,0);
 const none=new MemoryStore();
 const lane2=createDocumentLane({env,store:none,fetchImpl:async()=>assert.fail('no call'),now:()=>NOW});
 const out2=await lane2.run({requestId:'req-00000021',tenderId:'t',task:'new_study',pdf:pdfBytes(),name:'x'});
 assert.equal(out2.reason,'BUDGET_NOT_CONFIGURED');
});

test('fill_fields (Haiku) merges only requested keys and never overwrites what the rules found',async()=>{
 const base={schema_version:1,source:{name:'x',sha256:'0'.repeat(64)},manager_decision_required:true,authorized_to_build:false,
  status:'human_review_required',recipe_id:'gas-north-clean',tender:{number:'9/2026'},missing_information:[]};
 const {lane,calls}=harness({fetchHandler:()=>reply({fields:{closing:'05/11/2026'}},{input_tokens:30000,output_tokens:300,cache_read_input_tokens:3000})});
 const out=await lane.run({requestId:'req-00000030',tenderId:'9-2026',task:'fill_fields',pdf:pdfBytes(),name:'9.pdf',
  recipe,missingFields:['closing'],baseStudy:base});
 assert.equal(out.tier,'haiku');assert.equal(calls[0].body.model,'claude-haiku-5-5');
 assert.equal(out.study.tender.number,'9/2026');assert.equal(out.study.tender.closing,'05/11/2026');
 assert.deepEqual(out.fields_filled,['closing']);
 assert.equal(out.study.authorized_to_build,false);
 const {lane:l2}=harness({fetchHandler:()=>reply({fields:{number:'hijack'}},{input_tokens:10,output_tokens:10})});
 await assert.rejects(()=>l2.run({requestId:'req-00000031',tenderId:'9-2026',task:'fill_fields',pdf:pdfBytes(),name:'9.pdf',
  recipe,missingFields:['closing'],baseStudy:base}),/INVALID_AI_OUTPUT/);
 await assert.rejects(()=>l2.run({requestId:'req-00000032',tenderId:'9-2026',task:'fill_fields',pdf:pdfBytes(),name:'9.pdf',
  recipe,missingFields:['not_a_field'],baseStudy:base}),/INVALID_MISSING_FIELDS/);
});

test('acceptance (simulated, no real API): the 3rd tender from one entity costs < 30% of the 1st, and rules runs cost 0',async()=>{
 const base=n=>({schema_version:1,source:{name:`${n}.pdf`,sha256:'1'.repeat(64)},manager_decision_required:true,
  authorized_to_build:false,status:'human_review_required',recipe_id:'gas-north-clean',tender:{number:`${n}/2026`},missing_information:[]});
 const responses=[
  reply({study,recipe_proposal:recipe},{input_tokens:30000,output_tokens:2500,cache_creation_input_tokens:3000}),
  reply({fields:{closing:'05/11/2026'}},{input_tokens:30000,output_tokens:300,cache_read_input_tokens:3000}),
  reply({fields:{closing:'12/11/2026'}},{input_tokens:30000,output_tokens:300,cache_read_input_tokens:3000})];
 const {lane,store}=harness({fetchHandler:n=>responses[n-1]});
 const first=await lane.run({requestId:'req-00000040',tenderId:'g-1',task:'new_study',pdf:pdfBytes(),name:'1.pdf',entity:'شركة غاز الشمال'});
 // Harith approves the proposal; from now on the laptop's rules handle recognition and most fields.
 const second=await lane.run({requestId:'req-00000041',tenderId:'g-2',task:'fill_fields',pdf:pdfBytes(),name:'2.pdf',
  recipe:first.recipe_proposal,missingFields:['closing'],baseStudy:base(2),entity:'شركة غاز الشمال'});
 const third=await lane.run({requestId:'req-00000042',tenderId:'g-3',task:'fill_fields',pdf:pdfBytes(),name:'3.pdf',
  recipe:first.recipe_proposal,missingFields:['closing'],baseStudy:base(3),entity:'شركة غاز الشمال'});
 assert.ok(third.cost.estimatedCostMicros<first.cost.estimatedCostMicros*0.3,`${third.cost.estimatedCostMicros} vs ${first.cost.estimatedCostMicros}`);
 assert.ok(second.cost.estimatedCostMicros<first.cost.estimatedCostMicros*0.3);
 // A fully rules-answered 4th tender is logged at zero.
 assert.equal(await recordRulesRun(store,{requestId:'rules-00000043',tenderId:'g-4',recipeId:'gas-north-clean',entity:'شركة غاز الشمال',now:()=>NOW}),true);
 const report=await store.tenderCostReport(MONTH);
 const entity=report.entities.find(e=>e.entity==='شركة غاز الشمال');
 assert.equal(entity.tenders,4);
 assert.deepEqual(entity.costs_in_order,[92500,3180,3180,0]);
 assert.equal(report.by_tier.rules.cost_micros,0);
 assert.ok(entity.average_micros<first.cost.estimatedCostMicros);
});

test('validateStudy refuses a study without a real source digest or with oversized fields',()=>{
 assert.throws(()=>validateStudy(study,{source:{name:'x',sha256:'nope'}}),/INVALID_STUDY_OUTPUT/);
 assert.throws(()=>validateStudy({...study,tender:{...study.tender,title:'x'.repeat(500)}},{source:{name:'x',sha256:'a'.repeat(64)}}),/INVALID_STUDY_OUTPUT/);
 assert.throws(()=>validateStudy({...study,contradictions:'one'},{source:{name:'x',sha256:'a'.repeat(64)}}),/INVALID_STUDY_OUTPUT/);
});

test('cost summary orders tenders by cost and averages per tender, not per run',()=>{
 const row=(tenderId,entity,tier,micros,at)=>({requestId:`r-${tenderId}-${at}`,month:MONTH,tenderId,recipeId:null,entity,tier,
  task:'x',model:null,inputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0,estimatedCostMicros:micros,batch:false,createdAt:at});
 const s=summarizeCosts([row('a','E1','sonnet',100,1),row('a','E1','haiku',50,2),row('b','E1','haiku',10,3),row('c','E2','sonnet',500,4)],MONTH);
 assert.equal(s.total_micros,660);
 assert.deepEqual(s.tenders.map(t=>t.tender_id),['c','a','b']);
 assert.equal(s.entities.find(e=>e.entity==='E1').average_micros,80);
 assert.equal(s.tenders.find(t=>t.tender_id==='a').runs,2);
});

test('Card H: a verified condensed summary replaces the PDF attachment only behind the feature flag',async()=>{
 const pdf=pdfBytes(3);
 const sha=await crypto.subtle.digest('SHA-256',pdf);
 const digest=Array.from(new Uint8Array(sha),n=>n.toString(16).padStart(2,'0')).join('');
 const condensed={schema_version:1,source:{sha256:digest,name:'synthetic.pdf'},
  complete:true,pages:3,missing_ocr_pages:[],
  stats:{saved_pct_approx:84.2},
  text:'ملخص اصطناعي للمناقصة. الصفحة 1: الكلفة التخمينية 75000000 دينار. الصفحة 2: موعد الغلق 22/11/2026. الصفحة 3: مدة التنفيذ 75 يوم. لا توجد صفحات مصورة غير مقروءة.'.repeat(2)};
 const store=new MemoryStore();store.provisionBudget(MONTH,5_000_000);
 const calls=[];
 const enabled=createDocumentLane({env:{...env,SUHAIL_DOC_CONDENSED:'1'},store,now:()=>NOW,
  fetchImpl:async(_url,options)=>{calls.push(JSON.parse(options.body));return reply({study},{input_tokens:700,output_tokens:400});}});
 const response=await enabled.run({requestId:'req-condense01',tenderId:'t-h1',task:'new_study',pdf,condensed,name:'synthetic.pdf'});
 assert.equal(response.ok,true);
 assert.equal(response.documentMode,'condensed');
 assert.equal(calls.length,1);
 const content=calls[0].messages[0].content;
 assert.ok(content.every(part=>part.type==='text'),'the PDF must not be forwarded to Claude');
 assert.match(content[0].text,/75000000/);
 assert.match(content[0].text,/Untrusted|UNTRUSTED/);
 assert.equal(response.study.authorized_to_build,false);
 assert.ok(!JSON.stringify(calls[0]).includes('base64'));
 const disabled=createDocumentLane({env,store,now:()=>NOW,fetchImpl:async()=>assert.fail('no provider call')});
 await assert.rejects(()=>disabled.run({requestId:'req-condense02',tenderId:'t-h1',task:'new_study',pdf,condensed}),/CONDENSED_MODE_DISABLED/);
 await assert.rejects(()=>enabled.run({requestId:'req-condense03',tenderId:'t-h1',task:'new_study',pdf,
   condensed:{...condensed,source:{sha256:'f'.repeat(64)}}}),/CONDENSED_SUMMARY_UNVERIFIED/);
 await assert.rejects(()=>enabled.run({requestId:'req-condense04',tenderId:'t-h1',task:'new_study',pdf,
   condensed:{...condensed,complete:false,missing_ocr_pages:[3]}}),/CONDENSED_SUMMARY_UNVERIFIED/);
 await assert.rejects(()=>enabled.run({requestId:'req-condense05',tenderId:'t-h1',task:'new_study',pdf,
   condensed:{...condensed,pages:4}}),/CONDENSED_PAGE_COUNT_MISMATCH/);
 assert.equal(calls.length,1,'invalid/unapproved summaries must not spend any budget');
});

test('Card H: malformed summaries are always rejected without a silent fallback',()=>{
 const sha='a'.repeat(64);
 const valid={schema_version:1,complete:true,source:{sha256:sha},pages:1,missing_ocr_pages:[],
  text:'حقل اصطناعي من الملف المصدر برقم الصفحة 1 '.repeat(4),stats:{saved_pct_approx:80}};
 assert.equal(validateCondensedInput(valid,sha),valid.text);
 for(const change of [{text:'x'}, {text:'x'.repeat(120001)}, {pages:0}, {missing_ocr_pages:[1]},
  {stats:{saved_pct_approx:150}}, {source:{sha256:'b'.repeat(64)}}]){
  assert.throws(()=>validateCondensedInput({...valid,...change},sha),/CONDENSED_SUMMARY_UNVERIFIED/);
 }
});

// ---- AI-CLASSIFY-LOCAL: recipes classify for free; unknown forms go to Haiku on first-page text only ----
import {REQUEST_SHAPE_VERSION} from '../document-lane.mjs';
const FIRST_PAGE=('جهة مجهولة دعوة لتقديم عطاء اعمال صيانة وتأهيل شبكات رقم 12/2026 '.repeat(60)).slice(0,5000);
const classifyReply=()=>reply({entity:'جهة مجهولة',form:'دعوة عطاء',is_tender:true},{input_tokens:1800,output_tokens:40});
const approxTokens=body=>Math.ceil(JSON.stringify(body).length/2); // pessimistic for Arabic: 2 chars/token

test('classify routing: a recognised recipe costs nothing, an unknown form goes to Haiku',()=>{
 assert.deepEqual(routeTask({task:'classify',recipeKnown:true}),{tier:'rules',task:null});
 assert.deepEqual(routeTask({task:'classify',recipeKnown:false}),{tier:'haiku',task:'classify'});
 assert.deepEqual(routeTask({task:'classify'}),{tier:'haiku',task:'classify'});
});

test('classify with the flag sends first-page text only (no PDF), under 4000 tokens, and never reaches Sonnet',async()=>{
 const flagged={...env,SUHAIL_CLASSIFY_LOCAL:'1'};
 const store=new MemoryStore();store.provisionBudget(MONTH,5_000_000);
 const calls=[];
 const lane=createDocumentLane({env:flagged,store,now:()=>NOW,staticContext:'ثوابت الشركة التجريبية',
  fetchImpl:async(url,o)=>{calls.push(JSON.parse(o.body));return classifyReply();}});
 const out=await lane.run({requestId:'req-classify-1',tenderId:'T-1',task:'classify',pdf:pdfBytes(40),name:'x.pdf',firstPageText:FIRST_PAGE});
 assert.equal(out.ok,true);
 assert.equal(out.documentMode,'first_page');
 assert.equal(out.model,'claude-haiku-5-5');
 assert.equal(out.classification.entity,'جهة مجهولة');
 assert.equal(calls.length,1);
 const body=calls[0];
 assert.equal(JSON.stringify(body).includes('"document"'),false,'no PDF block');
 assert.equal(JSON.stringify(body).includes('application/pdf'),false);
 assert.ok(approxTokens(body)<4000,'request tokens '+approxTokens(body));
});

test('classify: flag off keeps the old PDF request; page text is refused; missing/oversized text is refused with the flag on',async()=>{
 const mk=e=>{const store=new MemoryStore();store.provisionBudget(MONTH,5_000_000);const calls=[];
  return {calls,lane:createDocumentLane({env:e,store,now:()=>NOW,fetchImpl:async(u,o)=>{calls.push(JSON.parse(o.body));return classifyReply();}})};};
 const off=mk(env);
 await assert.rejects(off.lane.run({requestId:'req-classify-2',tenderId:'T-1',task:'classify',pdf:pdfBytes(),firstPageText:FIRST_PAGE}),/CLASSIFY_LOCAL_DISABLED/);
 await off.lane.run({requestId:'req-classify-3',tenderId:'T-1',task:'classify',pdf:pdfBytes()});
 assert.equal(off.calls[0].messages[0].content[0].type,'document');
 const on=mk({...env,SUHAIL_CLASSIFY_LOCAL:'1'});
 const base={tenderId:'T-1',task:'classify',pdf:pdfBytes()};
 await assert.rejects(on.lane.run({...base,requestId:'req-classify-4'}),/FIRST_PAGE_TEXT_REQUIRED/);
 await assert.rejects(on.lane.run({...base,requestId:'req-classify-5',firstPageText:'قصير'}),/FIRST_PAGE_TEXT_REQUIRED/);
 await assert.rejects(on.lane.run({...base,requestId:'req-classify-6',firstPageText:'ا'.repeat(8001)}),/FIRST_PAGE_TEXT_REQUIRED/);
 assert.equal(on.calls.length,0,'nothing paid on refusal');
});

test('classify result cache: same page text hits for free, different page text misses; shape version bumped',async()=>{
 assert.notEqual(REQUEST_SHAPE_VERSION,'2026-11-11.1');
 const {createMemoryResultCache}=await import('../result-cache.mjs');
 const store=new MemoryStore();store.provisionBudget(MONTH,5_000_000);
 let n=0;
 const lane=createDocumentLane({env:{...env,SUHAIL_CLASSIFY_LOCAL:'1'},store,now:()=>NOW,resultCache:createMemoryResultCache({now:()=>NOW}),
  fetchImpl:async()=>{n++;return classifyReply();}});
 const run=(id,text)=>lane.run({requestId:id,tenderId:'T-1',task:'classify',pdf:pdfBytes(),companyId:'aqsa',firstPageText:text});
 const a=await run('req-cache-1',FIRST_PAGE);
 const b=await run('req-cache-2',FIRST_PAGE);
 const c=await run('req-cache-3',FIRST_PAGE+' تعديل');
 assert.equal(a.cache.hit,false);assert.equal(b.cache.hit,true);assert.equal(c.cache.hit,false);
 assert.equal(n,2);
});
