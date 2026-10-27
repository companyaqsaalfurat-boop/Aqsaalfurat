import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import {mkdtemp,rm,readFile,readdir,writeFile,chmod} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {request as httpRequest} from 'node:http';
import {createStudioServer} from '../bot/local-studio/server.mjs';
import {buildTenderHandoff} from '../bot/cloudflare/suhail-app/src/review-handoff.mjs';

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
const [source,template]=(fixtures.stdout||'').trim().split(/\r?\n/);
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
 try{await fn({call,url,studio,dir});}
 finally{await studio.close();await rm(dir,{recursive:true,force:true});}
}
function body(){
 const input=inMemory();input.source_files=[{ref:'DOC-01',path:'source.xlsx'}];
 return {input,files:[{name:'source.xlsx',base64:source}],template,form_type:'works_boq',pricing:null};
}
async function poll(call,id){
 for(let i=0;i<150;i++){
  const item=(await call('/api/reviews/'+id)).data;
  if(['completed','refused','cancelled'].includes(item.state))return item;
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


test('local studio emits verifiable receipt and blocks changed output after completion',{skip:missingDeps},async()=>{
 await session(async({call,dir})=>{
  const started=await call('/api/reviews','POST',body());
  assert.equal(started.status,202);
  const result=await poll(call,started.data.id);
  assert.equal(result.state,'completed',result.error);
  assert.ok(result.events.some(x=>x.phase==='running_offline_pipeline'));
  assert.ok(result.events.some(x=>x.phase==='verifying_artifacts'));
  assert.equal((await call(`/api/reviews/${result.id}/verify`)).data.verified,true);
  const receipt=await call(`/api/reviews/${result.id}/files/EVIDENCE_RECEIPT_REVIEW_ONLY.json`);
  assert.equal(receipt.status,200);
  // The receipt is from the completed run and describes actual source/artifact hashes.
  const data=receipt.data;
  assert.equal(data.review_id,result.id);
  assert.equal(data.review_only,true);
  assert.equal(data.approved,false);
  assert.equal(data.printed,false);
  assert.equal(data.sources[0].name,'source.xlsx');
  assert.match(data.sources[0].sha256,/^[a-f0-9]{64}$/);
  assert.ok(data.artifacts.some(x=>x.name==='PART4_PRICE_PROPOSAL_DRAFT.docx'));
  const run=(await readdir(dir)).find(x=>x.startsWith('run-'));
  assert.ok(run);
  await writeFile(path.join(dir,run,'review','PART4_PRICE_PROPOSAL_DRAFT.docx'),'tampered');
  const verify=await call(`/api/reviews/${result.id}/verify`);
  assert.equal(verify.data.verified,false);
  assert.deepEqual(verify.data.altered,['PART4_PRICE_PROPOSAL_DRAFT.docx']);
  assert.equal((await call(`/api/reviews/${result.id}/files/PART4_PRICE_PROPOSAL_DRAFT.docx`)).status,409);
  assert.equal((await call('/api/reviews/'+result.id,'DELETE')).status,200);
 });
});
test('local studio cancellation is authorized, idempotently refuses repeat, and never exposes partial results',{skip:missingDeps},async()=>{
 await session(async({call})=>{
  const started=await call('/api/reviews','POST',body());
  assert.equal(started.status,202);
  const id=started.data.id;
  const cancelling=await call(`/api/reviews/${id}/cancel`,'POST');
  assert.equal(cancelling.status,202);
  assert.equal(cancelling.data.state,'cancelling');
  // Cancelling can finish before the next HTTP request; either way no second cancel is allowed.
  assert.equal((await call(`/api/reviews/${id}/cancel`,'POST')).status,409);
  const outcome=await poll(call,id);
  assert.equal(outcome.state,'cancelled');
  assert.equal(outcome.error,'REVIEW_CANCELLED');
  assert.deepEqual(outcome.files,[]);
  assert.equal((await call(`/api/reviews/${id}/files/PART4_PRICE_PROPOSAL_DRAFT.docx`)).status,404);
  assert.equal((await call('/api/reviews/'+id,'DELETE')).status,200);
  assert.equal((await call(`/api/reviews/${id}/verify`)).status,404);
 });
});
test('local studio requires token and local origin for cancellation',{skip:missingDeps},async()=>{
 await session(async({call,url})=>{
  const started=await call('/api/reviews','POST',body());
  const id=started.data.id;
  assert.equal((await call(`/api/reviews/${id}/cancel`,'POST',null,{token:'bad'})).status,401);
  assert.equal((await call(`/api/reviews/${id}/cancel`,'POST',null,{origin:'https://unsafe.invalid'})).status,403);
  // Cancel and join task before shutting down the session.
  const cancelled=await call(`/api/reviews/${id}/cancel`,'POST');
  assert.equal(cancelled.status,202);
  assert.equal((await poll(call,id)).state,'cancelled');
 });
});

test('cancelling an already running Python process stops it before exposing results',
 {skip:missingDeps||process.platform==='win32'},async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'suhail-cancel-test-'));
 const executable=path.join(dir,'slow-python');
 await writeFile(executable,'#!/usr/bin/env python3\nimport time\ntime.sleep(60)\n');
 await chmod(executable,0o700);
 const studio=createStudioServer({workspace:dir,python:executable});
 const {port}=await studio.start(),url=`http://127.0.0.1:${port}`;
 const call=async(route,method='GET',body)=>{
  const response=await fetch(url+route,{
   method,headers:{'x-suhail-local-token':studio.token,
    ...(method!=='GET'?{origin:url}:{}),
    ...(body?{'content-type':'application/json'}:{})},
   ...(body?{body:JSON.stringify(body)}:{})
  });
  return {status:response.status,data:await response.json()};
 };
 try{
  const started=await call('/api/reviews','POST',body());
  assert.equal(started.status,202);
  let active;
  for(let i=0;i<100;i++){
   active=(await call('/api/reviews/'+started.data.id)).data;
   if(active.phase==='running_offline_pipeline')break;
   await new Promise(resolve=>setTimeout(resolve,20));
  }
  assert.equal(active.phase,'running_offline_pipeline');
  const cancelling=await call(`/api/reviews/${started.data.id}/cancel`,'POST');
  assert.equal(cancelling.status,202);
  let result;
  for(let i=0;i<80;i++){
   result=(await call('/api/reviews/'+started.data.id)).data;
   if(result.state==='cancelled')break;
   await new Promise(resolve=>setTimeout(resolve,30));
  }
  assert.equal(result.state,'cancelled');
  assert.deepEqual(result.files,[]);
  assert.equal((await call(`/api/reviews/${started.data.id}/verify`)).status,404);
 }finally{
  await studio.close();
  await rm(dir,{recursive:true,force:true});
 }
});


