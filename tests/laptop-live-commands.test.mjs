// أوامر اللابتوب انتقلت من الطابور القديم (KV) إلى مهام AQSA LIVE الموقّعة (D1، نوع laptop_command):
// Claude/Codex (bridge.py pc)، الموقع، البوت، وزر «اطبع» كلها تسوي مهمة؛ اللابتوب يسحبها بطلب موقّع وينفّذ دالة ثابتة.
// الحساس ما يوصل اللابتوب إلا بعد ✅ صاحب البوت بالتلغرام.
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../bot/single/worker.js';
import {sqliteD1} from './helpers/d1.mjs';
import {signDevice} from '../bot/cloudflare/aqsa-executor/crypto.mjs';
const ORIGIN='https://office.test',DEVICE_SECRET='device-secret-for-tests-only-0123456789abcdef';

// KV with binary values and get(type) like Cloudflare's
class FileKV{
 constructor(){this.map=new Map();}
 async get(k,o){
  const v=this.map.get(k);if(v===undefined)return null;
  const type=typeof o==='string'?o:o?.type;
  if(type==='json')return JSON.parse(typeof v==='string'?v:new TextDecoder().decode(v));
  if(type==='arrayBuffer'){const u=typeof v==='string'?new TextEncoder().encode(v):v;return u.buffer.slice(u.byteOffset,u.byteOffset+u.byteLength);}
  if(type==='stream')return new Blob([v]).stream();
  return typeof v==='string'?v:new TextDecoder().decode(v);
 }
 async put(k,v){this.map.set(k,typeof v==='string'?v:new Uint8Array(v instanceof ArrayBuffer?v:v.buffer.slice(v.byteOffset,v.byteOffset+v.byteLength)));}
 async delete(k){this.map.delete(k);}
 async list({prefix=''}={}){return {keys:[...this.map.keys()].filter(k=>k.startsWith(prefix)).map(name=>({name}))};}
}
function setup(extra={}){
 const {db,adapter}=sqliteD1();
 const kv=new FileKV();
 const env={AQSA_LIVE_ENABLED:'1',AQSA_LIVE_DB:adapter,OFFICE_KV:kv,AQSA_SESSION_SECRET:'s'.repeat(48),AQSA_COMPANY_ID:'aqsa-alfurat',
  AQSA_LIVE_ORIGIN:ORIGIN,OFFICE_PIN:'owner-pin-test',MANAGER_PIN:'manager-pin-test',PC_KEY:'pc-key-test',AQSA_DEVICE_ID:'office-laptop',AQSA_DEVICE_SECRET:DEVICE_SECRET,
  AQSA_DEVICE_OPS:'device_status,printer_list,laptop_command',TG_SECRET:'tg-secret',TG_TOKEN:'tok',OWNER_ID:'111',GAS_URL:'https://gas.test/exec',...extra};
 const sent=[];const realFetch=globalThis.fetch;
 globalThis.fetch=async(u,o={})=>{sent.push({url:String(u),body:o.body?JSON.parse(o.body):null});return new Response('{"ok":true}');};
 const call=(path,opts={})=>worker.fetch(new Request(ORIGIN+path,opts),env,{waitUntil(){}});
 const pc=async(op,args={})=>(await call('/pc/cmd',{method:'POST',headers:{'X-PC-Key':'pc-key-test','content-type':'application/json'},body:JSON.stringify({op,args})})).json();
 const result=async id=>(await call('/pc/result?id='+id,{headers:{'X-PC-Key':'pc-key-test'}})).json();
 const tgPress=(data,from='111')=>call('/',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':'tg-secret','content-type':'application/json'},
  body:JSON.stringify({update_id:1,callback_query:{id:'cb1',from:{id:Number(from)},data,message:{chat:{id:Number(from)},message_id:5,text:'طلب'}}})});
 const signed=async(path,body,isBytes=false)=>{
  const ts=String(Math.floor(Date.now()/1000)),nonce=crypto.randomUUID();
  const sig=await signDevice({secret:DEVICE_SECRET,method:'POST',path,body,timestamp:ts,nonce});
  return call(path,{method:'POST',headers:{'x-aqsa-device-id':'office-laptop','x-aqsa-timestamp':ts,'x-aqsa-nonce':nonce,'x-aqsa-signature':sig,
   'content-type':isBytes?'application/octet-stream':'application/json'},body});
 };
 const device=async(action,data={})=>{const r=await signed('/api/aqsa/v1/agent/'+action,JSON.stringify(data));return {status:r.status,body:action==='blob'&&r.ok?new Uint8Array(await r.arrayBuffer()):await r.json()};};
 const claimAck=async()=>{
  const c=(await device('claim')).body.job;if(!c)return null;
  const lease={job_id:c.job_id,lease_token:c.lease_token};
  assert.equal((await device('ack',lease)).status,200);
  return {job:c,lease};
 };
 const messages=()=>sent.filter(x=>x.url.endsWith('/sendMessage')).map(x=>x.body);
 return {db,env,kv,sent,call,pc,result,tgPress,signed,device,claimAck,messages,done(){globalThis.fetch=realFetch;db.close();}};
}

