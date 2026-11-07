// حارث يرفع ويطبع من الموقع بجلسته بدون رمز المكتب؛ المدير والمجهول ينرفضون؛ الرمز القديم يبقى يشتغل.
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../bot/single/worker.js';
import {sqliteD1} from './helpers/d1.mjs';
const ORIGIN='https://office.test',DEVICE_SECRET='device-secret-for-tests-only-0123456789abcdef';
function setup(){
 const {db,adapter}=sqliteD1();
 class KV{ // keeps bytes as ArrayBuffer like Workers KV
 constructor(){this.map=new Map();}
 async get(k,o){const v=this.map.get(k)??null;if(v===null)return null;
  if(o?.type==='arrayBuffer')return v instanceof ArrayBuffer?v:new TextEncoder().encode(String(v)).buffer;
  if(o?.type==='json')return JSON.parse(v);return typeof v==='string'?v:new TextDecoder().decode(v);}
 async put(k,v){this.map.set(k,v instanceof Uint8Array?v.buffer.slice(v.byteOffset,v.byteOffset+v.byteLength):v);}
 async delete(k){this.map.delete(k);}
 async list({prefix=''}={}){return {keys:[...this.map.keys()].filter(k=>k.startsWith(prefix)).map(name=>({name}))};}
}
 const kv=new KV();
 const env={AQSA_LIVE_ENABLED:'1',AQSA_LIVE_DB:adapter,OFFICE_KV:kv,AQSA_SESSION_SECRET:'s'.repeat(48),AQSA_COMPANY_ID:'aqsa-alfurat',
  AQSA_LIVE_ORIGIN:ORIGIN,OFFICE_PIN:'owner-pin-test',MANAGER_PIN:'manager-pin-test',AQSA_DEVICE_ID:'office-laptop',AQSA_DEVICE_SECRET:DEVICE_SECRET,
  AQSA_DEVICE_OPS:'laptop_command'};
 const realFetch=globalThis.fetch;globalThis.fetch=async()=>new Response('{}');
 const ctx={waitUntil(){}};
 const call=(path,opts={})=>worker.fetch(new Request(ORIGIN+path,opts),env,ctx);
 const login=async pin=>{const r=await call('/api/aqsa/v1/session/login',{method:'POST',headers:{origin:ORIGIN,'content-type':'application/json'},body:JSON.stringify({pin})});
  assert.equal(r.status,200);return {cookie:r.headers.get('set-cookie').split(';')[0],csrf:(await r.json()).csrf_token};};
 return {env,call,login,done(){globalThis.fetch=realFetch;db.close();}};
}
const bySession=s=>({origin:ORIGIN,cookie:s.cookie,'x-aqsa-csrf':s.csrf});
test('owner session uploads and queues a print without the office PIN',async t=>{
 const k=setup();t.after(()=>k.done());
 const harith=await k.login('owner-pin-test');
 const id='f'+'a1b2c3d4e5f6a7b8c9d0';
 const part=await k.call('/office/part?id='+id+'&n=0',{method:'POST',headers:{...bySession(harith),'content-type':'application/octet-stream'},body:new Uint8Array([37,80,68,70])});
 assert.equal(part.status,200);
 const commit=await k.call('/office/commit',{method:'POST',headers:{...bySession(harith),'content-type':'application/json'},body:JSON.stringify({id,parts:1,size:4,name:'عرض.pdf',cmd:'printfile'})});
 assert.equal(commit.status,200);
 const body=await commit.json();
 assert.equal(body.ok,true);assert.match(String(body.id),/^job-/);
 // the job result can be read by the same session
 const status=await k.call('/office/pc?id='+body.id,{headers:{cookie:harith.cookie,'x-aqsa-csrf':harith.csrf,origin:ORIGIN}});
 assert.equal(status.status,200);
});
test('session upload is refused for a missing CSRF, another origin, the manager and anonymous callers',async t=>{
 const k=setup();t.after(()=>k.done());
 const harith=await k.login('owner-pin-test'),hussein=await k.login('manager-pin-test');
 const put=(headers,n=0)=>k.call('/office/part?id=fa1b2c3d4e5f6a7b8c9d0&n='+n,{method:'POST',headers:{'content-type':'application/octet-stream',...headers},body:new Uint8Array([1])});
 assert.equal((await put({origin:ORIGIN,cookie:harith.cookie})).status,403,'no csrf');
 assert.equal((await put({...bySession(harith),origin:'https://evil.test'})).status,403,'foreign origin');
 assert.equal((await put(bySession(hussein))).status,403,'manager is not the laptop owner');
 assert.equal((await put({})).status,403,'anonymous');
 assert.equal((await put({'X-Office-Pin':'owner-pin-test'})).status,200,'PIN clients are unchanged');
});
