import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp,rm,readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {createStudioServer} from '../bot/local-studio/server.mjs';

// Entirely local synthetic data; no real company documents or Cloudflare access.
const fixture=JSON.parse(await readFile(new URL('../examples/suhail_tender_compiler_DEMO_ONLY.json',import.meta.url),'utf8'));
const result=spawnSync('python',['-c',`
import io,base64
from openpyxl import Workbook
from docx import Document
wb=Workbook();ws=wb.active;ws.append(['رقم البند','المادة','الكمية','الوحدة'])
ws.append(['B-001','Demo cable',5,'pcs']);ws.append(['B-002','Demo box',6,'pcs'])
b=io.BytesIO();wb.save(b);print(base64.b64encode(b.getvalue()).decode())
d=Document();t=d.add_table(rows=4,cols=9)
headers=['رقم الفقرة','رقم الفقرة','وصف الفقرة','الوحدة','الكمية','السعر رقما','السعر كتابة','مبلغ الفقرة رقما','مبلغ الفقرة كتابة']
for i,header in enumerate(headers):t.cell(0,i).text=header
t.cell(3,0).text='المجموع'
b=io.BytesIO();d.save(b);print(base64.b64encode(b.getvalue()).decode())
`],{encoding:'utf8',timeout:20000});
const [xlsx,docx]=(result.stdout||'').trim().split(/\r?\n/);
const ready=result.status===0&&!!xlsx&&!!docx;
const KEY='aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

function body(){
 const input=structuredClone(fixture);
 input.source_files=[{ref:'DOC-DEMO',path:'source.xlsx'}];
 return {input,files:[{name:'source.xlsx',base64:xlsx}],template:docx,form_type:'works_boq',pricing:null};
}
async function temp(fn){
 const dir=await mkdtemp(path.join(os.tmpdir(),'suhail-recovery-test-'));
 try{await fn(dir);}finally{await rm(dir,{recursive:true,force:true});}
}
async function attach(studio){
 const {port}=await studio.start(),url=`http://127.0.0.1:${port}`;
 const call=async(route,method='GET',payload=null,key=null)=>{
  const headers={'x-suhail-local-token':studio.token};
  if(method!=='GET')headers.origin=url;
  if(payload!==null)headers['content-type']='application/json';
  if(key)headers['x-suhail-request-id']=key;
  const r=await fetch(url+route,{method,headers,...(payload!==null?{body:JSON.stringify(payload)}:{})});
  const data=r.headers.get('content-type')?.includes('application/json')?await r.json():null;
  return {status:r.status,data};
 };
 return call;
}
async function finished(call,id){
 for(let i=0;i<150;i++){
  const response=await call('/api/reviews/'+id);
  if(['completed','refused','cancelled'].includes(response.data?.state))return response.data;
  await new Promise(resolve=>setTimeout(resolve,100));
 }
 throw Error('SYNTHETIC_JOB_TIMEOUT');
}

test('finished review and same request are restorable after service restart; deletion remains explicit',
 {skip:!ready},async()=>{
 await temp(async(dir)=>{
  const original=createStudioServer({workspace:dir});
  const firstCall=await attach(original);
  let id;
  try{
   const started=await firstCall('/api/reviews','POST',body(),KEY);
   assert.equal(started.status,202);
   id=started.data.id;
   const job=await finished(firstCall,id);
   assert.equal(job.state,'completed',job.error);
  }finally{await original.close();}
  const journal=JSON.parse(await readFile(path.join(dir,'.suhail-studio-review-index-v1.json'),'utf8'));
  assert.equal(journal.schema,'suhail_local_review_index_v1');
  assert.equal(journal.entries[0].state,'completed');
  assert.equal(JSON.stringify(journal).includes(xlsx),false,'do not persist source bytes in index');
  const second=createStudioServer({workspace:dir});
  const call=await attach(second);
  try{
   const restored=await call('/api/reviews/'+id);
   assert.equal(restored.data.state,'completed');
   assert.equal((await call('/api/reviews/'+id+'/verify')).data.verified,true);
   const replay=await call('/api/reviews','POST',body(),KEY);
   assert.equal(replay.status,200);
   assert.equal(replay.data.id,id);
   assert.equal(replay.data.replayed,true);
   const modified=body();modified.input.tender.title='Changed synthetic title';
   assert.equal((await call('/api/reviews','POST',modified,KEY)).status,409);
   const artifact=await call('/api/reviews/'+id+'/files/SUMMARY_REVIEW_ONLY.json');
   assert.equal(artifact.status,200);
   assert.equal((await call('/api/reviews/'+id,'DELETE')).status,200);
  }finally{await second.close();}
  const third=createStudioServer({workspace:dir});
  const lastCall=await attach(third);
  try{
   assert.deepEqual((await lastCall('/api/reviews')).data.items,[]);
   assert.equal((await lastCall('/api/reviews/'+id)).status,404);
  }finally{await third.close();}
 });
});

