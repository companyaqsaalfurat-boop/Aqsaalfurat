// V3-8 «حوّل»: الرابط الرئيسي وواجهة سُهيل القديمة يفتحون التطبيق الجديد بس إذا العلمين شغالين.
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../bot/single/worker.js';

const ctx={waitUntil(){},passThroughOnException(){}};
const get=(path,env)=>worker.fetch(new Request('https://office.test'+path),env,ctx);
const ON={AQSA_LIVE_ENABLED:'1',AQSA_APP_V3_ENABLED:'1',AQSA_APP_V3_HOME:'1'};

test('مطفي: / وواجهة سُهيل مثل قبل (ماكو تحويل)',async()=>{
 for(const env of [{},{AQSA_APP_V3_ENABLED:'1'},{AQSA_APP_V3_HOME:'1'}]){
  const r=await get('/',env);
  assert.notEqual(r.headers.get('location'),'https://office.test/app/');
 }
});
test('/ صار صفحة الشركة وما يتحول للتطبيق حتى والعلمين شغالين',async()=>{
 const r=await get('/',ON);
 assert.equal(r.status,200);assert.equal(r.headers.get('location'),null);
 assert.match(await r.text(),/المدير المفوض/);
});
test('شغال: /suhail-app/ ودخولها يروحون للتطبيق الجديد',async()=>{
 for(const p of ['/suhail-app','/suhail-app/','/suhail-app/index.html','/suhail-app/login.html','/suhail','/suhail/']){
  const r=await get(p,ON);
  assert.equal(r.status,302,p);assert.equal(r.headers.get('location'),'https://office.test/app/',p);
 }
});
test('شغال: الشاشات الفرعية القديمة ما تتحول (أدواتي يربطها)',async()=>{
 for(const p of ['/suhail-app/study.html','/suhail-app/archive.html','/suhail-app/devices.html']){
  const r=await get(p,ON);
  assert.notEqual(r.headers.get('location'),'https://office.test/app/',p);
 }
});
test('POST على / ما يتحول (البوت والطلبات)',async()=>{
 const r=await worker.fetch(new Request('https://office.test/',{method:'POST',body:'{}'}),ON,ctx);
 assert.notEqual(r.headers.get('location'),'https://office.test/app/');
});
