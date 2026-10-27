import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {createStudioServer} from '../bot/local-studio/server.mjs';

const SITE='https://preview.example.test';
async function withStudio(options,callback){
 const workspace=await mkdtemp(path.join(os.tmpdir(),'suhail-finish-bridge-'));
 const studio=createStudioServer({workspace,siteOrigin:SITE,...options});
 try{
  const {port,token}=await studio.start();
  const base=`http://127.0.0.1:${port}`;
  const request=async(route,options={})=>{
   const response=await fetch(base+route,{
    method:options.method||'GET',
    headers:{origin:options.origin??SITE,
     'x-suhail-local-token':options.token??token,
     ...(options.body?{'content-type':'application/json'}:{}),
     ...options.headers},
    ...(options.body?{body:JSON.stringify(options.body)}:{})
   });
   let json=null;if(response.status!==204)try{json=await response.json();}catch{}
   return {status:response.status,headers:response.headers,json};
  };
  await callback(request,token);
 }finally{await studio.close();await rm(workspace,{recursive:true,force:true});}
}
test('site integration is explicitly allowlisted, loopback only, with PNA/CORS and auth',async()=>{
 await withStudio({},async(request)=>{
  const options=await request('/api/documents/format',{method:'OPTIONS',headers:{
   'access-control-request-private-network':'true',
   'access-control-request-headers':'content-type,x-suhail-local-token'
  }});
  assert.equal(options.status,204);
  assert.equal(options.headers.get('access-control-allow-origin'),SITE);
  assert.equal(options.headers.get('access-control-allow-private-network'),'true');
  const cap=await request('/api/documents/capabilities');
  assert.equal(cap.status,200);
  assert.equal(cap.json.format,true);
  assert.equal(cap.json.ai_configured,false);
  assert.equal((await request('/api/reviews')).status,403);
  assert.equal((await request('/api/documents/capabilities',{origin:'https://malicious.test'})).status,403);
  assert.equal((await request('/api/documents/capabilities',{token:'bad'})).status,401);
  assert.equal((await request('/api/documents/format',{method:'POST',body:{}})).status,400);
  assert.equal((await request('/api/documents/format',{method:'OPTIONS',origin:'https://malicious.test'})).status,403);
 });
});
test('AI is strictly optional; no provider call without consent or valid text',async()=>{
 let calls=0;
 await withStudio({aiKey:'test-key',aiMaxCalls:1,aiFetch:async(url,options)=>{
  calls++;
  assert.equal(url,'https://api.anthropic.com/v1/messages');
  assert.equal(options.headers['x-api-key'],'test-key');
  assert.ok(JSON.parse(options.body).messages[0].content.includes('نموذج'));
  return {ok:true,json:async()=>({
   content:[{type:'text',text:'نموذج مقترح دون إضافة حقائق.'}],
   usage:{input_tokens:30,output_tokens:20}
  })};
 }},async(request)=>{
  const content='هذا نموذج مقترح للتحسين اللغوي دون تغيير الحقائق والأرقام.';
  const common={purpose:'wording_only',text:content};
  assert.equal((await request('/api/documents/ai/suggest',{method:'POST',body:common})).status,422);
  assert.equal((await request('/api/documents/ai/suggest',{method:'POST',body:{
   ...common,consent:'I_APPROVE_PAID_AI_REQUEST',text:'short'
  }})).status,422);
  assert.equal(calls,0);
  const result=await request('/api/documents/ai/suggest',{method:'POST',body:{
   ...common,consent:'I_APPROVE_PAID_AI_REQUEST'
  }});
  assert.equal(result.status,200);
  assert.equal(result.json.requires_human_approval,true);
  assert.equal(result.json.usage.input_tokens,30);
  assert.equal(calls,1);
  assert.equal((await request('/api/documents/ai/suggest',{method:'POST',body:{
   ...common,consent:'I_APPROVE_PAID_AI_REQUEST'
  }})).status,429);
  assert.equal(calls,1);
  assert.equal((await request('/api/documents/ai/suggest',{
   method:'POST',origin:'https://malicious.test',
   body:{...common,consent:'I_APPROVE_PAID_AI_REQUEST'}
  })).status,403);
  assert.equal(calls,1);
 });
});

