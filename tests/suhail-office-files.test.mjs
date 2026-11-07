import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fileProblem,partCount,MAX_FILE_BYTES,CHUNK_BYTES,sendOfficeFile} from '../bot/cloudflare/suhail-app/src/file-workflow.mjs';

const sample=(name,size)=>({name,size,slice:(a,b)=>({bytes:b-a,start:a,end:b})});
test('large office files are accepted through bounded pieces, not a 15MB ceiling',()=>{
 assert.equal(MAX_FILE_BYTES,150*1024*1024);
 assert.equal(fileProblem(sample('invitation.pdf',70*1024*1024),'inboxfile'),null);
 assert.equal(fileProblem(sample('scan.zip',150*1024*1024),'inboxfile'),null);
 assert.equal(fileProblem(sample('scan.zip',150*1024*1024+1),'inboxfile'),'FILE_EXCEEDS_150MB');
 assert.equal(partCount(33*1024*1024),3);
 assert.equal(CHUNK_BYTES,16*1024*1024);
});
test('inbox and print permissions are purpose-separated',()=>{
 assert.equal(fileProblem(sample('bundle.zip',100),'printfile'),'UNSUPPORTED_FILE_TYPE');
 assert.equal(fileProblem(sample('bundle.zip',100),'inboxfile'),null);
 assert.equal(fileProblem(sample('malware.exe',100),'inboxfile'),'UNSUPPORTED_FILE_TYPE');
 assert.equal(fileProblem(sample('../unsafe.pdf',100),'inboxfile'),'UNSAFE_FILENAME');
 assert.equal(fileProblem(sample('empty.pdf',0),'printfile'),'EMPTY_FILE');
});
test('large upload sends byte ranges and only one commit with exact size',async()=>{
 const calls=[],progress=[];
 const api=async(url,init)=>{
  calls.push({url,init});return {ok:true,id:'job-123',awaiting_approval:false};
 };
 const file=sample('schedule.xlsx',34*1024*1024);
 const done=await sendOfficeFile(file,'inboxfile',api,{onProgress:n=>progress.push(n)});
 assert.deepEqual(calls.map(c=>c.url).slice(0,3).map(v=>new URL(v,'https://example.org').searchParams.get('n')),['0','1','2']);
 assert.equal(calls.filter(c=>c.url==='/office/commit').length,1);
 assert.equal(calls[0].init.body.bytes,16*1024*1024);
 assert.equal(calls[2].init.body.bytes,2*1024*1024);
 assert.deepEqual(JSON.parse(calls.at(-1).init.body),{id:done.id,parts:3,size:file.size,name:'schedule.xlsx',cmd:'inboxfile'});
 assert.equal(done.jobId,'job-123');assert.equal(progress.at(-1),100);
});
test('failure before commit never submits a partial file or print job',async()=>{
 const calls=[];
 const api=async(path)=>{calls.push(path);throw Object.assign(new Error('DENIED'),{status:403});};
 await assert.rejects(sendOfficeFile(sample('bill.pdf',20*1024*1024),'printfile',api),/DENIED/);
 assert.deepEqual(calls.length,1);
 assert.equal(calls.some(c=>c==='/office/commit'),false);
});
test('site and Windows agent both provide real distinct staging and print paths',async()=>{
 const [shell,agent,worker,ui]=await Promise.all([
  readFile(new URL('../bot/cloudflare/suhail-app/index.html',import.meta.url),'utf8'),
  readFile(new URL('../bot/laptop/agent.ps1',import.meta.url),'utf8'),
  readFile(new URL('../bot/cloudflare/worker.js',import.meta.url),'utf8'),
  readFile(new URL('../bot/cloudflare/suhail-app/src/files.mjs',import.meta.url),'utf8')
 ]);
 assert.match(shell,/href="\/suhail-app\/files\.html"/);
 assert.match(agent,/function Save-ReviewInboxFile/);
 assert.match(agent,/inboxfile = 'inboxfile'/);
 assert.match(agent,/'inboxfile' \{ Save-ReviewInboxFile \$c \}/);
 assert.match(worker,/validOfficeFileName\(data\.name,data\.cmd\)/);
 assert.match(worker,/const FILE_CMDS = \['printfile', 'inboxfile'/);
 assert.match(ui,/armPrintSend/,'two-tap confirmation before a real print');
 assert.match(ui,/confirm\(`/);
 assert.match(ui,/printApproval/);
});

test('handoff and review-manifest JSON downloads use a real newline, not a literal backslash-n',async()=>{
 const app=await readFile(new URL('../bot/cloudflare/suhail-app/src/app.mjs',import.meta.url),'utf8');
 const studio=await readFile(new URL('../bot/local-studio/studio.js',import.meta.url),'utf8');
 assert.ok(app.includes("JSON.stringify(handoff,null,2)+'\\n'"),'handoff emits a JSON-legal trailing newline');
 assert.ok(studio.includes("JSON.stringify(result,null,2)+'\\n'"),'manifest emits a JSON-legal trailing newline');
 assert.ok(!app.includes("JSON.stringify(handoff,null,2)+'\\\\n'"));
 assert.ok(!studio.includes("JSON.stringify(result,null,2)+'\\\\n'"));
});

test('Cloudflare part-count limit supports ten 16MiB chunks for 150MiB files',async()=>{
 const source=await readFile(new URL('../bot/cloudflare/worker.js',import.meta.url),'utf8');
 assert.match(source,/const BROWSER_PART = 16 \* 1024 \* 1024;/);
 assert.match(source,/const PART_COUNT = Math\.ceil\(BIG_MAX \/ BROWSER_PART\)/);
 assert.equal(partCount(MAX_FILE_BYTES),10);
});

// This legacy-queue flag exists only inside this isolated mock fixture.
// Production deliberately keeps it disabled and queues authorized jobs through AQSA LIVE/D1.
test('actual Worker route accepts the tenth chunk and stages without invoking printing',async()=>{
 const worker=(await import('../bot/single/worker.js')).default;
 class KV {
  constructor(){this.store=new Map([['queue','[]']]);}
  async get(key,options){const v=this.store.get(key)??null;return options?.type==='json'?JSON.parse(v):v;}
  async put(key,value){this.store.set(key,value);}
  async list({prefix}){return {keys:[...this.store.keys()].filter(k=>k.startsWith(prefix)).map(name=>({name}))};}
 }
 const kv=new KV(),env={OFFICE_PIN:'valid-office-pin',OFFICE_KV:kv,LEGACY_KV_QUEUE_ENABLED:'true'};
 const ctx={waitUntil(p){void Promise.resolve(p).catch(()=>{});}};
 const id='fabcdefghij123456';
 for(let n=0;n<10;n++){
  const r=await worker.fetch(new Request(`https://example.org/office/part?id=${id}&n=${n}`,{
   method:'POST',headers:{'X-Office-Pin':'valid-office-pin','Content-Type':'application/octet-stream'},body:new Uint8Array([65+n])
  }),env,ctx);
  assert.equal(r.status,200,`chunk ${n} must be accepted`);
 }
 const originalFetch=globalThis.fetch;
 globalThis.fetch=async url=>{
  if(!String(url).startsWith('https://api.telegram.org/'))throw Error('UNEXPECTED_EXTERNAL_NETWORK');
  return new Response('{}',{status:200,headers:{'Content-Type':'application/json'}});
 };
 let r;
 try{r=await worker.fetch(new Request('https://example.org/office/commit',{
  method:'POST',headers:{'X-Office-Pin':'valid-office-pin','Content-Type':'application/json'},
  body:JSON.stringify({id,parts:10,size:10,name:'staged-review.pdf',cmd:'inboxfile'})
 }),env,ctx);}finally{globalThis.fetch=originalFetch;}
 assert.equal(r.status,200);
 assert.equal((await r.json()).queued,true);
 const queue=JSON.parse(kv.store.get('queue'));
 assert.equal(queue.length,1);
 assert.equal(queue[0].cmd,'inboxfile');
 assert.notEqual(queue[0].cmd,'printfile');
});


