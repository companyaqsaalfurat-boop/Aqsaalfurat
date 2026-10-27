import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createApprovedProcedures,localFirstRoute} from '../bot/cloudflare/suhail-r20/procedures.mjs';
import {createR20Api} from '../bot/cloudflare/suhail-r20/api.mjs';
import {ApiError} from '../bot/cloudflare/aqsa-executor/validation.mjs';
const schema=['suhail_r20_001_REVIEW_ONLY.sql','suhail_r20_002_source_verification.sql'].map(file=>
 readFileSync(new URL('../bot/cloudflare/suhail-r20/'+file,import.meta.url),'utf8')).join('\n');
const sourceBytes=new TextEncoder().encode('Approved office template'),
 sha=createHash('sha256').update(sourceBytes).digest('hex'),id='procedure-tender-01';
function kit(){
 const db=new DatabaseSync(':memory:');db.exec(schema);
 const d1={prepare(sql){let args=[];return {
  bind(...values){args=values;return this},
  async run(){const r=db.prepare(sql).run(...args);return {meta:{changes:r.changes}}},
  async all(){return {results:db.prepare(sql).all(...args)}}
 }}};
 const procedures=createApprovedProcedures(d1,{now:()=>1700000000});
 const auth=async(req,{mutation})=>{
  if(mutation&&req.headers.get('x-csrf')!=='valid')throw new ApiError('CSRF_REQUIRED',403);
  return {companyId:req.headers.get('x-tenant')??'aqsa',userId:req.headers.get('x-user')??'harith',
   role:req.headers.get('x-role')??'owner',verified:true};
 };
 const api=createR20Api({procedures,verifySession:auth});
 const send=(path,method='GET',body,headers={})=>api.fetch(new Request('https://staging.example/api/aqsa/v1/r20/procedures'+path,
  {method,headers:{'x-csrf':'valid','content-type':'application/json',...headers},
   ...(body?{body:JSON.stringify(body)}:{})}));
 const upload=hash=>api.fetch(new Request('https://staging.example/api/aqsa/v1/r20/procedures/'+id+'/source',
  {method:'POST',headers:{'x-csrf':'valid','content-type':'application/octet-stream','x-content-sha256':hash},body:sourceBytes}));
 return {db,procedures,send,upload};
}
test('R20 staged approval, explicit fingerprint, per-company isolation, retirement',async()=>{
 const k=kit(),draft={id,title:'نموذج كتاب الشركة',summary:'الكتاب يجهز للمراجعة ولا يطبع بدون موافقة',
   source_ref:'office-approved-template-001',source_sha256:sha};
 try{
  let r=await k.send('','POST',draft);assert.equal(r.status,201);
  let note=await r.json();assert.equal(note.status,'pending');assert.match(note.content_sha256,/^[a-f0-9]{64}$/);
  assert.equal((await (await k.send('')).json()).items.length,0);
  assert.equal((await (await k.send('?status=pending')).json()).items.length,1);
  r=await k.send('/'+id+'/approve','POST',{content_sha256:'b'.repeat(64)});
  assert.equal(r.status,409);
  r=await k.send('/'+id+'/approve','POST',{content_sha256:note.content_sha256},{'x-role':'director'});
  assert.equal(r.status,403);
  r=await k.send('/'+id+'/approve','POST',{content_sha256:note.content_sha256},{'x-csrf':'invalid'});
  assert.equal(r.status,403);
  r=await k.upload(note.content_sha256);assert.equal(r.status,200);note=await r.json();
  r=await k.send('/'+id+'/approve','POST',{content_sha256:note.content_sha256});
  assert.equal(r.status,200);assert.equal((await r.json()).status,'approved');
  r=await k.send('/'+id+'/approve','POST',{content_sha256:note.content_sha256});assert.equal(r.status,409);
  assert.equal((await (await k.send('?q=نموذج','GET',undefined,{'x-role':'director'})).json()).items.length,1);
  assert.equal((await (await k.send('','GET',undefined,{'x-tenant':'other'})).json()).items.length,0);
  r=await k.send('/'+id+'/retire','POST',{content_sha256:note.content_sha256});
  assert.equal(r.status,200);assert.equal((await (await k.send('')).json()).items.length,0);
  assert.equal((await (await k.send('?status=retired')).json()).items.length,1);
 }finally{k.db.close()}
});
test('R20 rejects untrusted extra fields and secrets; local-first never triggers AI',async()=>{
 const k=kit(),draft={id,title:'أوامر الشركة',summary:'مراجعة',source_ref:'template1',source_sha256:sha};
 try{
  assert.equal((await k.send('','POST',{...draft,api_key:'secret'})).status,400);
  assert.equal((await k.send('','POST',{...draft,summary:'Bearer abc-token-secret-value'})).status,400);
  assert.equal((await k.send('','POST',{...draft,source_sha256:'not a hash'})).status,400);
  assert.equal((await k.send('','POST',draft,{'x-role':'director'})).status,403);
  const plan=await (await k.send('/route?kind=letter_draft')).json();
  assert.deepEqual(plan.plan,localFirstRoute({kind:'letter_draft'}));
  const bad=await (await k.send('/route?kind=run_shell')).json();
  assert.equal(bad.plan.route,'manual_review');
  assert.equal(bad.plan.paid_api_calls,0);
 }finally{k.db.close()}
});