test('paid wording is disabled by default even when a provider key is present',async()=>{
 let calls=0;
 await withStudio({aiKey:'test-key',aiFetch:async()=>{calls++;throw Error('must not call');}},async(request)=>{
  assert.equal((await request('/api/documents/capabilities')).json.ai_configured,false);
  const r=await request('/api/documents/ai/suggest',{method:'POST',body:{
   purpose:'wording_only',consent:'I_APPROVE_PAID_AI_REQUEST',
   text:'أرجو إعادة صياغة هذه الفقرة دون تغيير الحقائق والأرقام.'
  }});
  assert.equal(r.status,503);
  assert.equal(calls,0);
 });
});
test('AI cannot execute without provider secret even with consent',async()=>{
 await withStudio({},async(request)=>{
  const result=await request('/api/documents/ai/suggest',{method:'POST',body:{
   purpose:'wording_only',consent:'I_APPROVE_PAID_AI_REQUEST',
   text:'أرجو إعادة صياغة هذه الفقرة الرسمية بطريقة أفضل بدون تغيير الوقائع.'
  }});
  assert.equal(result.status,503);
  assert.equal(result.json.error,'AI_NOT_CONFIGURED');
 });
});
test('site assets and restrictive CSP include local formatter connection but no secrets',async()=>{
 const {readFile}=await import('node:fs/promises');
 const {fileURLToPath}=await import('node:url');
 const root=fileURLToPath(new URL('../',import.meta.url));
 const html=await readFile(path.join(root,'bot/cloudflare/suhail-app/finish.html'),'utf8');
 const js=await readFile(path.join(root,'bot/cloudflare/suhail-app/src/finish-file.mjs'),'utf8');
 const integration=await readFile(path.join(root,'bot/cloudflare/aqsa-integration/worker.mjs'),'utf8');
 assert.match(html,/id="finishForm"/);
 assert.match(js,/I_APPROVE_PAID_AI_REQUEST/);
 assert.match(js,/credentials:'omit'/);
 assert.match(integration,/http:\/\/127\.0\.0\.1:\*/);
 assert.ok(!js.includes('ANTHROPIC_API_KEY'));
});

test('formatting recipes produce a new document without model calls and reject conflicting settings',async()=>{
 const {spawnSync}=await import('node:child_process');
 const python=process.env.SUHAIL_PYTHON||'python';
 const fixture=spawnSync(python,['-c',"import io,base64; from docx import Document; d=Document(); d.add_paragraph('DEMO ONLY reference 42'); b=io.BytesIO(); d.save(b); print(base64.b64encode(b.getvalue()).decode())"],{encoding:'utf8',timeout:20000});
 assert.equal(fixture.status,0,fixture.stderr);
 await withStudio({},async request=>{
  const payload={name:'recipe.docx',base64:fixture.stdout.trim(),recipe_id:'aqsa-letter-large-v1'};
  assert.equal((await request('/api/documents/format',{method:'POST',body:{...payload,settings:{font:'Arial'}}})).status,422);
  assert.equal((await request('/api/documents/format',{method:'POST',body:{...payload,recipe_id:'../arbitrary-code'}})).status,422);
  const result=await request('/api/documents/format',{method:'POST',body:payload});
  assert.equal(result.status,200,JSON.stringify(result.json));assert.equal(result.json.recipe_id,'aqsa-letter-large-v1');assert.equal(result.json.ai_calls,0);
  const docx=result.json.files.find(x=>x.name.endsWith('.docx'));assert.ok(docx);
  const verify=spawnSync(python,['-c',"import sys,io,base64; from docx import Document; d=Document(io.BytesIO(base64.b64decode(sys.stdin.read()))); assert d.paragraphs[0].text=='DEMO ONLY reference 42'; assert d.paragraphs[0].runs[0].font.size.pt==22"],{encoding:'utf8',input:docx.base64,timeout:20000});
  assert.equal(verify.status,0,verify.stderr);
 });
});

test('approved exact Word rewrite produces a new DOCX; unapproved replacement refused',async()=>{
 const {spawnSync}=await import('node:child_process');
 const py=spawnSync('python',['-c',`
import io,base64
from docx import Document
d=Document();d.add_paragraph('تحية طيبة، يرجى مراجعة المرفقات.')
b=io.BytesIO();d.save(b);print(base64.b64encode(b.getvalue()).decode())
`],{encoding:'utf8',timeout:20000});
 assert.equal(py.status,0,py.stderr);
 const base64=py.stdout.trim(),rewrite={
  source:'يرجى مراجعة المرفقات.',
  replacement:'يرجى التفضل بمراجعة المرفقات.'
 };
 await withStudio({},async(request)=>{
  const data={name:'letter.docx',base64,
   settings:{font:'Arial',size:18,spacing:1.35,break_colon:true,headings:'structured'},
   rewrite};
  const blocked=await request('/api/documents/format',{method:'POST',body:data});
  assert.equal(blocked.status,422);
  assert.equal(blocked.json.error,'REWRITE_NEEDS_EXPLICIT_APPROVAL');
  const approved=await request('/api/documents/format',{method:'POST',
   body:{...data,approve_rewrite:true}});
  assert.equal(approved.status,200,approved.json.error);
  assert.equal(approved.json.counts.approved_rewrites_applied,1);
  assert.equal(approved.json.ai_calls,0); // paid request is separately consented
  const docx=approved.json.files.find(x=>x.name.endsWith('.docx'));
  assert.ok(docx);
  const verify=spawnSync('python',['-c',`
import sys,io,base64
from docx import Document
d=Document(io.BytesIO(base64.b64decode(sys.stdin.read())))
assert d.paragraphs[0].text == 'تحية طيبة، يرجى التفضل بمراجعة المرفقات.'
print('OK')
`],{encoding:'utf8',input:docx.base64,timeout:20000});
  assert.equal(verify.status,0,verify.stderr);
 });
});
