import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../bot/single/worker.js';
import {sqliteD1,MemoryKV} from './helpers/d1.mjs';
test('costs.html and its modules are served by the real Worker; APIs stay owner-only',async t=>{
 const {db,adapter}=sqliteD1();t.after(()=>db.close());
 const origin='https://office.test';
 const env={AQSA_LIVE_ENABLED:'1',AQSA_LIVE_DB:adapter,OFFICE_KV:new MemoryKV(),AQSA_SESSION_SECRET:'s'.repeat(48),
  AQSA_COMPANY_ID:'aqsa-alfurat',AQSA_LIVE_ORIGIN:origin,OFFICE_PIN:'test-owner',MANAGER_PIN:'test-director'};
 const call=(path,opts={})=>worker.fetch(new Request(origin+path,opts),env,{waitUntil(){}});
 const page=await call('/suhail-app/costs.html');assert.equal(page.status,200);assert.match(await page.text(),/costs\.mjs/);
 for(const m of ['costs.mjs','costs-core.mjs']){const r=await call('/suhail-app/src/'+m);assert.equal(r.status,200,m);}
 assert.equal((await call('/api/aqsa/v1/suhail/ai/budget')).status,401);
 assert.equal((await call('/api/aqsa/v1/suhail/ai/tender-costs')).status,401);
 const r=await call('/api/aqsa/v1/session/login',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({pin:'test-director'})});
 const cookie=r.headers.get('set-cookie').split(';')[0];
 assert.equal((await call('/api/aqsa/v1/suhail/ai/budget',{headers:{cookie}})).status,403);
});
