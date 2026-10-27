import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createApprovedProcedures} from '../bot/cloudflare/suhail-r20/procedures.mjs';
import {createR20Api} from '../bot/cloudflare/suhail-r20/api.mjs';
import {ApiError} from '../bot/cloudflare/aqsa-executor/validation.mjs';
const P='/api/aqsa/v1/r20/procedures';
const bytes=new TextEncoder().encode('company procedure source\n');
const sourceHash=createHash('sha256').update(bytes).digest('hex');
const draft={id:'verified-procedure',title:'Company procedure',summary:'Owner reviewed summary',source_ref:'office/template1',source_sha256:sourceHash};
function kit(){
 const db=new DatabaseSync(':memory:');
 for(const file of ['suhail_r20_001_REVIEW_ONLY.sql','suhail_r20_002_source_verification.sql']){
  const path=new URL('../bot/cloudflare/suhail-r20/'+file,import.meta.url);
  db.exec(readFileSync(path,'utf8'));
 }
 const d1={prepare(sql){let args=[];return {bind(...values){args=values;return this},
  async run(){const r=db.prepare(sql).run(...args);return {meta:{changes:r.changes}}},
  async all(){return {results:db.prepare(sql).all(...args)}}}}};
 const procedures=createApprovedProcedures(d1,{now:()=>1700000000});
 const api=createR20Api({procedures,verifySession:async(req,{mutation})=>{
  if(mutation&&req.headers.get('x-csrf')!=='valid')throw new ApiError('CSRF_REQUIRED',403);
  return {companyId:req.headers.get('x-tenant')??'aqsa',userId:'harith',role:req.headers.get('x-role')??'owner'};
 }});
 const send=(path,body,headers={})=>api.fetch(new Request('https://example.test'+P+path,{method:'POST',
  headers:{'x-csrf':'valid','content-type':'application/json',...headers},body:JSON.stringify(body)}));
 const upload=(hash,body=bytes,headers={},id=draft.id)=>api.fetch(new Request('https://example.test'+P+'/'+id+'/source',{
  method:'POST',headers:{'x-csrf':'valid','content-type':'application/octet-stream','x-content-sha256':hash,...headers},body,
  ...(body instanceof ReadableStream?{duplex:'half'}:{})}));
 const list=async(status='pending',headers={})=>(await (await api.fetch(new Request('https://example.test'+P+'?status='+status,{headers}))).json()).items;
 return {db,send,upload,list,procedures};
}
test('declared hashes cannot approve; matching actual bytes produce a new approvable fingerprint',async()=>{
 const k=kit();try{
  const pending=await (await k.send('',draft)).json();
  let r=await k.send('/'+draft.id+'/approve',{content_sha256:pending.content_sha256});
  assert.equal(r.status,409,'declaration alone must not permit approval');
  assert.equal((await k.list())[0].source_status,'owner_declared_not_independently_verified');
  r=await k.upload(pending.content_sha256);assert.equal(r.status,200);
  const verified=await r.json();assert.equal(verified.source_sha256,sourceHash);
  assert.equal(verified.source_bytes,bytes.length);assert.equal(verified.source_status,'source_bytes_sha256_verified');
  assert.notEqual(verified.content_sha256,pending.content_sha256);
  assert.equal((await k.send('/'+draft.id+'/approve',{content_sha256:pending.content_sha256})).status,409);
  assert.equal((await k.send('/'+draft.id+'/approve',{content_sha256:verified.content_sha256})).status,200);
  const approved=(await k.list('approved'))[0];
  assert.equal(approved.source_status,'source_bytes_sha256_verified');assert.equal(approved.source_bytes,bytes.length);
  assert.equal((await k.upload(verified.content_sha256)).status,409,'approved source cannot be replaced');
 }finally{k.db.close()}
});
test('source verification rejects mismatches, stale fingerprints, cross-company writes and unsafe authorization',async()=>{
 const k=kit();try{
  const pending=await (await k.send('',draft)).json();
  assert.equal((await k.upload(pending.content_sha256,new Uint8Array([1,2,3]))).status,409);
  assert.equal((await k.upload('a'.repeat(64))).status,409);
  assert.equal((await k.upload(pending.content_sha256,bytes,{'x-tenant':'other'})).status,409);
  assert.equal((await k.upload(pending.content_sha256,bytes,{'x-role':'director'})).status,403);
  assert.equal((await k.upload(pending.content_sha256,bytes,{'x-csrf':'invalid'})).status,403);
  assert.equal((await k.upload(pending.content_sha256,bytes,{'content-type':'text/plain'})).status,415);
  assert.equal((await k.upload('not-a-hash')).status,400);
  assert.equal((await k.upload(pending.content_sha256,new Uint8Array())).status,400);
  assert.equal((await k.list())[0].content_sha256,pending.content_sha256,'rejected bytes must leave draft unchanged');
  assert.equal((await k.upload(pending.content_sha256)).status,200);
  assert.equal((await k.upload(pending.content_sha256)).status,409,'verification evidence is immutable');
 }finally{k.db.close()}
});
test('streaming upload and JSON bodies enforce limits even without a truthful content length',async()=>{
 const k=kit();try{
  const pending=await (await k.send('',draft)).json();
  const oversized=new Uint8Array(1024*1024+1);
  const stream=new ReadableStream({start(c){c.enqueue(oversized.subarray(0,500000));c.enqueue(oversized.subarray(500000));c.close()}});
  assert.equal((await k.upload(pending.content_sha256,stream,{'content-length':'1'})).status,413);
  assert.equal((await k.upload(pending.content_sha256,bytes,{'content-length':String(1024*1024+1)})).status,413);
  assert.equal((await k.send('',{...draft,id:'other',summary:'x'.repeat(3000)})).status,413);
  assert.equal((await k.list())[0].source_status,'owner_declared_not_independently_verified');
 }finally{k.db.close()}
});
test('existing approved legacy declarations remain visibly unverified after additive migration',async()=>{
 const k=kit();try{
  const pending=await (await k.send('',draft)).json();
  k.db.prepare("UPDATE suhail_r20_procedures SET status='approved',approved_by='old-owner',approved_at=1 WHERE procedure_id=?").run(draft.id);
  const legacy=(await k.list('approved'))[0];
  assert.equal(legacy.content_sha256,pending.content_sha256);
  assert.equal(legacy.source_status,'owner_declared_not_independently_verified');
  assert.equal((await k.upload(pending.content_sha256)).status,409);
 }finally{k.db.close()}
});
