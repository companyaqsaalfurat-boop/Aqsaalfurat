// Phase 3 end to end: a sentence typed on the phone -> rules -> the same office.py request agent.ps1 would run on the
// laptop -> a new Word version. Real python-docx file; LibreOffice only when installed (the PDF check skips otherwise).
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync,readFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseEditCommand} from '../bot/cloudflare/suhail-app/src/doc-edit-core.mjs';
import {validateOperation} from '../bot/cloudflare/aqsa-executor/validation.mjs';
import worker from '../bot/single/worker.js';

const python=process.env.SUHAIL_PYTHON_EXE||(process.platform==='win32'?'python':'python3');
const probe=spawnSync(python,['-c','import docx,lxml,pypdf;print("ok")'],{encoding:'utf8'});
const havePython=probe.status===0&&probe.stdout.trim()==='ok';
const FIXTURE=new URL('./_doc_fixture.py',import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1');
const OFFICE=new URL('../bot/laptop/factory/office.py',import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1');

function laptop(dir,req){
 // exactly what agent.ps1 does: write the request, run office.py, read the last JSON line
 const file=join(dir,'req-'+Math.random().toString(16).slice(2)+'.json');
 writeFileSync(file,JSON.stringify(req));
 const r=spawnSync(python,[OFFICE,file],{encoding:'utf8',env:{...process.env,PYTHONIOENCODING:'utf-8'}});
 const line=r.stdout.split('\n').filter(l=>l.startsWith('{')).at(-1);
 assert.ok(line,'office.py answered: '+r.stderr);
 return JSON.parse(line);
}
const skip=havePython?false:'python-docx/lxml/pypdf not installed';

test('typed sentences edit a real letter on the laptop path, and every change is a new version',{skip},t=>{
 const dir=mkdtempSync(join(tmpdir(),'suhail-edit-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const doc=join(dir,'letter.docx');
 const built=spawnSync(python,['-I',FIXTURE,doc],{encoding:'utf8'});
 assert.equal(built.status,0,built.stderr);
 const total=Number(built.stdout.trim());
 const original=readFileSync(doc);
 let r=laptop(dir,{op:'doc_paras',path:doc,max:400});
 assert.equal(r.ok,true);
 let sha=r.sha256;const boq=r.boq;
 assert.equal(boq.tables[0].grand,total);

 const run=(sentence)=>{
  const p=parseEditCommand(sentence,{boq});
  assert.equal(p?.kind,'ops',sentence);
  const dry=laptop(dir,{op:'doc_edit',path:doc,ops:p.ops,dry:true});
  assert.equal(dry.ok,true,sentence+' '+JSON.stringify(dry));
  const done=laptop(dir,{op:'doc_edit',path:doc,ops:p.ops,expect:sha,request:'req-'+Math.random().toString(16).slice(2,12),note:p.say});
  assert.equal(done.ok,true,JSON.stringify(done));
  assert.deepEqual(done.changes.map(c=>c.after),dry.changes.map(c=>c.after),'what the user confirmed is what was saved');
  sha=done.sha256;return done;
 };
 const a=run('غيّر التاريخ لـ 30/10');
 assert.equal(a.version,1);
 assert.equal(a.changes[0].after,'التاريخ: 30/10/2026');
 const b=run('احذف كلمة المذكورة');
 assert.equal(b.version,2);
 const c=run('غيّر سعر البند 2 الى 13000');
 assert.equal(c.version,3);
 assert.equal(c.boq.tables[0].grand,total+200*500);
 assert.equal(c.boq.tables[0].consistent,true);
 assert.deepEqual(readFileSync(doc),original,'the original file is never touched');

 // a number that contradicts the quantities table is refused with a stable code, nothing is saved
 const bad=laptop(dir,{op:'doc_edit',path:doc,ops:parseEditCommand(`بدّل المبلغ ${total+200*500} الى 9000000`,{boq}).ops,expect:sha,request:'req-badamount1'});
 assert.equal(bad.ok,false);assert.equal(bad.code,'AMOUNT_BOQ_MISMATCH');
 // an old hash is a 409
 const stale=laptop(dir,{op:'doc_edit',path:doc,ops:[{op:'set_date',new:'1/11'}],expect:'b'.repeat(64),request:'req-stale-0001'});
 assert.deepEqual([stale.code,stale.status],['VERSION_CONFLICT',409]);
 // step back
 const back=laptop(dir,{op:'doc_revert',path:doc,expect:sha,request:'req-revert-0001'});
 assert.equal(back.ok,true);assert.equal(back.version,4);
 assert.equal(laptop(dir,{op:'doc_versions',path:doc}).versions.length,5);
});

test('a received PDF: delete a page, rotate, crop and merge never overwrite the original',{skip},t=>{
 const dir=mkdtempSync(join(tmpdir(),'suhail-pdf-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const src=join(dir,'in.pdf');
 const made=spawnSync(python,['-I','-c','import sys\nfrom pypdf import PdfWriter\nw=PdfWriter()\n[w.add_blank_page(width=595,height=842) for _ in range(3)]\nw.write(open(sys.argv[1],"wb"))',src]);
 assert.equal(made.status,0,String(made.stderr));
 const before=readFileSync(src);
 assert.equal(laptop(dir,{op:'pdf_delete_pages',path:src,out:join(dir,'a.pdf'),pages:'2'}).pages,2);
 assert.equal(laptop(dir,{op:'pdf_rotate',path:src,out:join(dir,'b.pdf'),angle:90,pages:'1'}).rotated,1);
 assert.equal(laptop(dir,{op:'pdf_crop',path:src,out:join(dir,'c.pdf'),left:20,right:20,top:0,bottom:0}).cropped,3);
 assert.equal(laptop(dir,{op:'pdf_merge',paths:[src,join(dir,'a.pdf')],out:join(dir,'d.pdf')}).pages,5);
 assert.deepEqual(readFileSync(src),before);
 for(const f of ['a','b','c','d'])assert.ok(existsSync(join(dir,f+'.pdf')));
});

test('the laptop validation accepts the new office ops and still refuses made-up ones',()=>{
 const ok=validateOperation('laptop_command',{op:'office',args:{op:'doc_edit',path:'G:\\a.docx',ops:[{op:'set_date',new:'30/10'}],expect:'a'.repeat(64),request:'req-12345678'}});
 assert.equal(ok.params.args.op,'doc_edit');
 for(const op of ['doc_paras','doc_revert','doc_versions','doc_preview','pdf_delete_pages','pdf_crop'])
  assert.equal(validateOperation('laptop_command',{op:'office',args:{op,path:'G:\\a.docx'}}).params.args.op,op);
 assert.throws(()=>validateOperation('laptop_command',{op:'office',args:{op:'doc_exec',path:'G:\\a.docx'}}),/OPERATION_NOT_SUPPORTED/);
});

test('the edit page: served with a frame-only-blob policy, same-origin scripts, no inline code, no HTML injection',async()=>{
 const env={AQSA_LIVE_ENABLED:'1'};
 const get=p=>worker.fetch(new Request('https://office.test'+p),env,{waitUntil(){}});
 const page=await get('/suhail-app/edit.html');
 assert.equal(page.status,200);
 const csp=page.headers.get('content-security-policy');
 assert.match(csp,/default-src 'none'/);assert.match(csp,/frame-src blob:/);assert.match(csp,/connect-src 'self'(?:;|$)/);assert.doesNotMatch(csp,/unsafe-eval|script-src[^;]*unsafe-inline|https?:\/\/(?!127)/);
 const html=await page.text();
 assert.doesNotMatch(html,/<script(?![^>]*\bsrc=)[^>]*>/i,'no inline script');
 assert.doesNotMatch(html,/\son[a-z]+=/i,'no inline handlers');
 const js=await (await get('/suhail-app/src/doc-edit.mjs')).text();
 assert.equal((await get('/suhail-app/src/doc-edit-core.mjs')).status,200);
 assert.equal((await get('/suhail-app/edit.css')).status,200);
 assert.doesNotMatch(js,/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
 assert.doesNotMatch(js,/localStorage|sessionStorage|indexedDB/,'no letter text or pin kept in the browser');
 assert.doesNotMatch(js,/fetch\(\s*['"`]https?:/);
 // every id the script uses exists on the page
 for(const id of new Set([...js.matchAll(/\$\('([A-Za-z0-9]+)'\)/g)].map(m=>m[1])))assert.match(html,new RegExp(`id="${id}"`),id);
 // laptop calls only use fixed ops
 const ops=new Set([...js.matchAll(/(?:office|laptop)\(\s*'([a-z_]+)'/g)].map(m=>m[1]));
 for(const op of ops)assert.ok(['doc_paras','doc_edit','doc_revert','doc_versions','doc_preview','roots','ls','get','office'].includes(op),op);
 const files=await (await get('/suhail-app/files.html')).text();
 assert.match(files,/href="\/suhail-app\/edit\.html"/);
});