test('interrupted job scrubs staged inputs on restart and key cannot rerun Python silently',async()=>{
 await temp(async(dir)=>{
  const run='run-ABCD1234';
  await mkdir(path.join(dir,run,'in'),{recursive:true});
  await writeFile(path.join(dir,run,'in','INPUT.json'),'SYNTHETIC_PRIVATE_INPUT');
  const key='cccccccc-dddd-4eee-8fff-111111111111';
  const id=randomUUID(),digest=createHash('sha256').update(JSON.stringify({test:1})).digest('hex');
  await writeFile(path.join(dir,'.suhail-studio-review-index-v1.json'),JSON.stringify({
   schema:'suhail_local_review_index_v1',entries:[{
    id,requestId:key,requestDigest:digest,state:'running',phase:'running_offline_pipeline',
    created:Date.now(),finished:null,error:null,dir:run,files:[],digests:{},
    sizes:{},summary:null,events:[{state:'running',phase:'running_offline_pipeline',at:Date.now()}]
   }]
  }));
  const studio=createStudioServer({workspace:dir});
  const call=await attach(studio);
  try{
   assert.equal((await readdir(dir)).includes(run),false);
   const status=await call('/api/reviews/'+id);
   assert.equal(status.data.state,'refused');
   assert.equal(status.data.error,'REVIEW_INTERRUPTED_RESTART');
   const replay=await call('/api/reviews','POST',{test:1},key);
   assert.equal(replay.status,200);
   assert.equal(replay.data.id,id);
   assert.equal(replay.data.replayed,true);
   assert.equal((await call('/api/reviews/'+id+'/manifest')).status,404);
   assert.equal((await call('/api/reviews/'+id,'DELETE')).status,200);
  }finally{await studio.close();}
 });
});

test('unindexed runs and pre-upgrade completed drafts are preserved for manual review',async()=>{
 await temp(async(dir)=>{
  await mkdir(path.join(dir,'run-UNFINISHED','in'),{recursive:true});
  await writeFile(path.join(dir,'run-UNFINISHED','in','INPUT.json'),'PRIVATE_PARTIAL');
  await mkdir(path.join(dir,'run-LEGACY','review'),{recursive:true});
  await writeFile(path.join(dir,'run-LEGACY','review','SUMMARY_REVIEW_ONLY.json'),'{"result":"word_draft_created_requires_human_review"}');
  await writeFile(path.join(dir,'run-LEGACY','review','PART4_PRICE_PROPOSAL_DRAFT.docx'),'SYNTHETIC_OLD_DRAFT');
  const studio=createStudioServer({workspace:dir});
  await attach(studio);
  try{
   const folders=await readdir(dir);
   assert.equal(folders.includes('run-UNFINISHED'),true);
   assert.equal(folders.includes('run-LEGACY'),true);
   assert.equal(await readFile(path.join(dir,'run-LEGACY','review','PART4_PRICE_PROPOSAL_DRAFT.docx'),'utf8'),'SYNTHETIC_OLD_DRAFT');
  }finally{await studio.close();}
 });
});

test('only one studio may own the same workspace; malformed index fails closed',async()=>{
 await temp(async(dir)=>{
  const a=createStudioServer({workspace:dir});
  await attach(a);
  try{
   const b=createStudioServer({workspace:dir});
   await assert.rejects(()=>b.start(),/STUDIO_WORKSPACE_IN_USE/);
  }finally{await a.close();}
  await writeFile(path.join(dir,'.suhail-studio-review-index-v1.json'),'{broken');
  const c=createStudioServer({workspace:dir});
  await assert.rejects(()=>c.start(),/Unexpected token|JSON/);
  const d=createStudioServer({workspace:dir});
  await assert.rejects(()=>d.start(),/Unexpected token|JSON/);
 });
});

test('tampered output is not recoverable as a completed review after restart',{skip:!ready},async()=>{
 await temp(async(dir)=>{
  const a=createStudioServer({workspace:dir});
  const call=await attach(a);
  let id;
  try{
   const newJob=await call('/api/reviews','POST',body(),KEY);
   assert.equal(newJob.status,202);
   id=newJob.data.id;
   assert.equal((await finished(call,id)).state,'completed');
  }finally{await a.close();}
  const run=(await readdir(dir)).find(name=>name.startsWith('run-'));
  await writeFile(path.join(dir,run,'review','SUMMARY_REVIEW_ONLY.json'),'altered');
  const b=createStudioServer({workspace:dir});
  const after=await attach(b);
  try{
   const recovery=(await after('/api/reviews/'+id)).data;
   assert.equal(recovery.state,'refused');
   assert.equal(recovery.error,'RECOVERY_INTEGRITY_FAILED');
   assert.equal((await after('/api/reviews/'+id+'/files/SUMMARY_REVIEW_ONLY.json')).status,404);
  }finally{await b.close();}
 });
});
