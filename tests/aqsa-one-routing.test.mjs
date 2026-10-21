import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../bot/single/worker.js';
import {sqliteD1,MemoryKV} from './helpers/d1.mjs';
const ctx={waitUntil(){}};
test('AQSA ONE homepage serves the R4 unified Suhail app with opt-in microphone',async()=>{
 const r=await worker.fetch(new Request('https://office.test/'),{AQSA_LIVE_ENABLED:'1'},ctx);
 assert.equal(r.status,200);
 const html=await r.text();assert.match(html,/id="mic"/);assert.match(html,/\/suhail-app\/src\/app.mjs/);assert.match(html,/\/suhail-app\/styles.css/);
 assert.doesNotMatch(html,/data-link="\/(?:suhail|nexus|office)/);
 assert.match(r.headers.get('permissions-policy'),/microphone=\(self\)/);
});
test('AQSA ONE fails closed if disabled rather than restoring competing homepage',async()=>{
 const r=await worker.fetch(new Request('https://office.test/'),{},ctx);assert.equal(r.status,503);
});
test('owner administration requires a current owner session; director and anonymous cannot open it',async()=>{
 const {db,adapter}=sqliteD1();
 const env={AQSA_LIVE_ENABLED:'1',AQSA_LIVE_DB:adapter,OFFICE_KV:new MemoryKV(),AQSA_SESSION_SECRET:'s'.repeat(40),AQSA_COMPANY_ID:'aqsa-alfurat',AQSA_LIVE_ORIGIN:'https://office.test',OFFICE_PIN:'test-owner-pin',MANAGER_PIN:'test-director-pin'};
 const call=(path,opts={})=>worker.fetch(new Request(env.AQSA_LIVE_ORIGIN+path,opts),env,ctx);
 try{
 assert.equal((await call('/admin')).status,401);
 for(const [pin,status] of [['test-director-pin',403],['test-owner-pin',200]]){
  const login=await call('/api/aqsa/v1/session/login',{method:'POST',headers:{origin:env.AQSA_LIVE_ORIGIN},body:JSON.stringify({pin})});
  assert.equal(login.status,200);const cookie=login.headers.get('set-cookie').split(';')[0];
  const r=await call('/admin',{headers:{cookie}});assert.equal(r.status,status);
  assert.match(r.headers.get('cache-control'),/no-store/);
  if(status===200)assert.match(await r.text(),/page-decisions/);
 }
 }finally{db.close();}
});

test('Suhail short link opens the unified app and preserves its query',async()=>{
 const r=await worker.fetch(new Request('https://office.test/suhail?view=chat'),{AQSA_LIVE_ENABLED:'1'},ctx);
 assert.equal(r.status,302);
 assert.equal(r.headers.get('location'),'https://office.test/suhail-app/?view=chat');
});