test('Claude «pc ls» → signed D1 job → laptop result → bridge reads it (old queue untouched)',async t=>{
 const k=setup();t.after(()=>k.done());
 await k.device('heartbeat');
 const sent=await k.pc('ls',{path:'G:\\My Drive\\أرشيف'});
 assert.equal(sent.ok,true);assert.match(sent.id,/^job-/);assert.ok(sent.seen>0,'last laptop signal comes from D1');
 assert.deepEqual(await k.result(sent.id),{ok:true,pending:true,state:'queued'});
 const {job,lease}=await k.claimAck();
 assert.equal(job.type,'laptop_command');assert.deepEqual(job.params,{op:'ls',args:{path:'G:\\My Drive\\أرشيف'}});
 const data={path:'G:\\My Drive\\أرشيف',items:[{name:'LMD-16',dir:true,size:0,modified:'2026-10-20 10:00'}]};
 assert.equal((await k.device('result',{...lease,state:'completed',result:{op:'ls',data}})).body.state,'completed');
 assert.deepEqual(await k.result(sent.id),{ok:true,data});
 assert.equal(await k.kv.get('queue'),null,'legacy queue never used');
 assert.equal(k.messages().length,0,'library results go back to Claude, not Telegram');
});

test('put: the file waits in KV, the job carries only its id, and only the lease holder can fetch it',async t=>{
 const k=setup();t.after(()=>k.done());
 const bytes=new TextEncoder().encode('عرض فني — مسودة');
 const sent=await k.pc('put',{path:'C:\\data\\a.txt',b64:Buffer.from(bytes).toString('base64')});
 assert.equal(sent.ok,true);
 const c=(await k.device('claim')).body.job;
 assert.equal(c.params.op,'put');assert.equal(c.params.args.b64,undefined,'no file content inside the job');
 assert.match(c.params.args.file,/^f[a-z0-9]{8,24}$/);assert.equal(c.params.args.size,bytes.length);
 const lease={job_id:c.job_id,lease_token:c.lease_token};
 assert.equal((await k.device('blob',lease)).status,409,'not before ACK');
 await k.device('ack',lease);
 assert.equal((await k.device('blob',{...lease,lease_token:'lease-'+crypto.randomUUID()})).status,409,'wrong lease refused');
 const got=await k.device('blob',lease);
 assert.equal(got.status,200);assert.deepEqual([...got.body],[...bytes]);
});

test('get: the laptop uploads the file bytes, the bridge gets b64 back like before',async t=>{
 const k=setup();t.after(()=>k.done());
 const sent=await k.pc('get',{path:'C:\\data\\كتاب.pdf'});
 const {job,lease}=await k.claimAck();
 const file=new Uint8Array([37,80,68,70,45,49,46,55,0,255]);
 const unsigned=await k.call('/api/aqsa/v1/agent/upload/'+job.job_id,{method:'POST',body:file});
 assert.equal(unsigned.status,401,'unsigned upload refused');
 const up=await k.signed('/api/aqsa/v1/agent/upload/'+job.job_id,file,true);
 assert.equal(up.status,200);assert.equal((await up.json()).size,file.length);
 const result={op:'get',data:{path:'C:\\data\\كتاب.pdf',name:'كتاب.pdf',size:file.length},blob:{name:'كتاب.pdf',size:file.length}};
 assert.equal((await k.device('result',{...lease,state:'completed',result})).status,200);
 const view=await k.result(sent.id);
 assert.equal(view.ok,true);assert.equal(view.data.name,'كتاب.pdf');
 assert.deepEqual([...Buffer.from(view.data.b64,'base64')],[...file]);
});

