import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {createStudioServer} from '../bot/local-studio/server.mjs';

const fixture=JSON.parse(await readFile(new URL('../examples/suhail_tender_compiler_DEMO_ONLY.json',import.meta.url)));
const generated=spawnSync('python',['-c',`
import io,base64
from openpyxl import Workbook
from docx import Document
w=Workbook();s=w.active;s.append(['رقم البند','المادة','الكمية','الوحدة'])
s.append(['BOQ-1','Copper cable DEMO 10 mm2',12.5,'kg'])
s.append(['BOQ-2','Metal box DEMO',6,'pcs'])
b=io.BytesIO();w.save(b);print(base64.b64encode(b.getvalue()).decode())
d=Document();t=d.add_table(rows=4,cols=9)
headers=['رقم الفقرة','رقم الفقرة','وصف الفقرة','الوحدة','الكمية','السعر رقما','السعر كتابة','مبلغ الفقرة رقما','مبلغ الفقرة كتابة']
for i,c in enumerate(headers):t.cell(0,i).text=c
t.cell(3,0).text='المجموع'
b=io.BytesIO();d.save(b);print(base64.b64encode(b.getvalue()).decode())
`],{encoding:'utf8',timeout:25000});
const [xlsx,template]=(generated.stdout||'').trim().split(/\r?\n/);
test('R18: actual local review exports clause provenance and independent audit without authorizing submission',{skip:generated.status!==0,timeout:80000},async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'suhail-r18-studio-'));
 const service=createStudioServer({workspace:root});
 try{
  const {port}=await service.start(),origin=`http://127.0.0.1:${port}`;
  const req=async(p,method='GET',data=null,authorization=service.token)=>{
   const res=await fetch(origin+p,{method,headers:{'x-suhail-local-token':authorization,
    ...(method!=='GET'?{'origin':origin}:{}) ,...(data?{'content-type':'application/json'}:{})},
    ...(data?{body:JSON.stringify(data)}:{})});
   return {status:res.status,data:res.headers.get('content-type')?.includes('json')?await res.json():null,res};
  };
  const input=structuredClone(fixture);
  input.source_files=[{ref:'DOC01',path:'boq.xlsx'}];
  const started=await req('/api/reviews','POST',{
   input,files:[{name:'boq.xlsx',base64:xlsx}],template,form_type:'works_boq',pricing:null
  });
  assert.equal(started.status,202,JSON.stringify(started.data));
  let record;
  for(let i=0;i<170;i++){
   record=(await req('/api/reviews/'+started.data.id)).data;
   if(['completed','refused'].includes(record.state)) break;
   await new Promise(done=>setTimeout(done,180));
  }
  assert.equal(record.state,'completed',JSON.stringify(record));
  assert.ok(record.files.includes('TENDER_REQUIREMENTS_REVIEW_ONLY.json'));
  assert.ok(record.files.includes('TENDER_INDEPENDENT_AUDIT_REVIEW_ONLY.json'));
  assert.equal(record.summary.requirements_review.human_entry_decision_required,true);
  const evidence=await req(`/api/reviews/${record.id}/files/TENDER_REQUIREMENTS_REVIEW_ONLY.json`);
  assert.equal(evidence.status,200);
  assert.equal(evidence.data.kind,'suhail_tender_requirements_review_only');
  assert.equal(evidence.data.may_submit,false);
  assert.equal(evidence.data.source_authenticity_verified,false);
  const audit=await req(`/api/reviews/${record.id}/files/TENDER_INDEPENDENT_AUDIT_REVIEW_ONLY.json`);
  assert.equal(audit.status,200);
  assert.equal(audit.data.kind,'suhail_independent_tender_review_only');
  assert.equal(audit.data.status,'human_review_required',JSON.stringify(audit.data.issues));
  assert.equal(audit.data.may_print,false);
  assert.equal((await req(`/api/reviews/${record.id}/files/TENDER_INDEPENDENT_AUDIT_REVIEW_ONLY.json`,'GET',null,'bad')).status,401);
 }finally{await service.close();await rm(root,{recursive:true,force:true});}
});
