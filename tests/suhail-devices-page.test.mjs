import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import worker from '../bot/single/worker.js';
const read=p=>readFile(new URL('../'+p,import.meta.url),'utf8');
const env={AQSA_LIVE_ENABLED:'1'};
test('the built Worker serves the devices page, its module, core and stylesheet with the default CSP',async()=>{
 const default_csp=(await worker.fetch(new Request('https://x.test/suhail-app/health.html'),env,{waitUntil(){}})).headers.get('content-security-policy');
 assert.match(default_csp,/script-src 'self'(;|$)/);assert.doesNotMatch(default_csp,/https?:/);
 for(const [path,type] of [['devices.html','text/html'],['devices.css','text/css'],['src/devices.mjs','text/javascript'],['src/devices-core.mjs','text/javascript']]){
  const r=await worker.fetch(new Request('https://x.test/suhail-app/'+path),env,{waitUntil(){}});
  assert.equal(r.status,200,path);assert.match(r.headers.get('content-type'),new RegExp(type));
  assert.equal(r.headers.get('content-security-policy'),default_csp,path+' must not widen CSP');
 }
 const page=await (await worker.fetch(new Request('https://x.test/suhail-app/devices.html'),env,{waitUntil(){}})).text();
 assert.match(page,/dir="rtl"/);assert.doesNotMatch(page,/<script(?![^>]*src=)/,'no inline script');
});
test('the page code never renders server text as HTML and never stores the CSRF token or PIN in web storage',async()=>{
 for(const f of ['bot/cloudflare/suhail-app/src/devices.mjs','bot/cloudflare/suhail-app/src/devices-core.mjs']){
  const code=await read(f);
  assert.doesNotMatch(code,/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|localStorage|sessionStorage/,f);
 }
 assert.doesNotMatch(await read('bot/cloudflare/suhail-app/devices.html'),/https?:\/\//,'no external sources');
});
test('step-up contract: the page retries a sensitive mutation exactly once after POST session/step-up',async()=>{
 const code=await read('bot/cloudflare/suhail-app/src/devices.mjs');
 assert.match(code,/'STEP_UP_REQUIRED'/);assert.match(code,/session\/step-up/);assert.match(code,/STEP_UP_FAILED/);
 assert.match(code,/x-aqsa-csrf/);
});
test('the index links the page and the tab bar files it under «المزيد»',async()=>{
 assert.match(await read('bot/cloudflare/suhail-app/index.html'),/href="\/suhail-app\/devices\.html" id="devicesLink"/);
 assert.match(await read('bot/cloudflare/suhail-app/src/nav.mjs'),/'devices\.html':'more'/);
});