test('a long answer travels as result.json and comes back as normal data',async t=>{
 const k=setup();t.after(()=>k.done());
 const sent=await k.pc('find',{path:'G:\\My Drive',pattern:'*.pdf'});
 const {job,lease}=await k.claimAck();
 const full={hits:Array.from({length:3000},(_,i)=>({path:'G:\\My Drive\\ملف '+i+'.pdf',dir:false,size:i}))};
 const bytes=new TextEncoder().encode(JSON.stringify(full));
 assert.equal((await k.signed('/api/aqsa/v1/agent/upload/'+job.job_id,bytes,true)).status,200);
 await k.device('result',{...lease,state:'completed',result:{op:'find',data:{truncated:true},blob:{name:'result.json',size:bytes.length}}});
 assert.deepEqual((await k.result(sent.id)).data,full);
});

test('sensitive command waits for the owner ✅ in Telegram; the laptop cannot claim it before',async t=>{
 const k=setup();t.after(()=>k.done());
 const sent=await k.pc('screenshot');
 assert.equal(sent.awaiting_approval,true);
 assert.equal((await k.device('claim')).body.job,null,'not claimable before approval');
 const ask=k.messages().at(-1);
 assert.equal(ask.chat_id,'111');assert.match(ask.text,/صورة لشاشة اللابتوب/);
 const ok=ask.reply_markup.inline_keyboard[0][0].callback_data;assert.match(ok,/^lvok:apr-/);
 assert.equal(JSON.parse(await k.kv.get('ap:list'))[0].op,'screenshot','the app still lists it');
 await k.tgPress(ok,'222');
 assert.equal((await k.device('claim')).body.job,null,'someone else pressing does nothing');
 await k.tgPress(ok);
 assert.deepEqual(JSON.parse(await k.kv.get('ap:list')),[]);
 const {job}=await k.claimAck();
 assert.equal(job.params.op,'screenshot');
 await k.tgPress(ok);
 assert.equal(k.sent.filter(x=>x.url.endsWith('/answerCallbackQuery')).at(-1).body.text,'الطلب انعالج قبل','second tap is not a second approval');
});

test('owner ❌ ends the job with a clear reason',async t=>{
 const k=setup();t.after(()=>k.done());
 const sent=await k.pc('install',{name:'sumatra'});
 const no=k.messages().at(-1).reply_markup.inline_keyboard[0][1].callback_data;
 await k.tgPress(no);
 assert.equal((await k.device('claim')).body.job,null);
 assert.deepEqual(await k.result(sent.id),{ok:false,error:'صاحب البوت رفض الأمر',code:'REJECTED'});
});

test('site buttons, bot files and the print button all become laptop jobs',async t=>{
 const k=setup();t.after(()=>k.done());
 const site=await k.call('/office/cmd',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({pin:'owner-pin-test',cmd:'shutdown'})});
 assert.equal(site.status,200);
 const mgr=await k.call('/office/cmd',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({pin:'manager-pin-test',cmd:'shutdown'})});
 assert.equal(mgr.status,403,'the laptop stays Harith\'s');
 const push=await k.call('/office/push',{method:'POST',headers:{'X-Bot-Secret':'tg-secret','content-type':'application/json'},
  body:JSON.stringify({cmd:'printfile',name:'كتاب.pdf',chat:'333',b64:Buffer.from('%PDF-1.7').toString('base64')})});
 assert.equal((await push.json()).ok,true);
 await k.kv.put('pp:tok1',JSON.stringify({path:'G:\\My Drive\\حزمة.pdf',chats:['111']}));
 await k.tgPress('pcpr:tok1');
 const ops=[];
 for(let i=0;i<3;i++){const c=await k.claimAck();ops.push(c.job.params);await k.device('result',{...c.lease,state:'completed',result:{op:c.job.params.op,data:{done:true}}});}
 assert.deepEqual(ops.map(x=>x.op),['shutdown','printfile','printpath']);
 assert.equal(ops[1].args.chat,'333');assert.equal(ops[1].args.name,'كتاب.pdf');assert.match(ops[1].args.file,/^f/);
 assert.equal(ops[2].args.path,'G:\\My Drive\\حزمة.pdf');
 assert.equal(await k.kv.get('queue'),null);
});

