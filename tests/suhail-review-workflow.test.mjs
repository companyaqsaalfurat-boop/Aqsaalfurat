import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {ReviewStore,ReviewWorkflow} from '../bot/cloudflare/suhail-r19/review-workflow.mjs';
import {sha256} from '../bot/cloudflare/aqsa-executor/crypto.mjs';
function kit(){
 const db=new DatabaseSync(':memory:');
 db.exec(readFileSync(new URL('../bot/cloudflare/suhail-r19/review_002_STAGING_ONLY.sql',import.meta.url),'utf8'));
 const store=new ReviewStore({prepare(sql){let p=[];return {bind(...x){p=x;return this},async first(){return db.prepare(sql).get(...p)??null},async all(){return {results:db.prepare(sql).all(...p)}},async run(){const x=db.prepare(sql).run(...p);return {meta:{changes:x.changes}}}}}});
 return {db,store};
}
test('review storage: company isolation, immutable request identity and concurrent revision rejection',async()=>{
 const {db,store}=kit();try{
 const data={id:crypto.randomUUID(),companyId:'aqsa',requestId:crypto.randomUUID(),state:'uploading',revision:0,created:10,updated:10};
 const first=await store.create(data);
 assert.equal(first.id,data.id);
 assert.equal(await store.get(data.id,'other'),null);
 assert.equal((await store.create({...data,id:crypto.randomUUID()})).id,data.id);
 const next={...first,state:'queued',revision:1};
 assert.equal(await store.save(next,0),true);
 assert.equal(await store.save({...next,state:'approved'},0),false);
 assert.equal((await store.get(data.id,'aqsa')).state,'queued');
 }finally{db.close()}
});
test('role filtering precedes queue limit, and expired completion cannot commit',async()=>{
 const {db,store}=kit();try{
  for(let i=0;i<50;i++)await store.create({id:crypto.randomUUID(),companyId:'aqsa',requestId:crypto.randomUUID(),state:'queued',revision:0,created:1,updated:1});
  const id=crypto.randomUUID(),lease={device:'printer',hash:'a'.repeat(64),until:10};
  await store.create({id,companyId:'aqsa',requestId:crypto.randomUUID(),state:'approved_for_review_handoff',revision:0,handoff:{device:'printer'},created:2,updated:2});
  assert.equal((await store.pending('aqsa','printer','printer',3))[0].id,id);
  const j=await store.get(id,'aqsa');j.state='printer_leased';j.lease=lease;j.revision=1;j.updated=3;assert.equal(await store.save(j,0),true);
  const done={...j,state:'printer_staged',lease:null,revision:2,updated:11};
  assert.equal(await store.save(done,1,{...lease,state:'printer_leased'}),false);
 }finally{db.close()}
});
test('failed source review without a Word hash cannot be laundered through a revision',async()=>{
 const {db,store}=kit();try{
  const id=crypto.randomUUID();await store.create({id,companyId:'aqsa',requestId:crypto.randomUUID(),state:'needs_source_review',revision:0,created:1,updated:1,inputs:[],events:[],versions:[{number:0,wordSha:null,gate:{passed:false,blocking_issues:1},files:[]}]});
  const app=new ReviewWorkflow({store,bucket:{}});
  await assert.rejects(()=>app.fetch(new Request('https://test/api/aqsa/v1/r19/reviews/'+id+'/revision',{method:'PUT',body:'unsafe'}),{human:async()=>({companyId:'aqsa',userId:'owner'})}),e=>e.code==='SOURCE_REVIEW_REQUIRED');
 }finally{db.close()}
});
test('remote review binds inputs, outputs, revisions, approvals and target device to one company',async()=>{
 const {db,store}=kit();const objects=new Map();
 const bucket={async put(k,b){objects.set(k,new Uint8Array(b))},async get(k){const b=objects.get(k);return b?{arrayBuffer:async()=>b.buffer.slice(b.byteOffset,b.byteOffset+b.length)}:null}};
 let company='aqsa';const who={role:'owner',companyId:'aqsa',userId:'owner'};
 const devices={printer:{role:'printer',companyId:'aqsa'},foreign:{role:'printer',companyId:'other'}};
 const app=new ReviewWorkflow({store,bucket,devices,now:()=>1000});
 const auth={human:async()=>({...who,companyId:company}),signed:async req=>({id:req.headers.get('device')||'review',role:req.headers.get('device')==='printer'?'printer':'review',companyId:company})};
 const call=async(path,method='POST',data={},headers={})=>{
  try{return await app.fetch(new Request('https://test/api/aqsa/v1/r19/'+path,{method,headers,...(method!=='GET'?{body:data instanceof Uint8Array?data:JSON.stringify(data)}:{})}),auth)}
  catch(e){return Response.json({error:e.code||e.message},{status:e.status||500})}
 };
 try{
 const doc=new Uint8Array(readFileSync(new URL('../bot/laptop/templates/الجزء الرابع - مقاولات.docx',import.meta.url)));
 const hash=await sha256(doc),payload={tender:{company_id:'aqsa'},source_files:[{ref:'source',path:'source.docx',expected_sha256:hash}]};
 const input=new TextEncoder().encode(JSON.stringify(payload));
 const manifest=[{name:'input.json',role:'input',size:input.length,sha256:await sha256(input)},{name:'template.docx',role:'template',size:doc.length,sha256:hash},{name:'source.docx',role:'source',size:doc.length,sha256:hash}];
 const created=await (await call('reviews','POST',{request_id:crypto.randomUUID(),form_type:'goods_supply',files:manifest})).json(),id=created.id;
 assert.ok(id);assert.equal((await call('reviews/'+id+'/start')).status,409);
 for(const f of manifest)assert.equal((await call('reviews/'+id+'/inputs/'+f.name,'PUT',f.role==='input'?input:doc)).status,200);
 assert.equal((await call('reviews/'+id+'/start')).status,202);
 company='other';assert.equal((await call('device/review-claim')).status,200);assert.equal((await (await call('device/review-claim')).json()).job,null);assert.equal((await call('reviews/'+id,'GET')).status,404);company='aqsa';
 const claim=(await (await call('device/review-claim')).json()).job;assert.equal(claim.task,'tender_review');
 const files=[{name:'DOCUMENT.docx',base64:Buffer.from(doc).toString('base64'),sha256:hash}];
 const gate={passed:true,source_sha256:manifest.map(f=>f.sha256),word_sha256:hash,preview_word_sha256:null,blocking_issues:0,kind:'tender_review'};
 const result=await call('device/review-complete','POST',{job_id:id,lease_token:claim.lease_token,files,gate});assert.equal(result.status,200);assert.equal((await result.json()).state,'review_ready');
 assert.equal((await call('reviews/'+id+'/authorize-handoff','POST',{version:0,sha256:hash,device_id:'printer'})).status,409);
 assert.equal((await call('reviews/'+id+'/approve-document','POST',{version:0,sha256:hash})).status,200);
 assert.equal((await call('reviews/'+id+'/authorize-handoff','POST',{version:0,sha256:hash,device_id:'foreign'})).status,403);
 const current=await store.get(id,'aqsa'),key=current.versions[0].files[0].key;objects.set(key,new Uint8Array([1,2,3]));
 assert.equal((await call('reviews/'+id+'/authorize-handoff','POST',{version:0,sha256:hash,device_id:'printer'})).status,409);
 objects.set(key,doc);
 assert.equal((await call('reviews/'+id+'/revision','PUT',doc,{'x-expected-sha256':'f'.repeat(64)})).status,409);
 assert.equal((await call('reviews/'+id+'/authorize-handoff','POST',{version:0,sha256:hash,device_id:'printer'})).status,200);
 const printer=(await (await call('device/review-claim','POST',{}, {device:'printer'})).json()).job;assert.ok(printer);
 assert.equal((await call('device/review-staged','POST',{job_id:id,lease_token:printer.lease_token,sha256:hash},{device:'printer'})).status,200);
 assert.equal((await store.get(id,'aqsa')).printAuthorization,null);
 }finally{db.close()}
});
