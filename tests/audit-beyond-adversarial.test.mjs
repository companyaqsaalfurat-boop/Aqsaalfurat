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
const hasPdfDependency=spawnSync('python',['-c','import fitz'],{encoding:'utf8',timeout:12000}).status===0;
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

test('ADVERSARIAL overlapping slow-body POST requests enforce single job',{skip:missingDeps},async()=>{
 await session(async({url,studio,call})=>{
  const payload=JSON.stringify(body()),dest=new URL(url);
  const make=()=>new Promise((resolve,reject)=>{
    const req=httpRequest({hostname:dest.hostname,port:Number(dest.port),path:'/api/reviews',method:'POST',
      headers:{'content-type':'application/json','content-length':Buffer.byteLength(payload),
        'origin':url,'x-suhail-local-token':studio.token}},res=>{
      res.resume();res.on('end',()=>resolve(res.statusCode));
    });
    req.on('error',reject);req.flushHeaders();
    setTimeout(()=>req.end(payload),250);
  });
  const statuses=await Promise.all([make(),make()]);
  console.log('AUDIT_SLOW_RACE',statuses);
  assert.deepEqual(statuses.sort(),[202,429]);
  const items=(await call('/api/reviews')).data.items;
  for(const job of items){
   if(job.state==='running'||job.state==='queued')await poll(call,job.id);
  }
 });
});
test('ADVERSARIAL reserved Windows device filename must be rejected',{skip:missingDeps},async()=>{
 await session(async({call})=>{
  const b=body();b.input.source_files[0].path='COM2.xlsx';b.files[0].name='COM2.xlsx';
  const response=await call('/api/reviews','POST',b);
  console.log('AUDIT_WINDOWS_DEVICE',response.status);
  assert.equal(response.status,400);
 });
});

test('ADVERSARIAL page navigation must preserve token in URL fragment',async()=>{
 const html=await readFile(new URL('../bot/local-studio/index.html',import.meta.url),'utf8');
 const js=await readFile(new URL('../bot/local-studio/studio.js',import.meta.url),'utf8');
 assert.match(html,/href="#review"/);
 assert.match(html,/href="#runs"/);
 // Without preventing native anchor navigation, clicking either link
 // replaces '#token=...' and refreshing invalidates the current session.
 assert.match(js,/sidebar\s+a\[href\^="#"/);
 assert.match(js,/event\.preventDefault\(\)/);
});

test('ADVERSARIAL PDF with no machine-readable BOQ must not create a Word tender',{skip:missingDeps ? 'Python Word/Excel dependencies unavailable' : !hasPdfDependency ? 'PyMuPDF unavailable' : false},async()=>{
 const sample=spawnSync('python',['-c',[
 'import fitz,base64',
 'doc=fitz.open();p=doc.new_page();p.insert_text((70,70),"Synthetic PDF evidence only")',
 'print(base64.b64encode(doc.tobytes()).decode())'
 ].join(';')],{encoding:'utf8',timeout:12000});
 assert.equal(sample.status,0);
 await session(async({call})=>{
  const b=body();
  b.input.source_files[0].path='SOURCE_ONLY.pdf';
  b.files=[{name:'SOURCE_ONLY.pdf',base64:sample.stdout.trim()}];
  const started=await call('/api/reviews','POST',b);
  assert.equal(started.status,202);
  const job=await poll(call,started.data.id);
  console.log('AUDIT_PDF_ONLY',job.state,job.summary?.result);
  assert.equal(job.state,'completed');
  assert.equal(job.files.includes('PART4_PRICE_PROPOSAL_DRAFT.docx'),false);
  assert.notEqual(job.summary?.result,'word_draft_created_requires_human_review');
 });
});
