// لابتوب حارث (المصنع) جهاز ثاني بـ AQSA LIVE: مهامه laptop_command ويه target=factory، ولابتوب المكتب (الطباعة) ما يشوفها،
// والمصنع ما يشوف أوامر المكتب. الحساس (بناء رسمي، تنصيب، تحديث الكود) ينتظر ✅ صاحب البوت بالتلغرام.
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../bot/single/worker.js';
import {sqliteD1} from './helpers/d1.mjs';
import {signDevice} from '../bot/cloudflare/aqsa-executor/crypto.mjs';
const ORIGIN='https://office.test',DEVICE_SECRET='device-secret-for-tests-only-0123456789abcdef',FACTORY_SECRET='factory-secret-for-tests-only-0123456789abcdef';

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
  AQSA_DEVICE_OPS:'device_status,printer_list,laptop_command',AQSA_FACTORY_DEVICE_ID:'harith-laptop',AQSA_FACTORY_DEVICE_SECRET:FACTORY_SECRET,TG_SECRET:'tg-secret',TG_TOKEN:'tok',OWNER_ID:'111',GAS_URL:'https://gas.test/exec',...extra};
 const sent=[];const realFetch=globalThis.fetch;
 globalThis.fetch=async(u,o={})=>{sent.push({url:String(u),body:o.body?JSON.parse(o.body):null});return new Response('{"ok":true}');};
 const call=(path,opts={})=>worker.fetch(new Request(ORIGIN+path,opts),env,{waitUntil(){}});
 const pc=async(op,args={},target)=>(await call('/pc/cmd',{method:'POST',headers:{'X-PC-Key':'pc-key-test','content-type':'application/json'},body:JSON.stringify({op,args,...(target?{target}:{})})})).json();
 const result=async id=>(await call('/pc/result?id='+id,{headers:{'X-PC-Key':'pc-key-test'}})).json();
 const tgPress=(data,from='111')=>call('/',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':'tg-secret','content-type':'application/json'},
  body:JSON.stringify({update_id:1,callback_query:{id:'cb1',from:{id:Number(from)},data,message:{chat:{id:Number(from)},message_id:5,text:'طلب'}}})});
 const signed=async(path,body,isBytes=false,who='office-laptop')=>{
  const ts=String(Math.floor(Date.now()/1000)),nonce=crypto.randomUUID();
  const sig=await signDevice({secret:who==='office-laptop'?DEVICE_SECRET:FACTORY_SECRET,method:'POST',path,body,timestamp:ts,nonce});
  return call(path,{method:'POST',headers:{'x-aqsa-device-id':who,'x-aqsa-timestamp':ts,'x-aqsa-nonce':nonce,'x-aqsa-signature':sig,
   'content-type':isBytes?'application/octet-stream':'application/json'},body});
 };
 const device=async(action,data={},who)=>{const r=await signed('/api/aqsa/v1/agent/'+action,JSON.stringify(data),false,who);return {status:r.status,body:action==='blob'&&r.ok?new Uint8Array(await r.arrayBuffer()):await r.json()};};
 const claimAck=async(who)=>{
  const c=(await device('claim',{},who)).body.job;if(!c)return null;
  const lease={job_id:c.job_id,lease_token:c.lease_token};
  assert.equal((await device('ack',lease,who)).status,200);
  return {job:c,lease};
 };
 const messages=()=>sent.filter(x=>x.url.endsWith('/sendMessage')).map(x=>x.body);
 return {db,env,kv,sent,call,pc,result,tgPress,signed,device,claimAck,messages,done(){globalThis.fetch=realFetch;db.close();}};
}


const F='harith-laptop';
test('a factory job goes only to Harith\'s laptop, with its PDF, and comes back to the bridge',async t=>{
 const k=setup();t.after(()=>k.done());
 const pdf=new TextEncoder().encode('%PDF-1.4 tender');
 const sent=await k.pc('tender_study',{name:'دعوة.pdf',b64:Buffer.from(pdf).toString('base64')},'factory');
 assert.equal(sent.ok,true,JSON.stringify(sent));
 assert.equal((await k.device('claim')).body.job,null,'the office laptop never sees factory work');
 const {job,lease}=await k.claimAck(F);
 assert.equal(job.params.target,'factory');assert.equal(job.params.op,'tender_study');assert.match(job.params.args.file,/^f[a-z0-9]+$/);
 const blob=await k.device('blob',lease,F);
 assert.equal(blob.status,200);assert.deepEqual([...blob.body],[...pdf]);
 const data={status:'human_review_required',recipe_id:'lmd',authorized_to_build:false};
 assert.equal((await k.device('result',{...lease,state:'completed',result:{op:'tender_study',data}},F)).body.state,'completed');
 assert.deepEqual(await k.result(sent.id),{ok:true,data});
});

test('office jobs stay on the office laptop; printing is not a factory command',async t=>{
 const k=setup();t.after(()=>k.done());
 assert.equal((await k.pc('ls',{path:'G:\\My Drive'})).ok,true);
 assert.equal((await k.device('claim',{},F)).body.job,null,'the factory never claims office work');
 assert.equal((await k.claimAck()).job.params.op,'ls');
 assert.equal((await k.pc('print',{path:'C:\\x.pdf'},'factory')).ok,false);
 assert.equal((await k.pc('printfile',{path:'C:\\x.pdf'},'factory')).ok,false);
});

