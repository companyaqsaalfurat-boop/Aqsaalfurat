// Real Chromium on the real edit page, served by the real worker (so the real CSP applies), talking to a stand-in for the
// laptop that runs the real factory/office.py. Proves: open -> sentence -> before/after -> save -> new version -> revert ->
// PDF preview, from a phone-sized screen, with no errors and the original file untouched.
// Skips (with the reason) when Chromium, Python libraries or LibreOffice (preview only) are missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync,readFileSync,readdirSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import worker from '../bot/single/worker.js';

const python=process.env.SUHAIL_PYTHON_EXE||(process.platform==='win32'?'python':'python3');
const havePython=spawnSync(python,['-c','import docx,lxml,pypdf'],{encoding:'utf8'}).status===0;
const haveOffice=spawnSync(process.platform==='win32'?'where':'which',['soffice'],{encoding:'utf8'}).status===0||
 spawnSync(process.platform==='win32'?'where':'which',['libreoffice'],{encoding:'utf8'}).status===0;
let chromium=null;
try{
 const req=process.env.AQSA_PLAYWRIGHT?createRequire(join(process.env.AQSA_PLAYWRIGHT,'package.json')):createRequire(import.meta.url);
 chromium=req(process.env.AQSA_PLAYWRIGHT?'playwright-core':'playwright').chromium;
}catch{}
const skip=!chromium?'Playwright/Chromium not available':!havePython?'python-docx/lxml/pypdf not installed':false;
const path=p=>decodeURIComponent(new URL(p,import.meta.url).pathname).replace(/^\/([A-Za-z]:)/,'$1');
const FIXTURE=path('./_doc_fixture.py'),OFFICE=path('../bot/laptop/factory/office.py');

function stand_in(dir){
 const jobs=new Map();
 return http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://x');
  const send=(status,body,headers={})=>{res.writeHead(status,{'content-type':'application/json',...headers});res.end(JSON.stringify(body));};
  if(url.pathname==='/api/aqsa/v1/session')return send(200,{role:'owner',company_id:'aqsa-alfurat'});
  if(url.pathname==='/office/pc'&&req.method==='POST'){
   let raw='';for await(const c of req)raw+=c;
   const {op,args}=JSON.parse(raw);let data;
   try{
    if(op==='roots')data={roots:[dir]};
    else if(op==='ls')data={path:args.path,items:readdirSync(args.path).map(n=>{const s=statSync(join(args.path,n));return {name:n,dir:s.isDirectory(),size:s.size,modified:'2026-10-28 10:00'};})};
    else if(op==='get'){const b=readFileSync(args.path);data={path:args.path,name:args.path.split(/[\\/]/).pop(),b64:b.toString('base64')};}
    else if(op==='office'){
     const f=join(dir,'req-'+Math.random().toString(16).slice(2)+'.json');writeFileSync(f,JSON.stringify(args));
     const r=spawnSync(python,[OFFICE,f],{encoding:'utf8',env:{...process.env,PYTHONIOENCODING:'utf-8'},timeout:90000});
     const out=JSON.parse(r.stdout.split('\n').filter(l=>l.startsWith('{')).at(-1));
     if(!out.ok){const id='job-'+crypto.randomUUID();jobs.set(id,{ok:false,error:'office: '+out.error});return send(200,{ok:true,id});}
     data=out;
    }else throw Error('unknown op');
    const id='job-'+crypto.randomUUID();jobs.set(id,{ok:true,data});return send(200,{ok:true,id});
   }catch(e){const id='job-'+crypto.randomUUID();jobs.set(id,{ok:false,error:String(e.message)});return send(200,{ok:true,id});}
  }
  if(url.pathname==='/office/pc'){const j=jobs.get(url.searchParams.get('id'));return send(200,j||{ok:true,pending:true});}
  // everything else: the real worker (real assets, real CSP)
  const r=await worker.fetch(new Request('https://office.test'+url.pathname),{AQSA_LIVE_ENABLED:'1'},{waitUntil(){}});
  res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));
 });
}

