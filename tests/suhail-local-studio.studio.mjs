import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {request as httpRequest} from 'node:http';
import {createStudioServer} from '../bot/local-studio/server.mjs';

const fixture=JSON.parse(await readFile(new URL('../examples/suhail_tender_compiler_DEMO_ONLY.json',import.meta.url),'utf8'));
const inMemory=()=>structuredClone(fixture);
const fixtures=spawnSync('python',['-c',`
import io,base64
from openpyxl import Workbook
from docx import Document
wb=Workbook();ws=wb.active;ws.append(['رقم البند','المادة','الكمية','الوحدة'])
ws.append(['BOQ-1','Copper cable DEMO 10 mm2',12.5,'kg'])
ws.append(['BOQ-2','Metal box DEMO',6,'pcs'])
b=io.BytesIO();wb.save(b);print(base64.b64encode(b.getvalue()).decode())
d=Document();t=d.add_table(rows=4,cols=9)
headers=['رقم الفقرة','رقم الفقرة','وصف الفقرة','الوحدة','الكمية','السعر رقما','السعر كتابة','مبلغ الفقرة رقما','مبلغ الفقرة كتابة']
for idx,label in enumerate(headers): t.cell(0,idx).text=label
t.cell(3,0).text='المجموع';b=io.BytesIO();d.save(b);print(base64.b64encode(b.getvalue()).decode())
`],{encoding:'utf8',timeout:20000});
const missingDeps=fixtures.status!==0;
const [source,template]=(fixtures.stdout||'').trim().split('\n');
async function session(fn){
 const dir=await mkdtemp(path.join(os.tmpdir(),'suhail-studio-tests-'));
 const studio=createStudioServer({workspace:dir});
 const r=await studio.start(),url=`http://127.0.0.1:${r.port}`;
 const call=async(route,method='GET',body=null,{token=studio.token,origin=url,host}={})=>{
  const headers={'x-suhail-local-token':token};
  if(method!=='GET')headers.origin=origin;
  if(body!==null)headers['content-type']='application/json';
  if(host)headers.host=host;
  const res=await fetch(url+route,{method,headers,...(body!==null?{body:JSON.stringify(body)}:{})});
  let data=null;
  if(res.headers.get('content-type')?.includes('application/json'))data=await res.json();
  return {status:res.status,data,response:res};
 };
 try{await fn({call,url,studio});}
 finally{await studio.close();await rm(dir,{recursive:true,force:true});}
}
function body(){
 const input=inMemory();input.source_files=[{ref:'DOC-01',path:'source.xlsx'}];
 return {input,files:[{name:'source.xlsx',base64:source}],template,form_type:'works_boq',pricing:null};
}
async function poll(call,id){
 for(let i=0;i<60;i++){
  const item=(await call('/api/reviews/'+id)).data;
  if(['completed','refused'].includes(item.state))return item;
  await new Promise(resolve=>setTimeout(resolve,150));
 }
 throw new Error('TIMEOUT');
}
test('local studio rejects unauthenticated and cross-site writes',async()=>{
 await session(async({call,url})=>{
  assert.equal((await call('/api/reviews','GET',null,{token:'wrong'})).status,401);
  assert.equal((await call('/api/reviews','POST',{}, {origin:'https://evil.invalid'})).status,403);
  const hostStatus=await new Promise((resolve,reject)=>{
   const req=httpRequest(url+'/api/reviews',{headers:{Host:'spoof.invalid',
     'X-Suhail-Local-Token':'a'.repeat(64)}},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});
   req.on('error',reject);req.end();
  });
  assert.equal(hostStatus,403);
 });
});
test('local studio rejects traversal, mismatched and forged sources before processing',{skip:missingDeps},async()=>{
 await session(async({call})=>{
  const attempt=body();attempt.input.source_files[0].path='../unsafe.xlsx';
  assert.equal((await call('/api/reviews','POST',attempt)).status,400);
  const wrong=body();wrong.files[0].name='wrong.xlsx';
  assert.equal((await call('/api/reviews','POST',wrong)).status,400);
  const forged=body();forged.input.source_files[0].expected_sha256='0'.repeat(64);
  assert.equal((await call('/api/reviews','POST',forged)).status,400);
  const fake=body();fake.template='YmFk';
  assert.equal((await call('/api/reviews','POST',fake)).status,400);
 });
});
test('local studio completes verified real DOCX review and serves only approved draft artifacts',{skip:missingDeps},async()=>{
 await session(async({call})=>{
  const started=await call('/api/reviews','POST',body());
  assert.equal(started.status,202);
  const result=await poll(call,started.data.id);
  assert.equal(result.state,'completed',result.error);
  assert.equal(result.summary.result,'word_draft_created_requires_human_review');
  assert.equal(result.summary.matched_boq_rows,2);
  assert.equal(result.summary.printed,false);
  assert.ok(result.files.includes('PART4_PRICE_PROPOSAL_DRAFT.docx'));
  const word=await call(`/api/reviews/${result.id}/files/PART4_PRICE_PROPOSAL_DRAFT.docx`);
  assert.equal(word.status,200);
  assert.equal(word.response.headers.get('content-type'),'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.match(word.response.headers.get('x-suhail-sha256'),/^[0-9a-f]{64}$/);
  const internal=await call(`/api/reviews/${result.id}/files/INPUT.json`);
  assert.equal(internal.status,404);
  const deleted=await call('/api/reviews/'+result.id,'DELETE');
  assert.equal(deleted.status,200);
  assert.equal((await call('/api/reviews/'+result.id)).status,404);
 });
});
test('local studio refuses altered price schedule before creating a job',{skip:missingDeps},async()=>{
 await session(async({call})=>{
  const invalid=body();invalid.pricing={kind:'suhail_proposed_bid_prices',schema_version:1,
   tender_id:invalid.input.tender.id,company_id:'FOREIGN_COMPANY',currency:'IQD',items:[]};
  assert.equal((await call('/api/reviews','POST',invalid)).status,400);
 });
});