test('a failed button command tells the owner why; a failed Claude command goes back to Claude only',async t=>{
 const k=setup();t.after(()=>k.done());
 await k.call('/office/cmd',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({pin:'owner-pin-test',cmd:'lock'})});
 let c=await k.claimAck();
 await k.device('result',{...c.lease,state:'failed',result:{code:'EXECUTION_FAILED',message:'الشاشة\nمقفولة'}});
 assert.match(k.messages().at(-1).text,/ما نفّذ «🔒 اقفل الشاشة»: الشاشة مقفولة/);
 const before=k.messages().length;
 const sent=await k.pc('print',{path:'C:\\x.pdf'});
 c=await k.claimAck();
 await k.device('result',{...c.lease,state:'failed',result:{code:'EXECUTION_FAILED',message:'المسار خارج المجلدات المسموحة'}});
 assert.equal(k.messages().length,before);
 assert.deepEqual(await k.result(sent.id),{ok:false,error:'المسار خارج المجلدات المسموحة',code:'EXECUTION_FAILED'});
});

test('only fixed commands with checked values are accepted',async t=>{
 const k=setup();t.after(()=>k.done());
 assert.equal((await k.pc('run',{cmd:'whoami'})).ok,false);
 assert.equal((await k.pc('open_url',{url:'file:///C:/Windows'})).ok,false);
 assert.equal((await k.pc('ls',{path:'C:\\a',extra:'x'})).ok,false);
 assert.equal((await k.pc('office',{op:'shell',path:'C:\\a.xlsx'})).ok,false);
 assert.equal((await k.pc('ls',{path:'C:\\a\u0000b'})).ok,false);
 assert.equal((await k.device('claim')).body.job,null,'nothing reached the queue');
});

test('without laptop_command in AQSA_DEVICE_OPS nothing is queued and the reason is explicit',async t=>{
 const k=setup({AQSA_DEVICE_OPS:'device_status,printer_list'});t.after(()=>k.done());
 const sent=await k.pc('ls',{path:'C:\\a'});
 assert.equal(sent.ok,false);assert.equal(sent.error,'LEGACY_KV_QUEUE_DISABLED');
 const site=await k.call('/office/cmd',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({pin:'owner-pin-test',cmd:'lock'})});
 assert.equal(site.status,503);
});

test('phase 3: document edit commands reach the laptop as fixed office ops, with their arguments intact',async t=>{
 const k=setup();t.after(()=>k.done());
 await k.device('heartbeat');
 const sha='a'.repeat(64),ops=[{op:'set_date',new:'30/10'},{op:'reprice',table:0,row:2,field:'unit',value:13000}];
 for(const args of [
  {op:'doc_paras',path:'G:\\My Drive\\كتاب.docx'},
  {op:'doc_edit',path:'G:\\My Drive\\كتاب.docx',ops,expect:sha,request:'req-12345678',dry:false,note:'تعديل'},
  {op:'doc_revert',path:'G:\\My Drive\\كتاب.docx',expect:sha,request:'req-12345679'},
  {op:'doc_versions',path:'G:\\My Drive\\كتاب.docx'},{op:'doc_preview',path:'G:\\My Drive\\كتاب.docx'},
  {op:'pdf_delete_pages',path:'G:\\a.pdf',out:'G:\\a (معدّل).pdf',pages:'2,4'},
  {op:'pdf_crop',path:'G:\\a.pdf',out:'G:\\a (قص).pdf',left:10,right:10,top:0,bottom:0}
 ]){
  const sent=await k.pc('office',args);
  assert.equal(sent.ok,true,args.op);
  const c=await k.claimAck();
  assert.deepEqual(c.job.params,{op:'office',args},args.op);
  await k.device('result',{...c.lease,state:'completed',result:{op:'office',data:{ok:true}}});
 }
 assert.equal((await k.pc('office',{op:'doc_edit_everything',path:'G:\\كتاب.docx'})).ok,false);
 assert.equal((await k.pc('office',{op:'doc_edit',path:'G:\\a\u0000.docx',ops})).ok,false);
 assert.equal(k.messages().length,0,'editing a letter never needs a Telegram approval and never prints');
});