async function openPage(t,viewport){
 const dir=mkdtempSync(join(tmpdir(),'suhail-ui-'));
 const doc=join(dir,'كتاب العرض.docx');
 const built=spawnSync(python,['-I',FIXTURE,doc],{encoding:'utf8'});assert.equal(built.status,0,built.stderr);
 const server=stand_in(dir);await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch(process.env.AQSA_CHROMIUM?{executablePath:process.env.AQSA_CHROMIUM}:{});
 t.after(async()=>{await browser.close();server.close();rmSync(dir,{recursive:true,force:true});});
 const page=await browser.newPage({viewport,locale:'ar-IQ'});
 const errors=[],csp=[];
 page.on('pageerror',e=>errors.push(String(e)));
 page.on('console',m=>{if(m.type()==='error')csp.push(m.text());});
 page.on('dialog',d=>d.accept());
 await page.goto(`http://127.0.0.1:${server.address().port}/suhail-app/edit.html`);
 await page.waitForFunction(()=>document.getElementById('sessionNotice').textContent.includes('موثقة'));
 await page.fill('#officePin','owner-pin-test');
 await page.fill('#pathBox',doc);
 return {page,dir,doc,errors,csp,total:Number(built.stdout.trim())};
}
const statusText=page=>page.textContent('#status');
const SHOTS=process.env.AQSA_SHOTS||'';
const shot=async(page,name)=>{if(SHOTS)await page.screenshot({path:join(SHOTS,name+'.png'),fullPage:true});};
const waitStatus=(page,re)=>page.waitForFunction(s=>new RegExp(s).test(document.getElementById('status').textContent),re.source,{timeout:60000});

test('phone: open a letter, edit by sentence, review before/after, save a new version, step back',{skip,timeout:180000},async t=>{
 const {page,doc,dir,errors,csp,total}=await openPage(t,{width:390,height:844});
 const original=readFileSync(doc);
 await page.click('#openDoc');
 await page.waitForSelector('#paraList li');
 assert.match(await page.textContent('#protectedNote'),/info@aqsaalfurat\.com/,'the footer email is shown as protected');
 assert.match(await page.textContent('#boqNote'),/المجموع 5,550,000.*مطابق/u);
 assert.equal(await page.isVisible('#proposal'),false);

 // date by sentence: preview first, nothing saved yet
 await page.fill('#sentence','غيّر التاريخ لـ 30/10');await page.click('#sentenceGo');
 await page.waitForSelector('#proposal:not([hidden])');
 assert.match(await page.textContent('#proposalChanges'),/التاريخ: 25\/10\/2026/);
 assert.match(await page.textContent('#proposalChanges'),/التاريخ: 30\/10\/2026/);
 await shot(page,'edit-phone-proposal');
 assert.equal(await page.textContent('#docMeta').then(s=>/النسخة 0/.test(s)),true);
 await page.click('#applyEdit');
 await waitStatus(page,/انحفظت نسخة 1/);
 assert.match(await page.textContent('#docMeta'),/النسخة 1/);

 // price of item 2 by tapping the cell: a plain number is a reprice, totals follow
 await page.locator('#paraList button',{hasText:'12,500'}).click();
 assert.equal(await page.inputValue('#paraEditor'),'12,500');
 await page.fill('#paraEditor','13,000');await page.click('#paraReplace');
 await page.waitForSelector('#proposal:not([hidden])',{timeout:20000}).catch(async()=>{throw Error('no proposal; status: '+await statusText(page));});
 const shown=await page.textContent('#proposalChanges');
 assert.match(shown,/2,600,000/);assert.match(shown,/5,650,000/);assert.match(await page.textContent('#proposalBoq'),/5,650,000.*مطابق/u);
 await page.click('#applyEdit');await waitStatus(page,/انحفظت نسخة 2/);

 // a total that contradicts the table is refused before anything is saved
 await page.locator('#paraList button',{hasText:'5,650,000'}).first().click();
 await page.fill('#paraEditor','7,000,000');await page.click('#paraReplace');
 await waitStatus(page,/جدول الكميات/);
 assert.equal(await page.isVisible('#proposal'),false);

 // cancel keeps everything as it was
 await page.fill('#sentence','احذف كلمة المذكورة');await page.click('#sentenceGo');
 await page.waitForSelector('#proposal:not([hidden])',{timeout:20000}).catch(async e=>{throw Error('no proposal; status: '+await statusText(page));});
 await page.click('#cancelEdit');
 assert.match(await page.textContent('#docMeta'),/النسخة 2/);

 // step back: a NEW version with the old content (3), nothing deleted
 await page.click('#revertDoc');await waitStatus(page,/انعملت نسخة 3 بمحتوى النسخة السابقة/);
 assert.match(await page.textContent('#docMeta'),/النسخة 3/);
 const versions=await page.locator('#versionList li').allTextContents();
 assert.equal(versions.length,4);assert.match(versions[0],/الحالية/);
 assert.deepEqual(readFileSync(doc),original,'the original never changes');
 assert.equal(readdirSync(join(dir,'كتاب العرض.versions')).filter(n=>/^v\d+\.docx$/.test(n)).length,4);
 assert.deepEqual(errors,[],'no page errors');
 assert.deepEqual(csp,[],'nothing blocked by the policy');
 // no horizontal scroll on a phone
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),true);
});