test('cloud tender handoff must match local tender and company before acceptance',{skip:missingDeps},async()=>{
 await session(async({call})=>{
  const valid=body();valid.handoff=buildTenderHandoff({
   id:valid.input.tender.id,title:valid.input.tender.title,
   issuer:valid.input.tender.issuer,governorate:valid.input.tender.governorate,
   closing_date:valid.input.tender.deadline,source_name:'fixture',source_url:null
  },valid.input.company.id);
  const wrongTender=structuredClone(valid);wrongTender.handoff.tender.id='SPOOF-9';
  assert.equal((await call('/api/reviews','POST',wrongTender)).data.error,'HANDOFF_CONTEXT_MISMATCH');
  const wrongCompany=structuredClone(valid);wrongCompany.handoff.company_id='OTHER_CO';
  assert.equal((await call('/api/reviews','POST',wrongCompany)).data.error,'HANDOFF_CONTEXT_MISMATCH');
  const official=structuredClone(valid);official.handoff.authority='approved';
  assert.equal((await call('/api/reviews','POST',official)).status,400);
  const started=await call('/api/reviews','POST',valid);
  assert.equal(started.status,202);
  const job=await poll(call,started.data.id);
  assert.equal(job.state,'completed');
  const file=await call('/api/reviews/'+job.id+'/files/EVIDENCE_RECEIPT_REVIEW_ONLY.json');
  assert.equal(file.status,200);
  const receipt=file.data;
  assert.equal(receipt.handoff.context_only,true);
  assert.equal(receipt.handoff.source_authenticity_verified,false);
  assert.match(receipt.handoff.sha256,/^[0-9a-f]{64}$/);
  assert.equal(receipt.handoff.tender_id,valid.input.tender.id);
  assert.equal(receipt.handoff.company_id,valid.input.company.id);
 });
});

