// «ادرس مناقصة» بسُهيل: Chromium حقيقي على الصفحة اللي يقدّمها الوسيط الحقيقي (نفس CSP)، والطلب يروح بـ target=factory
// لبديل لابتوب حارث يشغّل tender_engine.study الحقيقي. يتخطى إذا Chromium أو pypdf مو موجودة.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import worker from '../bot/single/worker.js';

const python=process.env.SUHAIL_PYTHON_EXE||(process.platform==='win32'?'python':'python3');
const havePython=spawnSync(python,['-c','import pypdf'],{encoding:'utf8'}).status===0;
let chromium=null;
try{
 const req=process.env.AQSA_PLAYWRIGHT?createRequire(join(process.env.AQSA_PLAYWRIGHT,'package.json')):createRequire(import.meta.url);
 chromium=req(process.env.AQSA_PLAYWRIGHT?'playwright-core':'playwright').chromium;
}catch{}
const skip=!chromium?'Playwright/Chromium not available':!havePython?'pypdf not installed':false;
const ENGINE=decodeURIComponent(new URL('../bot/laptop/factory/tender_engine.py',import.meta.url).pathname).replace(/^\/([A-Za-z]:)/,'$1');

test('upload a PDF → study on Harith\'s laptop → the study shows on a phone screen',{skip,timeout:90000},async t=>{
 const dir=mkdtempSync(join(tmpdir(),'suhail-study-'));
 const seen=[];const jobs=new Map();
 const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://x');
  const send=(s,b)=>{res.writeHead(s,{'content-type':'application/json'});res.end(JSON.stringify(b));};
  if(url.pathname==='/api/aqsa/v1/session')return send(200,{role:'owner',company_id:'aqsa-alfurat'});
  if(url.pathname==='/office/pc'&&req.method==='POST'){
   let raw='';for await(const c of req)raw+=c;
   const body=JSON.parse(raw);seen.push({target:body.target,op:body.op,name:body.args?.name});
   const f=join(dir,'in.pdf');writeFileSync(f,Buffer.from(body.args.b64,'base64'));
   const r=spawnSync(python,[ENGINE,'study',f],{encoding:'utf8',env:{...process.env,PYTHONIOENCODING:'utf-8'},timeout:60000});
   const id='job-'+crypto.randomUUID();jobs.set(id,{ok:true,data:JSON.parse(r.stdout)});return send(200,{ok:true,id});
  }
  if(url.pathname==='/office/pc'){return send(200,jobs.get(url.searchParams.get('id'))||{ok:true,pending:true});}
  const r=await worker.fetch(new Request('https://office.test'+url.pathname),{AQSA_LIVE_ENABLED:'1'},{waitUntil(){}});
  res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 spawnSync(python,['-c',`from pypdf import PdfWriter;w=PdfWriter();w.add_blank_page(width=200,height=200);w.write(r'${join(dir,'invite.pdf')}')`]);
 const browser=await chromium.launch();
 t.after(async()=>{await browser.close();server.close();rmSync(dir,{recursive:true,force:true});});
 const page=await browser.newPage({viewport:{width:390,height:844}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.goto(`http://127.0.0.1:${server.address().port}/suhail-app/study.html`);
 await page.waitForFunction(()=>document.getElementById('sessionNotice').textContent.includes('موثقة'));
 await page.fill('#officePin','owner-pin');
 await page.setInputFiles('#pdfFile',join(dir,'invite.pdf'));
 await page.click('#studyGo');
 await page.waitForSelector('#resultCard:not([hidden])',{timeout:30000});
 assert.match(await page.textContent('#resultMeta'),/غير معروف/);
 assert.match(await page.textContent('#status'),/الدراسة (بالقواعد )?جاهزة/);
 assert.deepEqual(seen,[{target:'factory',op:'tender_study',name:'invite.pdf'}]);
 assert.deepEqual(errors,[]);
});