test('a stale page cannot overwrite a newer version (409 from the laptop engine)',{skip,timeout:120000},async t=>{
 const {page,doc}=await openPage(t,{width:1100,height:800});
 await page.click('#openDoc');await page.waitForSelector('#paraList li');
 // another device saves a version after this page opened the letter
 const h=spawnSync(python,[OFFICE,(()=>{const f=doc+'.req.json';writeFileSync(f,JSON.stringify({op:'doc_paras',path:doc}));return f;})()],{encoding:'utf8'});
 const sha=JSON.parse(h.stdout).sha256;
 const other=doc+'.other.json';
 writeFileSync(other,JSON.stringify({op:'doc_edit',path:doc,ops:[{op:'set_date',new:'1/11'}],expect:sha,request:'other-device-1'}));
 assert.equal(JSON.parse(spawnSync(python,[OFFICE,other],{encoding:'utf8'}).stdout).ok,true);
 await page.fill('#sentence','احذف كلمة المذكورة');await page.click('#sentenceGo');
 await waitStatus(page,/تغيّرت/);          // the dry run already shows the letter moved on
 assert.equal(await page.isVisible('#proposal'),false);
});

test('PDF preview of the current version appears in the page',{skip:skip||(!haveOffice?'LibreOffice/Word not available':false),timeout:180000},async t=>{
 const {page,errors,csp}=await openPage(t,{width:1100,height:800});
 await page.click('#openDoc');await page.waitForSelector('#paraList li');
 await page.click('#previewBtn');
 await waitStatus(page,/المعاينة جاهزة/);
 assert.match(await page.textContent('#previewInfo'),/\d+ صفحة/u);
 assert.match(await page.getAttribute('#previewFrame','src'),/^blob:/);
 assert.equal(await page.isVisible('#previewFrame'),true);
 assert.deepEqual(errors,[]);
 assert.deepEqual(csp.filter(x=>/Content Security Policy/.test(x)),[],'frame-src blob: is allowed by the real policy');
});

test('PDF tools: a received PDF gets a new file next to it',{skip,timeout:120000},async t=>{
 const {page,dir}=await openPage(t,{width:1100,height:800});
 const src=join(dir,'received.pdf');
 assert.equal(spawnSync(python,['-I','-c','import sys\nfrom pypdf import PdfWriter\nw=PdfWriter()\n[w.add_blank_page(width=595,height=842) for _ in range(3)]\nw.write(open(sys.argv[1],"wb"))',src]).status,0);
 await page.fill('#pdfPath',src);await page.selectOption('#pdfKind','delete');await page.fill('#pdfPages','٢');
 await page.click('#pdfGo');
 await page.waitForSelector('#pdfResult:not([hidden])');
 assert.match(await page.textContent('#pdfResult'),/received \(معدّل\)\.pdf/u);
 assert.ok(readdirSync(dir).includes('received (معدّل).pdf'));
 await page.fill('#pdfPages','');await page.click('#pdfGo');
 await waitStatus(page,/أرقام الصفحات/);
});