test('R1: streamed chunk over 20MiB is rejected without persistence',async()=>{
 const worker=(await import('../bot/single/worker.js')).default;
 const writes=[];
 const env={OFFICE_PIN:'safe-owner',LEGACY_KV_QUEUE_ENABLED:'true',OFFICE_KV:{
  get:async()=>null,put:async(...args)=>{writes.push(args);}
 }};
 const size=20*1024*1024;
 const body=new ReadableStream({
  start(controller){
   controller.enqueue(new Uint8Array(size));
   controller.enqueue(new Uint8Array([1]));
   controller.close();
  }
 });
 const response=await worker.fetch(new Request('https://local.example/office/part?id=fstreamsafe1&n=0',{
  method:'POST',headers:{'X-Office-Pin':'safe-owner','Content-Type':'application/octet-stream'},
  body,duplex:'half'
 }),env,{});
 assert.equal(response.status,413);
 assert.equal(writes.length,0);
});

test('R1: commit verifies stored bytes and owner authority before queuing any document',async()=>{
 const worker=(await import('../bot/single/worker.js')).default;
 class KV {
  constructor(){this.store=new Map([['queue','[]']]);}
  async get(key,{type}={}) {
   const value=this.store.get(key)??null;
   if(type==='arrayBuffer'&&value!==null)return value instanceof ArrayBuffer?value:new Uint8Array(value).buffer;
   return value;
  }
  async put(key,value){this.store.set(key,value);}
  async list({prefix}){return {keys:[...this.store.keys()].filter(k=>k.startsWith(prefix)).map(name=>({name}))};}
 }
 const kv=new KV(), env={OFFICE_PIN:'owner-r1',MANAGER_PIN:'manager-r1',OFFICE_KV:kv,LEGACY_KV_QUEUE_ENABLED:'true'};
 const id='fr1secure123';
 const invoke=(path,pin,body)=>worker.fetch(new Request('https://test.example'+path,{
  method:'POST',headers:{'X-Office-Pin':pin,'Content-Type':typeof body==='string'?'application/json':'application/octet-stream'},
  body
 }),env,{waitUntil(){}});
 const commit=(size,parts=2,pin='owner-r1')=>invoke('/office/commit',pin,JSON.stringify({
  id,parts,size,cmd:'inboxfile',name:'audit.pdf'
 }));
 // A manager's otherwise valid PIN must not create a file chunk or a job.
 let r=await invoke('/office/part?id='+id+'&n=0','manager-r1',new Uint8Array([1,2]));
 assert.equal(r.status,403);
 assert.equal(kv.store.has(id+'.0'),false);
 r=await invoke('/office/part?id='+id+'&n=0','owner-r1',new Uint8Array([1,2]));
 assert.equal(r.status,200);
 r=await commit(3);
 assert.equal(r.status,409);
 assert.equal((await r.json()).error,'missing part 1');
 assert.equal(kv.store.has('m:'+id),false);
 r=await invoke('/office/part?id='+id+'&n=1','owner-r1',new Uint8Array([3]));
 assert.equal(r.status,200);
 for(const invalid of [2,4]){
  r=await commit(invalid);
  assert.equal(r.status,409);
  assert.equal((await r.json()).error,'FILE_SIZE_MISMATCH');
  assert.equal(kv.store.has('m:'+id),false);
  assert.deepEqual(JSON.parse(kv.store.get('queue')),[]);
 }
 // Corrupt a stored part to an empty value: listing alone would have allowed the commit.
 kv.store.set(id+'.1',new ArrayBuffer(0));
 r=await commit(2);
 assert.equal(r.status,409);
 assert.equal((await r.json()).error,'INVALID_PART_SIZE');
 assert.equal(kv.store.has('m:'+id),false);
 // The valid workflow still works, but is inbox-only (no printer command).
 kv.store.set(id+'.1',new Uint8Array([3]).buffer);
 const oldFetch=globalThis.fetch;
 globalThis.fetch=async url=>{
  if(!String(url).startsWith('https://api.telegram.org/'))throw new Error('UNEXPECTED_NETWORK');
  return new Response('{"ok":true}');
 };
 try{r=await commit(3);}finally{globalThis.fetch=oldFetch;}
 assert.equal(r.status,200);
 assert.equal((await r.json()).queued,true);
 const manifest=JSON.parse(kv.store.get('m:'+id));
 assert.equal(manifest.parts,2);
 assert.equal(manifest.size,3);
 assert.equal(manifest.hashes.length,2);
 assert.ok(manifest.hashes.every(hash=>/^[a-f0-9]{64}$/.test(hash)));
 assert.equal(JSON.parse(kv.store.get('queue'))[0].cmd,'inboxfile');
});

test('built Cloudflare Worker serves the new file portal and required client assets',async()=>{
 const worker=(await import('../bot/single/worker.js')).default;
 const env={AQSA_LIVE_ENABLED:'1'};
 for(const route of ['/suhail-app/files.html','/suhail-app/files.css',
     '/suhail-app/src/files.mjs','/suhail-app/src/file-workflow.mjs']){
  const response=await worker.fetch(new Request('https://aqsa.example'+route),env,{});
  assert.equal(response.status,200,route);
  assert.match(response.headers.get('content-security-policy')??'',/default-src 'none'/);
  assert.ok((await response.text()).length>100);
 }
});