test('office pilot readiness is local, authenticated, and does not claim live print readiness',async()=>{
 await session(async({call,url,studio})=>{
  assert.equal((await call('/api/office/preflight','GET',null,{token:'incorrect'})).status,401);
  const cross=await fetch(url+'/api/office/preflight',{headers:{
   origin:'https://evil.invalid','x-suhail-local-token':studio.token
  }});
  assert.equal(cross.status,403);
  const result=await call('/api/office/preflight');
  assert.equal(result.status,200);
  assert.equal(result.data.scope,'local_tools_only');
  assert.equal(typeof result.data.review_ready,'boolean');
  assert.equal(typeof result.data.formatter_ready,'boolean');
  assert.equal(typeof result.data.pdf_preview_available,'boolean');
  assert.doesNotMatch(JSON.stringify(result.data),/approved.*true|printed.*true/);
 });
});
test('office pilot formats a verified tender draft in one step and refuses forged requests',{skip:missingDeps},async()=>{
 await session(async({call,dir})=>{
  const started=await call('/api/reviews','POST',body());
  assert.equal(started.status,202);
  const pending=await call(`/api/reviews/${started.data.id}/format`,'POST',{recipe_id:'aqsa-letter-clear-v1'});
  assert.equal(pending.status,404); // completed results, never an in-progress output
  const job=await poll(call,started.data.id);
  assert.equal(job.state,'completed',job.error);
  assert.equal((await call(`/api/reviews/${job.id}/format`,'POST',{recipe_id:'wrong'})).status,422);
  assert.equal((await call(`/api/reviews/${job.id}/format`,'POST',{settings:{font:'Arial'}})).status,422);
  assert.equal((await call(`/api/reviews/${job.id}/format`,'POST',{recipe_id:'aqsa-letter-clear-v1'},
    {origin:'https://not-the-studio.invalid'})).status,403);
  const original=await call(`/api/reviews/${job.id}/files/PART4_PRICE_PROPOSAL_DRAFT.docx`);
  assert.equal(original.status,200);
  const firstHash=original.response.headers.get('x-suhail-sha256');
  const output=await call(`/api/reviews/${job.id}/format`,'POST',{recipe_id:'aqsa-letter-clear-v1'});
  assert.equal(output.status,200,JSON.stringify(output.data));
  assert.equal(output.data.success,true);
  assert.equal(output.data.review_only,true);
  assert.equal(output.data.approved,false);
  assert.equal(output.data.printed,false);
  assert.equal(output.data.submitted,false);
  assert.equal(output.data.ai_calls,0);
  assert.equal(output.data.source_sha256,firstHash);
  const formatted=output.data.files.find(f=>f.name.endsWith('.docx'));
  assert.ok(formatted);
  assert.equal(Buffer.from(formatted.base64,'base64').subarray(0,2).toString(),'PK');
  assert.equal((await call(`/api/reviews/${job.id}/files/PART4_PRICE_PROPOSAL_DRAFT.docx`)).response.headers.get('x-suhail-sha256'),firstHash);
  const idx=JSON.parse(await readFile(path.join(dir,'.suhail-studio-review-index-v1.json'),'utf8'));
  const runDir=idx.entries.find(x=>x.id===job.id).dir;
  const draft=path.join(dir,runDir,'review','PART4_PRICE_PROPOSAL_DRAFT.docx');
  await writeFile(draft,Buffer.from('modified after receipt'));
  const refused=await call(`/api/reviews/${job.id}/format`,'POST',{recipe_id:'aqsa-letter-clear-v1'});
  assert.equal(refused.status,409);
  assert.equal(refused.data.error,'ARTIFACT_INTEGRITY_FAILED');
 });
});

test('office pilot fails closed on missing local Python without claiming readiness',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'suhail-office-preflight-'));
 const studio=createStudioServer({workspace:dir,python:'__suhail_missing_python__'});
 try{
  const {port}=await studio.start();
  const res=await fetch(`http://127.0.0.1:${port}/api/office/preflight`,{
   headers:{'x-suhail-local-token':studio.token}
  });
  assert.equal(res.status,200);
  const data=await res.json();
  assert.equal(data.available,false);
  assert.equal(data.review_ready,false);
  assert.equal(data.formatter_ready,false);
  assert.equal(data.pdf_preview_available,false);
 }finally{await studio.close();await rm(dir,{recursive:true,force:true});}
});
