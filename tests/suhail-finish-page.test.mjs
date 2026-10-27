import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {liveWorkerFetch} from '../bot/cloudflare/aqsa-integration/worker.mjs';
import vm from 'node:vm';
import {loadAiPreference} from '../bot/cloudflare/suhail-app/src/ai-preference.mjs';

const read=p=>readFile(new URL('../'+p,import.meta.url),'utf8');
test('cloud wording sends only a consented paragraph and keeps the document on loopback',async()=>{
 const js=(await read('bot/cloudflare/suhail-app/src/finish-file.mjs')).replace(/^import .*;\r?\n/gm,'');
 const nodes=new Map(),requests=[];
 const node=id=>{if(!nodes.has(id))nodes.set(id,{value:'',files:[],checked:false,classList:{toggle(){}},handlers:{},addEventListener(e,fn){this.handlers[e]=fn;},replaceChildren(){},append(){}});return nodes.get(id);};
 Object.assign(node('finishSource'),{files:[{name:'private.docx',size:1,arrayBuffer:async()=>new Uint8Array([42]).buffer}]});
 for(const [id,value]of Object.entries({finishRecipe:'aqsa-letter-clear-v1',finishToken:'a'.repeat(64),finishPort:'8765',finishAiSource:'Please preserve reference number 42 in this letter.'}))node(id).value=value;
 let confirmed=false;
 const fetch=async(url,options={})=>{requests.push({url,options});return {ok:true,status:200,json:async()=>{
  if(url.endsWith('/session'))return {role:'owner',company_id:'aqsa-alfurat',csrf_token:'test-csrf'};
  if(url.endsWith('/capabilities'))return {format:true,ai_configured:false};
  if(url.endsWith('/ai/providers'))return {wording_enabled:true,wording_available:['claude','openai']};
  if(url.endsWith('/suggest'))return {suggestion:'Please retain reference number 42 in this letter.'};
  return {files:[],counts:{paragraphs_formatted:1}};
 }};};
 vm.runInNewContext(js,{loadAiPreference:()=> 'claude',crypto:{randomUUID:()=> 'synthetic-request-id'},document:{readyState:'complete',getElementById:node,createElement:()=>({append(){}})},window:{confirm:()=>confirmed,addEventListener(){}},localStorage:{getItem:()=>null},fetch,btoa,Uint8Array,TypeError});
 await node('finishConnect').handlers.click();
 await node('finishAiSuggest').handlers.click();
 node('finishAiConsent').checked=true;
 await node('finishAiSuggest').handlers.click();
 assert.equal(requests.filter(r=>r.url.endsWith('/suggest')).length,0,'both explicit consents must precede any outbound paragraph');
 confirmed=true;await node('finishAiSuggest').handlers.click();
 const remote=requests.find(r=>r.url==='/api/aqsa/v1/suhail/wording/suggest');assert.ok(remote);
 assert.equal(remote.options.headers['x-aqsa-csrf'],'test-csrf');
 assert.deepEqual(JSON.parse(remote.options.body),{request_id:'synthetic-request-id',purpose:'wording_only',text:node('finishAiSource').value,consent:'I_APPROVE_PAID_AI_REQUEST',provider:'claude'});
 node('finishAiApprove').handlers.click();await node('finishForm').handlers.submit({preventDefault(){}});
 const local=requests.find(r=>r.url.endsWith('/format'));assert.equal(new URL(local.url).hostname,'127.0.0.1');
 const formatted=JSON.parse(local.options.body);assert.equal(formatted.recipe_id,'aqsa-letter-clear-v1');assert.equal(formatted.base64,'Kg==');assert.equal(formatted.approve_rewrite,true);
 assert.ok(requests.filter(r=>!r.url.startsWith('http://127.0.0.1')).every(r=>!r.options.body?.includes('base64')));
});
test('editing an approved suggestion requires a new approval before it can enter a DOCX',async()=>{
 const js=(await read('bot/cloudflare/suhail-app/src/finish-file.mjs')).replace(/^import .*;\r?\n/gm,'');
 const nodes=new Map();
 const node=id=>{if(!nodes.has(id))nodes.set(id,{value:'',files:[],checked:false,classList:{toggle(){}},
  handlers:{},addEventListener(e,fn){this.handlers[e]=fn;},replaceChildren(){},append(){}});return nodes.get(id);};
 Object.assign(node('finishSource'),{files:[{name:'test.docx',size:1,arrayBuffer:async()=>new Uint8Array([1]).buffer}]});
 for(const [id,value]of Object.entries({finishRecipe:'custom',finishToken:'a'.repeat(64),finishPort:'8765',finishFont:'Arial',finishSize:'18',finishSpacing:'1.35',finishHeadings:'preserve',finishAiSource:'هذه فقرة رسمية للمراجعة والتحسين اللغوي.'}))node(id).value=value;
 node('finishAiConsent').checked=true;
 let formatted;
 const fetch=async(url,options={})=>({ok:true,status:200,json:async()=>{
  if(url.endsWith('/session'))return {role:'owner',company_id:'aqsa-alfurat'};
  if(url.endsWith('/capabilities'))return {format:true,ai_configured:true};
  if(url.endsWith('/suggest'))return {suggestion:'صياغة معتمدة أولى.'};
  formatted=JSON.parse(options.body);return {files:[],counts:{paragraphs_formatted:1}};
 }});
 vm.runInNewContext(js,{loadAiPreference:available=>loadAiPreference(available,{getItem:()=>null}),document:{readyState:'complete',getElementById:node,createElement:()=>({append(){}})},
  window:{confirm:()=>true,addEventListener(){}},localStorage:{getItem:()=>null},fetch,btoa,Uint8Array,TypeError});
 await node('finishConnect').handlers.click();
 await node('finishAiSuggest').handlers.click();
 node('finishAiApprove').handlers.click();
 node('finishAiResult').value='صياغة ثانية غير معتمدة.';
 node('finishAiResult').handlers.input?.();
 await node('finishForm').handlers.submit({preventDefault(){}});
 assert.ok(formatted,'format request must complete');
 assert.equal(formatted.rewrite,undefined,'an edited proposal must not send a previously approved replacement');
});
test('formatter waits for the page controls before initializing',async()=>{
 const js=(await read('bot/cloudflare/suhail-app/src/finish-file.mjs')).replace(/^import .*;\r?\n/gm,'');
 let listener;
 const document={readyState:'loading',getElementById(){throw Error('controls not ready');},
  addEventListener(name,callback,options){assert.equal(name,'DOMContentLoaded');assert.equal(options.once,true);listener=callback;}};
 vm.runInNewContext(js,{document});
 assert.equal(typeof listener,'function');
});
test('formatter pairing is isolated from Google scripts and every control has a unique id',async()=>{
 const files=await read('bot/cloudflare/suhail-app/files.html');
 assert.ok(!files.includes('id="finishToken"'),'pairing must be on the isolated page');
 assert.ok(files.includes('href="/suhail-app/finish.html"'));
 const html=await read('bot/cloudflare/suhail-app/finish.html');
 assert.ok(!html.includes('accounts.google.com'));
 const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
 assert.equal(new Set(ids).size,ids.length,'duplicate DOM ids break the bridge');
 const js=await read('bot/cloudflare/suhail-app/src/finish-file.mjs');
 for(const m of js.matchAll(/\$\('([^']+)'\)/g))assert.ok(ids.includes(m[1]),'missing control '+m[1]);
});
test('only formatter page permits loopback and its CSP excludes third party scripts',async()=>{
 for(const path of ['/suhail-app/finish.html','/suhail-app/files.html']){
  const response=await liveWorkerFetch(new Request('https://stage.example'+path),{AQSA_LIVE_ENABLED:'1'},{[path]:{body:'test',type:'text/html'}});
  const csp=response.headers.get('content-security-policy');
  assert.equal(response.status,200);
  assert.equal(csp.includes('http://127.0.0.1:*'),path.endsWith('/finish.html'));
  if(path.endsWith('/finish.html'))assert.ok(!csp.includes('accounts.google.com'));
 }
});
