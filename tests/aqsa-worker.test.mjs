import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../bot/single/worker.js';
const ctx={waitUntil(){}};
test('AQSA LIVE is disabled without explicit environment flag',async()=>{
 const r=await worker.fetch(new Request('https://office.test/api/aqsa/v1/tenders'),{},ctx);assert.equal(r.status,503);
});
test('mounted UI assets are lightweight, same-origin and microphone opt-in',async()=>{
 const r=await worker.fetch(new Request('https://office.test/aqsa-live/'),{AQSA_LIVE_ENABLED:'1'},ctx);
 assert.equal(r.status,200);assert.match(await r.text(),/سُهيل/);assert.match(r.headers.get('Permissions-Policy'),/microphone=\(self\)/);
 const js=await worker.fetch(new Request('https://office.test/aqsa-live/src/app.mjs'),{AQSA_LIVE_ENABLED:'1'},ctx);assert.equal(js.status,200);
});
test('missing durable queue and auth configuration fail closed with JSON',async()=>{
 const r=await worker.fetch(new Request('https://office.test/api/aqsa/v1/tenders'),{AQSA_LIVE_ENABLED:'1'},ctx);assert.equal(r.status,503);assert.equal((await r.json()).error,'LIVE_NOT_CONFIGURED');
});
test('generated Worker remains independently importable as one file',async()=>{
 const {mkdtemp,readFile,writeFile,rm}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const {join}=await import('node:path');const {pathToFileURL}=await import('node:url');
 const dir=await mkdtemp(join(tmpdir(),'aqsa-single-'));
 try{const path=join(dir,'worker.mjs');await writeFile(path,await readFile(new URL('../bot/single/worker.js',import.meta.url)));const m=await import(pathToFileURL(path));const r=await m.default.fetch(new Request('https://office.test/healthz'),{},ctx);assert.equal(r.status,200);}finally{await rm(dir,{recursive:true,force:true});}
});
test('real Worker PIN session reads original cached tenders with correct source mapping, no external calls',async()=>{
 const {sqliteD1,MemoryKV}=await import('./helpers/d1.mjs');const {db,adapter}=sqliteD1();
 const kv=new MemoryKV({itp:JSON.stringify({at:Date.now(),items:[{id:'ITP-1',title:'اختبار ربط المصدر',entity:'جهة اختبار',gov:'كركوك',close:'2099-01-01 13:00',type:'works'},{id:'BAD',title:'',close:''}]})});
 const env={AQSA_LIVE_ENABLED:'1',AQSA_LIVE_DB:adapter,OFFICE_KV:kv,AQSA_SESSION_SECRET:'s'.repeat(40),AQSA_COMPANY_ID:'aqsa-alfurat',AQSA_LIVE_ORIGIN:'https://office.test',OFFICE_PIN:'test-pin'};
 const realFetch=globalThis.fetch;globalThis.fetch=async()=>{throw Error('external call')};
 try{
 const call=(path,opts={})=>worker.fetch(new Request(env.AQSA_LIVE_ORIGIN+path,opts),env,ctx);
 assert.equal((await call('/api/aqsa/v1/tenders')).status,401);
 const login=await call('/api/aqsa/v1/session/login',{method:'POST',headers:{origin:env.AQSA_LIVE_ORIGIN},body:JSON.stringify({pin:'test-pin'})});assert.equal(login.status,200);
 const cookie=login.headers.get('set-cookie').split(';')[0];const response=await call('/api/aqsa/v1/tenders',{headers:{cookie}});assert.equal(response.status,200);
 const data=await response.json();assert.equal(data.items.length,1,'record without title/closing date is left out, not guessed');
 assert.equal(data.items[0].governorate,'Kirkuk');assert.equal(data.items[0].closing_date,'2099-01-01');assert.equal(data.items[0].source_url,'https://itp.iq/BUSINESS/tenders/ITP-1');assert.equal(data.items[0].source_verified,false);assert.equal(data.items[0].is_mock,false);
 assert.equal((await call('/api/aqsa/v1/assistant/turn',{method:'POST',headers:{cookie},body:'{}'})).status,403);
 }finally{globalThis.fetch=realFetch;db.close();}
});
test('company not in the generated reference keeps LIVE closed',async()=>{
 const env={AQSA_LIVE_ENABLED:'1',AQSA_LIVE_DB:{prepare(){throw Error('no')},batch(){}},OFFICE_KV:{get:async()=>null},AQSA_SESSION_SECRET:'s'.repeat(40),AQSA_COMPANY_ID:'DEMO_CO_A',AQSA_LIVE_ORIGIN:'https://office.test'};
 const r=await worker.fetch(new Request('https://office.test/api/aqsa/v1/tenders'),env,ctx);assert.equal((await r.json()).error,'LIVE_NOT_CONFIGURED');
});
test('short Arabic link /suhail opens the same interface',async()=>{
 const r=await worker.fetch(new Request('https://office.test/suhail'),{AQSA_LIVE_ENABLED:'1'},ctx);
 assert.equal(r.status,302);assert.equal(new URL(r.headers.get('location')).pathname,'/suhail-app/');
});
test('a session secret shorter than 32 characters closes LIVE with JSON instead of crashing',async()=>{
 const env={AQSA_LIVE_ENABLED:'1',AQSA_LIVE_DB:{prepare(){throw Error('no')},batch(){}},OFFICE_KV:{get:async()=>null},AQSA_SESSION_SECRET:'short-secret',AQSA_COMPANY_ID:'aqsa-alfurat',AQSA_LIVE_ORIGIN:'https://office.test'};
 const r=await worker.fetch(new Request('https://office.test/api/aqsa/v1/tenders'),env,ctx);
 assert.equal(r.status,503);assert.equal((await r.json()).error,'SESSION_SECRET_TOO_SHORT');
});
test('legacy HQ links to Suhail and to talking through the laptop',async()=>{
 const html=await (await worker.fetch(new Request('https://office.test/hq'),{},ctx)).text();
 assert.match(html,/data-page="suhail"/);assert.match(html,/id="page-suhail"/);assert.match(html,/data-page="office"/);assert.match(html,/data-link="\/office#laptop"/);
 assert.match(html,/director-mode/,'manager lands on Suhail with no menus');
});
test('one app, many origins during the move: listed origins work, others are refused',async()=>{
 const {sqliteD1,MemoryKV}=await import('./helpers/d1.mjs');const {db,adapter}=sqliteD1();
 const env={AQSA_LIVE_ENABLED:'1',AQSA_LIVE_DB:adapter,OFFICE_KV:new MemoryKV({itp:JSON.stringify({at:Date.now(),items:[]})}),AQSA_SESSION_SECRET:'s'.repeat(40),AQSA_COMPANY_ID:'aqsa-alfurat',
  AQSA_LIVE_ORIGIN:'https://aqsaalfurat.com, https://aqsa-bot.companyaqsaalfurat.workers.dev',OFFICE_PIN:'test-pin'};
 const login=o=>worker.fetch(new Request(o+'/api/aqsa/v1/session/login',{method:'POST',headers:{origin:o},body:JSON.stringify({pin:'test-pin'})}),env,ctx);
 assert.equal((await login('https://aqsaalfurat.com')).status,200);
 assert.equal((await login('https://aqsa-bot.companyaqsaalfurat.workers.dev')).status,200);
 assert.equal((await login('https://evil.example')).status,403);
 db.close();
});
test('canonical domain redirect moves only pages, never APIs, bot webhooks or the laptop queue',async()=>{
 const env={AQSA_LIVE_ENABLED:'1',CANONICAL_ORIGIN:'https://aqsaalfurat.com',OFFICE_PIN:'p',TG_SECRET:'t',OFFICE_KV:{get:async()=>null,put:async()=>{}}};
 const at=(path,method='GET')=>worker.fetch(new Request('https://aqsa-bot.companyaqsaalfurat.workers.dev'+path,{method}),env,ctx);
 for(const p of ['/','/office','/nexus','/suhail','/aqsa-live/','/admin']){const r=await at(p);assert.equal(r.status,301,p);assert.equal(r.headers.get('location'),'https://aqsaalfurat.com'+p);}
 for(const p of ['/office/poll','/office/api','/api/aqsa/v1/tenders','/pc/result','/healthz','/app/office3d.js','/aqsa-live/src/app.mjs'])assert.notEqual((await at(p)).status,301,p);
 assert.notEqual((await at('/','POST')).status,301,'Telegram webhook POST / is never redirected');
 const same=await worker.fetch(new Request('https://aqsaalfurat.com/'),env,ctx);assert.equal(same.status,200);
 const off=await worker.fetch(new Request('https://aqsa-bot.companyaqsaalfurat.workers.dev/'),{AQSA_LIVE_ENABLED:'1'},ctx);assert.equal(off.status,200,'no redirect unless CANONICAL_ORIGIN is set');
});
test('Suhail may be framed only by the same app origin',async()=>{
 const r=await worker.fetch(new Request('https://office.test/aqsa-live/'),{AQSA_LIVE_ENABLED:'1'},ctx);
 assert.equal(r.headers.get('x-frame-options'),'SAMEORIGIN');assert.match(r.headers.get('content-security-policy'),/frame-ancestors 'self'/);
 const hq=await worker.fetch(new Request('https://office.test/hq'),{},ctx);
 assert.match(hq.headers.get('Content-Security-Policy'),/frame-src 'self'/);assert.match(hq.headers.get('Permissions-Policy'),/microphone=\(self\)/);
});
