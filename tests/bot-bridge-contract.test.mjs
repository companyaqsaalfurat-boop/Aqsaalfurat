// بطاقة D 5: كل أوامر bridge.py اللي كانت تروح لـ Apps Script تشتغل على الوسيط (/bot/api) بنفس المخرجات.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {execFile} from 'node:child_process';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import worker from '../bot/single/worker.js';
import {botHarness,STAFF,MANAGER,OWNER} from './helpers/bot-fakes.mjs';

async function serve(k){
 const server=http.createServer(async(req,res)=>{
  const chunks=[];for await(const c of req)chunks.push(c);
  const r=await worker.fetch(new Request('https://office.test'+req.url,{method:req.method,headers:req.headers,body:req.method==='POST'?Buffer.concat(chunks):undefined}),k.env,{waitUntil(){}});
  res.writeHead(r.status,{'content-type':'application/json'});res.end(Buffer.from(await r.arrayBuffer()));
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 return {server,base:'http://127.0.0.1:'+server.address().port};
}
const python=process.platform==='win32'?'python':'python3';
function bridge(base,args,extra={}){
 return new Promise(resolve=>execFile(python,['bot/bridge.py',...args],{env:{...process.env,BOT_VIA:'worker',OFFICE_URL:base,BOT_KEY:'api-key-test',BOT_URL:'',...extra}},
  (err,stdout,stderr)=>resolve({code:err?err.code:0,out:stdout,err:stderr,json:(()=>{try{return JSON.parse(stdout);}catch{return null;}})()})));
}

test('bridge.py list/files/update/upload/deliver/notify/sendfile/tenders/tenders-list via the worker',async t=>{
 const k=await botHarness({worker});
 const {server,base}=await serve(k);
 t.after(()=>{server.close();k.done();});
 await k.text(STAFF,'سويلي كتاب');await k.press(STAFF,'loose:ask');await k.doc(STAFF,'مرفق.pdf');await k.press(STAFF,'files:done');
 const id=k.rows()[0].id;
 const list=await bridge(base,['list']);
 assert.equal(list.code,0,list.err);assert.equal(list.json.length,1);assert.equal(list.json[0].id,id);assert.equal(list.json[0].status,'جديد');
 assert.deepEqual(Object.keys(list.json[0]),['id','created','type','chat_id','requester','company','number','entity','closing','price','reason','notes','folder_id','results_folder_id','status','status_note','updated']);
 const files=await bridge(base,['files',id]);
 assert.equal(files.json.request.id,id);assert.equal(files.json.files[0].name,'مرفق.pdf');assert.ok(files.json.files[0].id);
 const upd=await bridge(base,['update',id,'قيد العمل','بديت','--notify']);
 assert.equal(upd.json.request.status,'قيد العمل');assert.match(k.last(STAFF).text,/ℹ️ .*قيد العمل\nبديت/);
 assert.equal((await bridge(base,['list'])).json.length,0,'default is جديد only');
 assert.equal((await bridge(base,['list',''])).json.length,1);
 const dir=mkdtempSync(join(tmpdir(),'bridge-'));const pdf=join(dir,'نتيجة.pdf');writeFileSync(pdf,'PDF');
 const up=await bridge(base,['upload',id,pdf]);
 assert.equal(up.json[0].name,'نتيجة.pdf');assert.ok(up.json[0].file_id);
 const del=await bridge(base,['deliver',id,'--manager','--msg','جاهز']);
 assert.deepEqual(del.json,{ok:true,sent:1});
 assert.equal(k.rows()[0].status,'بانتظار موافقة المدير');assert.ok(k.buttons(k.last(MANAGER)).includes('mgr:ok:'+id));
 const note=await bridge(base,['notify','manager','مرحبا','مدير']);
 assert.deepEqual(note.json,{ok:true,sent:1});assert.equal(k.last(MANAGER).text,'مرحبا مدير');
 const sf=await bridge(base,['sendfile','owner',pdf,'--msg','دراسة']);
 assert.deepEqual(sf.json,[{ok:true,sent:1,name:'نتيجة.pdf'}]);assert.equal(k.docs(OWNER).at(-1).caption,'دراسة');
 const bad=await bridge(base,['sendfile',''+STAFF,pdf]);
 assert.notEqual(bad.code,0);assert.match(bad.err,/للمدير أو صاحب البوت بس/);
 const tj=join(dir,'t.json');writeFileSync(tj,JSON.stringify({tenders:[{key:'k1',title:'منتقاة'}],brief:{date:'اليوم',body:'نص'}}));
 assert.deepEqual((await bridge(base,['tenders',tj])).json,{ok:true,added:1,updated:0});
 assert.equal((await bridge(base,['tenders-list'])).json[0].key,'k1');
});

test('bridge.py: wrong key and flag off give clear errors',async t=>{
 const k=await botHarness({worker,extra:{BOT_IN_WORKER:'0'}});
 const {server,base}=await serve(k);
 t.after(()=>{server.close();k.done();});
 const off=await bridge(base,['list']);
 assert.notEqual(off.code,0);assert.match(off.err,/BOT_IN_WORKER_OFF/);
 k.env.BOT_IN_WORKER='1';
 const bad=await bridge(base,['list'],{BOT_KEY:'wrong'});
 assert.match(bad.err,/unauthorized/);
});
