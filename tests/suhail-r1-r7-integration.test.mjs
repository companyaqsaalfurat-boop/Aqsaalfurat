import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {mkdtemp,rm,readFile,readdir,writeFile} from 'node:fs/promises';
import {createStudioServer} from '../bot/local-studio/server.mjs';
import {voiceReadIntent,localStatusSentence} from '../bot/local-studio/voice-readonly.mjs';

test('R6 voice remains strictly read-only and status reflects real job states',()=>{
 assert.equal(voiceReadIntent('سهيل وين وصلت المراجعة؟'),'status');
 assert.equal(voiceReadIntent('شوفلي النتائج'),'results');
 assert.equal(voiceReadIntent('اطبع النتائج'), 'unsafe');
 assert.equal(voiceReadIntent('الغي المراجعة'), 'unsafe');
 assert.equal(voiceReadIntent('قدم المناقصة'), 'unsafe');
 assert.equal(voiceReadIntent('وافق على التسعير'), 'unsafe');
 assert.equal(voiceReadIntent(''), 'unknown');
 assert.match(localStatusSentence([{state:'completed'}]),/مراجعتك البشرية/);
 assert.match(localStatusSentence([{state:'refused'}]),/رفض/);
 assert.match(localStatusSentence([]),/ماكو/);
});

const fixture=JSON.parse(await readFile(new URL('../examples/suhail_tender_compiler_DEMO_ONLY.json',import.meta.url),'utf8'));
const python=spawnSync(process.env.SUHAIL_PYTHON_EXE||(process.platform==='win32'?'python':'python3'),['-c',`
import io,base64
from openpyxl import Workbook
from docx import Document
wb=Workbook();ws=wb.active
ws.append(['رقم البند','المادة','الكمية','الوحدة'])
ws.append(['BOQ-1','Copper cable DEMO 10 mm2',12.5,'kg'])
ws.append(['BOQ-2','Metal box DEMO',6,'pcs'])
b=io.BytesIO();wb.save(b);print(base64.b64encode(b.getvalue()).decode())
d=Document();t=d.add_table(rows=4,cols=9)
headers=['رقم الفقرة','رقم الفقرة','وصف الفقرة','الوحدة','الكمية','السعر رقما','السعر كتابة','مبلغ الفقرة رقما','مبلغ الفقرة كتابة']
for n,label in enumerate(headers):t.cell(0,n).text=label
t.cell(3,0).text='المجموع'
b=io.BytesIO();d.save(b);print(base64.b64encode(b.getvalue()).decode())
`],{encoding:'utf8',timeout:30000});
const [source,template]=python.stdout?.trim().split(/\r?\n/)??[];
function payload(){
 const input=structuredClone(fixture);
 input.source_files=[{ref:'DOC-01',path:'source.xlsx'}];
 return {input,files:[{name:'source.xlsx',base64:source}],template,form_type:'works_boq',pricing:null};
}
const KEY='12345678-1234-4567-9abc-123456789abc';
async function exercise(fn){
 const dir=await mkdtemp(path.join(os.tmpdir(),'suhail-r1r7-'));
 const studio=createStudioServer({workspace:dir});
 const started=await studio.start();
 const url='http://127.0.0.1:'+started.port;
 const call=async(route,method='GET',body=null,key=null)=>{
  const headers={'x-suhail-local-token':studio.token};
  if(method!=='GET')headers.origin=url;
  if(body!==null)headers['content-type']='application/json';
  if(key)headers['x-suhail-request-id']=key;
  const response=await fetch(url+route,{method,headers,
   ...(body!==null?{body:JSON.stringify(body)}:{})});
  return {status:response.status,data:response.headers.get('content-type')?.includes('application/json')?
    await response.json():await response.text(),response};
 };
 try{await fn({call,dir});}
 finally{await studio.close();await rm(dir,{recursive:true,force:true});}
}
async function finish(call,id){
 for(let i=0;i<90;i++){
  const result=(await call('/api/reviews/'+id)).data;
  if(['completed','refused','cancelled'].includes(result.state))return result;
  await new Promise(resolve=>setTimeout(resolve,125));
 }
 throw Error('JOB_NOT_FINISHED');
}

