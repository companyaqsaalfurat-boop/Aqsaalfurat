// بطاقة D 6: العلم BOT_IN_WORKER. مطفي = الوسيط يحوّل لـ Apps Script مثل قبل؛ مفعّل = يمسكه بنفسه.
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../bot/single/worker.js';
import {botHarness,STAFF,MANAGER,OWNER} from './helpers/bot-fakes.mjs';

test('flag off (default): every update still goes to Apps Script, nothing written to D1',async t=>{
 const k=await botHarness({worker,extra:{BOT_IN_WORKER:undefined}});t.after(()=>k.done());
 await k.text(STAFF,'/start');
 assert.equal(k.gas.length,1);assert.match(k.gas[0],/"\/start"/);
 assert.equal(k.messages().length,0,'worker did not answer by itself');
 const api=await k.api({action:'list'});
 assert.deepEqual(api,{ok:false,error:'BOT_IN_WORKER_OFF'});
});

test('flag on: the worker answers, Apps Script gets nothing',async t=>{
 const k=await botHarness({worker});t.after(()=>k.done());
 await k.text(STAFF,'/start');
 assert.equal(k.gas.length,0);
 assert.match(k.last(STAFF).text,/شنو تحتاج/);
});

test('flag on: buttons the worker already owned (off:status) are not double-handled',async t=>{
 const k=await botHarness({worker});t.after(()=>k.done());
 await k.press(OWNER,'off:status');
 assert.equal(k.gas.length,0);
 assert.ok(!k.messages(OWNER).some(m=>/المكتب لحارث بس|📤 انرسل للابتوب/.test(m.text||'')),'aqsa-bot did not also run it');
});

test('flag on: new-tender alert reaches the manager directly (no Apps Script notify)',async t=>{
 const k=await botHarness({worker,extra:{ITP_ALERTS:'1'}});t.after(()=>k.done());
 await k.kv.put('itp:seen','["old"]');await k.kv.put('itp:at','0');
 const real=globalThis.fetch;
 globalThis.fetch=async(u,o)=>String(u).includes('itp.iq')?new Response(JSON.stringify({data:[{tenderId:'n1',status:'Published',title:'مناقصة كركوك جديدة',closeDate:new Date(Date.now()+5*864e5).toISOString(),organization:{name:'كهرباء كركوك'}}]})):real(u,o);
 t.after(()=>{globalThis.fetch=real;});
 await worker.scheduled({},k.env,{waitUntil(p){return p;}});
 await new Promise(r=>setTimeout(r,50));
 assert.equal(k.gas.length,0);
 assert.match(k.last(MANAGER).text,/مناقصات جديدة بالمنصة/);
});

test('flag on: /office/data?what=requests reads D1',async t=>{
 const k=await botHarness({worker,extra:{OFFICE_PIN:'pin'}});t.after(()=>k.done());
 await k.text(STAFF,'طلب');await k.press(STAFF,'loose:ask');await k.press(STAFF,'files:done');
 const r=await worker.fetch(new Request('https://office.test/office/data?what=requests',{headers:{'X-Office-Pin':'pin'}}),k.env,{waitUntil(){}});
 const j=await r.json();
 assert.equal(j.ok,true);assert.equal(j.items.length,1);assert.equal(j.items[0].requester,'اسم333');assert.equal(j.items[0].chat_id,undefined,'no telegram ids');
});
