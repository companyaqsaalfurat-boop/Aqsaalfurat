import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {createStudioServer} from '../bot/local-studio/server.mjs';

const setup=spawnSync('python',['-c',`
import io, base64
from docx import Document
from docx.shared import Pt
import fitz
d=Document()
r=d.add_paragraph('الى / المدير العام تحية طيبة :- نرجو مراجعة الكتاب').add_run()
d.paragraphs[0].runs[0].font.size=Pt(8)
b=io.BytesIO();d.save(b);print(base64.b64encode(b.getvalue()).decode())
p=fitz.open();page=p.new_page(width=595,height=842)
page.insert_text((190,220),'This is a tiny PDF letter heading',fontsize=7)
page.insert_text((190,245),'Paragraph 2 remains identical.',fontsize=7)
print(base64.b64encode(p.tobytes()).decode())
`],{encoding:'utf8',timeout:15000});
const available=setup.status===0;
const [word,pdf]=(setup.stdout||'').trim().split(/\r?\n/);
const settings={font:'DejaVu Sans',size:18,spacing:1.35,break_colon:true};
async function studioSession(fn){
 const dir=await mkdtemp(path.join(os.tmpdir(),'suhail-document-format-test-'));
 const studio=createStudioServer({workspace:dir});
 try{
  const {port,token}=await studio.start();
  const origin=`http://127.0.0.1:${port}`;
  const post=async(payload,{auth=token,from=origin}={})=>{
   const res=await fetch(origin+'/api/documents/format',{method:'POST',
     headers:{'x-suhail-local-token':auth,origin:from,'content-type':'application/json'},
     body:JSON.stringify(payload)});
   return {status:res.status,data:await res.json()};
  };
  await fn(post);
 }finally{await studio.close();await rm(dir,{recursive:true,force:true});}
}
test('local formatter rejects anonymous, cross-site, or disguised files',{skip:!available},async()=>{
 await studioSession(async(post)=>{
  const payload={name:'letter.docx',base64:word,settings};
  assert.equal((await post(payload,{auth:'x'})).status,401);
  assert.equal((await post(payload,{from:'https://invalid.example'})).status,403);
  assert.equal((await post({...payload,name:'../../../letter.docx'})).status,400);
  assert.equal((await post({...payload,name:'letter.pdf'})).status,400);
  assert.equal((await post({...payload,settings:{...settings,size:200}})).status,400);
 });
});
test('local DOCX formatting enlarges text and breaks colon, uses zero AI calls',{skip:!available,timeout:120000},async()=>{
 await studioSession(async(post)=>{
  const response=await post({name:'letter.docx',base64:word,settings});
  assert.equal(response.status,200,response.data.error);
  assert.equal(response.data.ai_calls,0);
  assert.ok(response.data.files.find(f=>f.name.endsWith('.docx')));
  assert.ok(response.data.counts.line_breaks_added>=1);
  const output=response.data.files.find(f=>f.name.endsWith('.docx'));
  const check=spawnSync('python',['-c',`
import sys,io,base64
from docx import Document
d=Document(io.BytesIO(base64.b64decode(sys.stdin.read())))
p=d.paragraphs[0]
assert ':-\\n' in p.text,p.text
assert p.runs[0].font.size.pt>=18
assert 'المدير' in p.text
print('OK')
`],{input:output.base64,encoding:'utf8',timeout:10000});
  assert.equal(check.status,0,check.stderr);
 });
});
test('PDF layout magnification preserves original text and no API calls',{skip:!available,timeout:120000},async()=>{
 await studioSession(async(post)=>{
  const response=await post({name:'letter.pdf',base64:pdf,settings});
  assert.equal(response.status,200,response.data.error);
  assert.equal(response.data.ai_calls,0);
  assert.equal(response.data.files.length,1);
  assert.equal(response.data.files[0].name,'SUHAIL_ENLARGED_LAYOUT.pdf');
  assert.ok(response.data.counts.scale_factors[0]>1.1);
  const output=response.data.files[0];
  const check=spawnSync('python',['-c',`
import sys,base64,fitz
b=base64.b64decode(sys.stdin.read());p=fitz.open(stream=b,filetype='pdf')
assert p.page_count==1
text=p[0].get_text()
assert 'tiny PDF letter heading' in text,text
assert 'Paragraph 2 remains identical.' in text,text
print('OK')
`],{input:output.base64,encoding:'utf8',timeout:10000});
  assert.equal(check.status,0,check.stderr);
 });
});