test('R4/R5/R7 duplicate requests never spawn another review; manifest verified and non-authorizing',
 {skip:python.status!==0},async()=>{
 await exercise(async({call,dir})=>{
  const body=payload();
  const bad=await call('/api/reviews','POST',body,'invalid-key');
  assert.equal(bad.status,400);
  const first=await call('/api/reviews','POST',body,KEY);
  assert.equal(first.status,202);
  assert.equal(first.data.replayed,false);
  const duplicate=await call('/api/reviews','POST',body,KEY);
  assert.equal(duplicate.status,200);
  assert.equal(duplicate.data.id,first.data.id);
  assert.equal(duplicate.data.replayed,true);
  const changed=structuredClone(body);
  changed.input.tender.title='different title';
  const conflict=await call('/api/reviews','POST',changed,KEY);
  assert.equal(conflict.status,409);
  assert.equal(conflict.data.error,'REQUEST_ID_CONFLICT');
  assert.equal((await call('/api/reviews')).data.items.length,1);
  const job=await finish(call,first.data.id);
  assert.equal(job.state,'completed',job.error);
  assert.equal(job.request_id,KEY);
  const manifest=await call('/api/reviews/'+job.id+'/manifest');
  assert.equal(manifest.status,200);
  assert.equal(manifest.data.schema,'suhail_review_workflow_manifest_v1');
  assert.equal(manifest.data.remote_execution_allowed,false);
  assert.equal(manifest.data.submitted,false);
  assert.equal(manifest.data.approved,false);
  assert.match(manifest.data.request_sha256,/^[a-f0-9]{64}$/);
  assert.match(manifest.data.evidence_receipt_sha256,/^[a-f0-9]{64}$/);
  const receipt=await call('/api/reviews/'+job.id+'/files/EVIDENCE_RECEIPT_REVIEW_ONLY.json');
  assert.equal(receipt.data.request_id,KEY);
  assert.equal(receipt.data.request_sha256,manifest.data.request_sha256);
  const files=await readdir(dir),run=files.find(x=>x.startsWith('run-'));
  assert.ok(run);
  await writeFile(path.join(dir,run,'review','PART4_PRICE_PROPOSAL_DRAFT.docx'),'tampered');
  assert.equal((await call('/api/reviews/'+job.id+'/manifest')).status,409);
  assert.equal((await call('/api/reviews/'+job.id,'DELETE')).status,200);
  assert.equal((await call('/api/reviews/'+job.id+'/manifest')).status,404);
  // Once deleted, reuse of the former key creates a *new*, explicitly requested review.
  const again=await call('/api/reviews','POST',body,KEY);
  assert.equal(again.status,202);
  assert.notEqual(again.data.id,job.id);
 });
});

test('R6 read-only voice module is actually served from loopback with no token leakage',async()=>{
 await exercise(async({call})=>{
  const response=await call('/voice-readonly.mjs');
  assert.equal(response.status,200);
  assert.match(response.data,/export function voiceReadIntent/);
  assert.doesNotMatch(response.data,/[a-f0-9]{64}/);
 });
});


test('independent regression: reordered JSON is replayed and cancellation scrubs partial inputs',async()=>{
 await exercise(async({call,dir})=>{
  const key='bbbb1111-2222-4333-8444-555566667777';
  // A minimal PK-shaped template is enough to exercise server acceptance;
  // cancel before any document processing could produce a deliverable.
  const b={input:{tender:{id:'T-PRIVATE'},company:{id:'C-PRIVATE'},
    source_files:[]},files:[],template:Buffer.from('PKab').toString('base64'),
    form_type:'works_boq',pricing:null};
  const first=await call('/api/reviews','POST',b,key);
  assert.equal(first.status,202);
  const permuted={pricing:null,form_type:'works_boq',template:b.template,
    files:[],input:{source_files:[],company:{id:'C-PRIVATE'},
      tender:{id:'T-PRIVATE'}}};
  const retry=await call('/api/reviews','POST',permuted,key);
  assert.equal(retry.status,200,'semantically identical JSON must replay');
  assert.equal(retry.data.replayed,true);
  assert.equal(retry.data.id,first.data.id);
  let inputWritten=false;
  for(let attempt=0;attempt<80;attempt++){
   for(const folder of (await readdir(dir)).filter(x=>x.startsWith('run-'))){
    const staged=await readdir(path.join(dir,folder,'in')).catch(()=>[]);
    if(staged.includes('INPUT.json'))inputWritten=true;
   }
   if(inputWritten)break;
   await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.equal(inputWritten,true,'verify sensitive input was actually staged before cancellation');
  const cancel=await call('/api/reviews/'+first.data.id+'/cancel','POST');
  assert.equal(cancel.status,202);
  let result;
  for(let i=0;i<100;i++){
   result=(await call('/api/reviews/'+first.data.id)).data;
   if(['cancelled','refused','completed'].includes(result.state))break;
   await new Promise(resolve=>setTimeout(resolve,50));
  }
  assert.equal(result.state,'cancelled');
  assert.equal((await readdir(dir)).filter(x=>x.startsWith('run-')).length,0,
    'partial confidential source files must not survive cancellation');
 });
});
