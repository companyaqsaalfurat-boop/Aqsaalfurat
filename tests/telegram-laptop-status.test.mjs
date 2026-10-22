// «💻 حالة اللابتوب» من التلغرام: تمر بمهمة AQSA LIVE موقّعة (D1)، مو الطابور القديم، والجواب يوصل لصاحب البوت.
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../bot/single/worker.js';
import {sqliteD1,MemoryKV} from './helpers/d1.mjs';
import {signDevice} from '../bot/cloudflare/aqsa-executor/crypto.mjs';
const ORIGIN='https://office.test',DEVICE_SECRET='device-secret-for-tests-only-0123456789abcdef';
function setup(extra={}){
 const {db,adapter}=sqliteD1();
 const env={AQSA_LIVE_ENABLED:'1',AQSA_LIVE_DB:adapter,OFFICE_KV:new MemoryKV({}),AQSA_SESSION_SECRET:'s'.repeat(48),AQSA_COMPANY_ID:'aqsa-alfurat',
  AQSA_LIVE_ORIGIN:ORIGIN,OFFICE_PIN:'owner-pin-test',AQSA_DEVICE_ID:'office-laptop',AQSA_DEVICE_SECRET:DEVICE_SECRET,
  AQSA_DEVICE_OPS:'device_status,printer_list',TG_SECRET:'tg-secret',TG_TOKEN:'tok',OWNER_ID:'111',GAS_URL:'https://gas.test/exec',...extra};
 const sent=[];const realFetch=globalThis.fetch;
 globalThis.fetch=async(u,o={})=>{sent.push({url:String(u),body:o.body?JSON.parse(o.body):null});return new Response('{"ok":true}');};
 const call=(path,opts={})=>worker.fetch(new Request(ORIGIN+path,opts),env,{waitUntil(){}});
 const press=(from='111')=>call('/',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':'tg-secret','content-type':'application/json'},
  body:JSON.stringify({update_id:1,callback_query:{id:'cb1',from:{id:Number(from)},data:'off:status',message:{chat:{id:Number(from)},message_id:5}}})});
 const device=async(action,data={})=>{
  const path='/api/aqsa/v1/agent/'+action,raw=JSON.stringify(data),ts=String(Math.floor(Date.now()/1000)),nonce=crypto.randomUUID();
  const sig=await signDevice({secret:DEVICE_SECRET,method:'POST',path,body:raw,timestamp:ts,nonce});
  const r=await call(path,{method:'POST',headers:{'x-aqsa-device-id':'office-laptop','x-aqsa-timestamp':ts,'x-aqsa-nonce':nonce,'x-aqsa-signature':sig},body:raw});
  return {status:r.status,body:await r.json()};};
 const messages=()=>sent.filter(x=>x.url.endsWith('/sendMessage')).map(x=>x.body);
 return {db,env,sent,press,device,messages,done(){globalThis.fetch=realFetch;db.close();}};
}
test('owner button → D1 job (not legacy queue, not Apps Script) → laptop result → Telegram message',async t=>{
 const k=setup();t.after(()=>k.done());
 assert.equal((await k.device('heartbeat')).status,200);
 assert.equal((await k.press()).status,200);
 assert.ok(!k.sent.some(x=>x.url.startsWith('https://gas.test')),'not forwarded to Apps Script');
 assert.equal(await k.env.OFFICE_KV.get('queue'),null,'legacy queue untouched');
 assert.match(k.messages().at(-1).text,/طلبت حالة اللابتوب/);
 const claim=await k.device('claim');assert.equal(claim.body.job.type,'device_status');
 const lease={job_id:claim.body.job.job_id,lease_token:claim.body.job.lease_token};
 assert.equal((await k.device('ack',lease)).status,200);
 const result={computer:'DESKTOP-59B2ABG',version:'1.9',battery:'87%',default_printer:'EPSON WF-5620',word:true,python:true,google_drive:true,print_waiting:0,disks:[{drive:'C:',free_gb:120}]};
 assert.equal((await k.device('result',{...lease,state:'completed',result})).body.state,'completed');
 const last=k.messages().at(-1);
 assert.equal(last.chat_id,'111');
 assert.match(last.text,/حالة اللابتوب/);assert.match(last.text,/1\.9/);assert.match(last.text,/EPSON WF-5620/);assert.match(last.text,/C:/);
});
test('other users cannot queue laptop jobs',async t=>{
 const k=setup();t.after(()=>k.done());
 await k.press('222');
 assert.equal((await k.device('claim')).body.job??null,null);
 assert.equal(k.messages().length,0);
});
test('device_status not enabled → clear message, nothing queued',async t=>{
 const k=setup({AQSA_DEVICE_OPS:'printer_list'});t.after(()=>k.done());
 await k.press();
 assert.match(k.messages().at(-1).text,/AQSA_DEVICE_OPS/);
 assert.equal((await k.device('claim')).body.job??null,null);
});
test('laptop offline → owner told the request waits',async t=>{
 const k=setup();t.after(()=>k.done());
 await k.press();
 assert.match(k.messages().at(-1).text,/مو متصل/);
});
