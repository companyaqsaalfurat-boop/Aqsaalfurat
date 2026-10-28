// لابتوب حارث كامل: الوسيط الحقيقي (worker.js) + D1 محلي + برنامج factory_agent.py الحقيقي عبر HTTP.
// setup يولّد مفتاح الجهاز، الوسيط ياخذه، والأوامر (قائمة ملفات، دراسة PDF مرفوع، تعديل كتاب) تمر وترجع للـ bridge.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync,mkdirSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {execFile,spawnSync} from 'node:child_process';
import {promisify} from 'node:util';
import worker from '../bot/single/worker.js';
import {sqliteD1} from './helpers/d1.mjs';
const run=promisify(execFile);
const PY=process.env.SUHAIL_PYTHON_EXE||(process.platform==='win32'?'python':'python3');
const hasDocx=spawnSync(PY,['-c','import docx,pypdf'],{encoding:'utf8'}).status===0;
const AGENT=path.resolve('bot/laptop/factory/factory_agent.py');

class KV{constructor(){this.m=new Map();}
 async get(k,o){const v=this.m.get(k);if(v===undefined)return null;const t=typeof o==='string'?o:o?.type;
  if(t==='json')return JSON.parse(typeof v==='string'?v:new TextDecoder().decode(v));
  if(t==='arrayBuffer'){const u=typeof v==='string'?new TextEncoder().encode(v):v;return u.buffer.slice(u.byteOffset,u.byteOffset+u.byteLength);}
  if(t==='stream')return new Blob([v]).stream();return typeof v==='string'?v:new TextDecoder().decode(v);}
 async put(k,v){this.m.set(k,typeof v==='string'?v:new Uint8Array(v instanceof ArrayBuffer?v:v.buffer.slice(v.byteOffset,v.byteOffset+v.byteLength)));}
 async delete(k){this.m.delete(k);} async list({prefix=''}={}){return {keys:[...this.m.keys()].filter(k=>k.startsWith(prefix)).map(name=>({name}))};}}

test('factory_agent.py: setup → signed claim → study, list and edit on Harith\'s laptop',{skip:!hasDocx&&'python-docx/pypdf ناقصة',timeout:120000},async t=>{
 const dir=mkdtempSync(path.join(tmpdir(),'aqsa-factory-'));
 const home=path.join(dir,'appdata'),root=path.join(dir,'My Drive');mkdirSync(root,{recursive:true});
 const pyEnv={...process.env,APPDATA:home,PYTHONIOENCODING:'utf-8'};
 await run(PY,['-c',`import sys;sys.path[:0]=['tests'];import _doc_fixture as fx;fx.build(r'${path.join(root,'كتاب.docx')}');from pypdf import PdfWriter;w=PdfWriter();w.add_blank_page(width=200,height=200);w.write(r'${path.join(dir,'blank.pdf')}')`],{env:pyEnv});
 const out=(await run(PY,[AGENT,'setup','--origin','http://placeholder','--device-id','harith-laptop','--root',root],{env:pyEnv})).stdout;
 const secret=out.trim().split('\n').at(-1);
 assert.ok(secret.length>=32,'setup prints the new device key once');
 const {db,adapter}=sqliteD1();
 const env={AQSA_LIVE_ENABLED:'1',AQSA_LIVE_DB:adapter,OFFICE_KV:new KV(),AQSA_SESSION_SECRET:'s'.repeat(48),AQSA_COMPANY_ID:'aqsa-alfurat',
  AQSA_LIVE_ORIGIN:'https://office.test',OFFICE_PIN:'owner-pin-test',PC_KEY:'pc-key-test',TG_SECRET:'tg',TG_TOKEN:'tok',OWNER_ID:'111',
  AQSA_FACTORY_DEVICE_ID:'harith-laptop',AQSA_FACTORY_DEVICE_SECRET:secret};
 const realFetch=globalThis.fetch;
 const server=createServer(async(req,res)=>{
  const chunks=[];for await(const x of req)chunks.push(x);
  const r=await worker.fetch(new Request('https://office.test'+req.url,{method:req.method,headers:req.headers,...(req.method!=='GET'?{body:Buffer.concat(chunks)}:{})}),env,{waitUntil(){}});
  res.writeHead(r.status,Object.fromEntries(r.headers.entries()));res.end(Buffer.from(await r.arrayBuffer()));
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(()=>{server.close();db.close();globalThis.fetch=realFetch;rmSync(dir,{recursive:true,force:true});});
 // point the agent at the local server
 const cfgPath=path.join(home,'AqsaFactory','device.json');
 const fs=await import('node:fs');const cfg=JSON.parse(fs.readFileSync(cfgPath,'utf8'));
 cfg.origin='http://127.0.0.1:'+server.address().port;fs.writeFileSync(cfgPath,JSON.stringify(cfg));
 globalThis.fetch=async()=>new Response('{"ok":true}'); // Telegram
 const pc=async(op,args)=>(await worker.fetch(new Request('https://office.test/pc/cmd',{method:'POST',headers:{'X-PC-Key':'pc-key-test','content-type':'application/json'},
  body:JSON.stringify({op,args,target:'factory'})}),env,{waitUntil(){}})).json();
 const result=async id=>(await worker.fetch(new Request('https://office.test/pc/result?id='+id,{headers:{'X-PC-Key':'pc-key-test'}}),env,{waitUntil(){}})).json();
 const once=async()=>(await run(PY,[AGENT,'once'],{env:pyEnv,timeout:60000})).stdout.trim();

 const ls=await pc('ls',{path:root});
 assert.equal(await once(),'completed');
 assert.ok((await result(ls.id)).data.items.some(i=>i.name==='كتاب.docx'));

 const study=await pc('tender_study',{name:'دعوة.pdf',b64:fs.readFileSync(path.join(dir,'blank.pdf')).toString('base64')});
 assert.equal(await once(),'completed');
 const s=await result(study.id);
 assert.equal(s.ok,true,JSON.stringify(s));assert.equal(s.data.status,'unsupported_or_unreadable');assert.equal(s.data.authorized_to_build,false);

 const paras=await pc('office',{op:'doc_paras',path:path.join(root,'كتاب.docx')});
 assert.equal(await once(),'completed');
 const sha=(await result(paras.id)).data.sha256;
 const edit=await pc('office',{op:'doc_edit',path:path.join(root,'كتاب.docx'),expect:sha,request:crypto.randomUUID(),ops:[{op:'set_date',new:'30/10'}]});
 assert.equal(await once(),'completed');
 assert.equal((await result(edit.id)).data.version,1);

 const outside=await pc('ls',{path:dir});
 assert.equal(await once(),'failed');
 assert.match((await result(outside.id)).error,/برا المجلدات/);
 assert.equal(await once(),'idle');
 assert.equal(existsSync(path.join(home,'AqsaFactory','receipts')),true);
});
