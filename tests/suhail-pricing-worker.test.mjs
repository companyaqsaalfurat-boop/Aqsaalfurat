import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import worker from '../bot/single/worker.js';
import {sqliteD1,MemoryKV} from './helpers/d1.mjs';

test('real Worker sessions reach pricing storage and CSV through the canonical owner boundary',async t=>{
 const {db,adapter}=sqliteD1();t.after(()=>db.close());
 db.exec(readFileSync(new URL('../bot/cloudflare/suhail-pricing/001_pricing_versions.sql',import.meta.url),'utf8'));
 const origin='https://office.test';
 const env={AQSA_LIVE_ENABLED:'1',SUHAIL_PRICE_ENGINE_ENABLED:'1',AQSA_LIVE_DB:adapter,OFFICE_KV:new MemoryKV(),
  AQSA_SESSION_SECRET:'s'.repeat(48),AQSA_COMPANY_ID:'aqsa-alfurat',AQSA_LIVE_ORIGIN:origin,OFFICE_PIN:'test-owner',MANAGER_PIN:'test-director'};
 const call=(path,opts={})=>worker.fetch(new Request(origin+path,opts),env,{waitUntil(){}});
 const login=async pin=>{const r=await call('/api/aqsa/v1/session/login',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({pin})});
  assert.equal(r.status,200);return {cookie:r.headers.get('set-cookie').split(';')[0],csrf:(await r.json()).csrf_token};};
 const owner=await login('test-owner'),director=await login('test-director');
 assert.equal((await call('/api/aqsa/v1/pricing/drafts')).status,401);
 assert.equal((await call('/api/aqsa/v1/pricing/status',{headers:{cookie:director.cookie}})).status,403);
 const input={review:{kind:'suhail_tender_compiler_evidence_review',schema_version:2,tender_id:'LMD17',status:'draft_requires_human_review',part_four:{rows:[{boq_id:'B1',description:'سلك اختبار',quantity:'12',unit:'عدد',document_page_ref:'test.pdf#page:37'}]}},as_of:'2026-11-05'};
 input.metadata_by_boq_id={B1:{class:'electrical',scope_type:'supply'}};
 const post={method:'POST',headers:{origin,cookie:owner.cookie,'x-aqsa-csrf':owner.csrf,'content-type':'application/json'},body:JSON.stringify({input,expected_version:null})};
 const r=await call('/api/aqsa/v1/pricing/drafts',post);assert.equal(r.status,200,await r.clone().text());const data=await r.json();
 assert.equal(data.result.coverage.total_lines,1);assert.equal(data.result.total_point_iqd,null);
 const csv=await call('/api/aqsa/v1/pricing/tenders/LMD17/export?format=csv&expected_version='+data.result.version,{headers:{cookie:owner.cookie}});
 assert.equal(csv.status,200);assert.match(await csv.text(),/B1/);
 const page=await call('/suhail-app/pricing.html');assert.equal(page.status,200);assert.match(await page.text(),/pricing-page.mjs/);
 const off=await worker.fetch(new Request(origin+'/api/aqsa/v1/pricing/status',{headers:{cookie:owner.cookie}}),{...env,SUHAIL_PRICE_ENGINE_ENABLED:'0'},{waitUntil(){}});
 assert.equal((await off.json()).enabled,false);
});