test('sensitive factory commands wait for the owner in Telegram, then only the factory runs them',async t=>{
 const k=setup();t.after(()=>k.done());
 const sent=await k.pc('install',{name:'libreoffice'},'factory');
 assert.equal(sent.ok,true);assert.equal(sent.awaiting_approval,true);
 assert.equal((await k.device('claim',{},F)).body.job,null,'nothing runs before ✅');
 const ask=k.messages().at(-1);
 assert.match(ask.text,/لابتوب حارث/);
 const button=ask.reply_markup.inline_keyboard[0][0].callback_data;
 assert.equal((await k.tgPress(button)).status,200);
 assert.equal((await k.device('claim')).body.job,null,'approved factory work still never reaches the office laptop');
 const {job}=await k.claimAck(F);
 assert.equal(job.params.op,'install');assert.equal(job.params.target,'factory');
});

test('official builds need approval and a manager decision field; bad arguments are refused before queueing',async t=>{
 const k=setup();t.after(()=>k.done());
 const args={source:'H:\\My Drive\\د.pdf',config:{date:'1/11/2026'},templates:'H:\\t',out:'H:\\o'};
 assert.equal((await k.pc('tender_official',args,'factory')).ok,false,'decision is required');
 const ok=await k.pc('tender_official',{...args,decision:'R261101-001 ندخل'},'factory');
 assert.equal(ok.ok,true);assert.equal(ok.awaiting_approval,true);
 assert.equal((await k.pc('tender_build',{...args,config:'not an object'},'factory')).ok,false);
});

test('card G: the package checker is a plain read-only factory command (no Telegram approval)',async t=>{
 const k=setup();t.after(()=>k.done());
 const r=await k.pc('tender_check',{path:'H:\\My Drive\\حزمة'},'factory');
 assert.equal(r.ok,true);assert.notEqual(r.awaiting_approval,true);
 assert.equal((await k.pc('tender_check',{path:'H:\\x',extra:1},'factory')).ok,false,'unknown arguments refused');
 assert.equal((await k.pc('tender_check',{path:'G:\\x'})).ok,false,'not an office-laptop command');
});

test('without the factory keys nothing is queued for it, and the office keeps working',async t=>{
 const k=setup({AQSA_FACTORY_DEVICE_ID:undefined,AQSA_FACTORY_DEVICE_SECRET:undefined});t.after(()=>k.done());
 const r=await k.pc('status',{},'factory');
 assert.equal(r.ok,false);assert.match(r.error,/لابتوب حارث/);
 assert.equal((await k.pc('ls',{path:'G:\\x'})).ok,true);
});

test('the factory key must differ from the office key',async t=>{
 const k=setup({AQSA_FACTORY_DEVICE_SECRET:DEVICE_SECRET});t.after(()=>k.done());
 assert.equal((await k.pc('status',{},'factory')).ok,false);
});

test('the manager PIN cannot drive Harith\'s laptop from the site',async t=>{
 const k=setup();t.after(()=>k.done());
 const post=pin=>k.call('/office/pc',{method:'POST',headers:{'X-Office-Pin':pin,'content-type':'application/json'},body:JSON.stringify({op:'status',args:{},target:'factory'})});
 assert.equal((await post('manager-pin-test')).status,403);
 assert.equal((await post('owner-pin-test')).status,200);
});

test('card H: local condenser file jobs are factory-only, signed, and never print or require owner-paid AI',async t=>{
 const k=setup();t.after(()=>k.done());
 const pdf=new TextEncoder().encode('%PDF-1.4 synthetic');
 const sent=await k.pc('tender_condense',{name:'synthetic.pdf',b64:Buffer.from(pdf).toString('base64'),
  kind:'general',ocr:'none'},'factory');
 assert.equal(sent.ok,true,JSON.stringify(sent));
 assert.notEqual(sent.awaiting_approval,true);
 assert.equal((await k.device('claim')).body.job,null,'office device cannot claim the condenser');
 const {job,lease}=await k.claimAck(F);
 assert.equal(job.params.op,'tender_condense');
 assert.equal(job.params.target,'factory');
 assert.equal(job.params.args.ocr,'none');
 const blob=await k.device('blob',lease,F);
 assert.deepEqual([...blob.body],[...pdf]);
 const out={complete:false,missing_ocr_pages:[1],stats:{saved_pct_approx:0},summary:'/drive/summary.md'};
 assert.equal((await k.device('result',{...lease,state:'completed',result:{op:'tender_condense',data:out}},F)).status,200);
 assert.deepEqual((await k.result(sent.id)).data,out);
 assert.equal((await k.pc('tender_condense',{path:'H:/x.pdf'},'office')).ok,false);
 assert.equal((await k.pc('tender_condense',{name:'bad.pdf',b64:Buffer.from(pdf).toString('base64'),evil:1},'factory')).ok,false);
});
