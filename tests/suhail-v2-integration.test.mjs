import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createSuhailV2Routes} from '../bot/cloudflare/aqsa-integration/suhail-v2.mjs';
import {MemoryStore} from '../bot/cloudflare/aqsa-executor/memory-store.mjs';
import {createMemoryPorts} from '../bot/aqsa-core/src/adapters/memory.mjs';
import {ApiError} from '../bot/cloudflare/aqsa-executor/validation.mjs';

const fixtures=JSON.parse(await fs.readFile(new URL('../bot/aqsa-core/fixtures/synthetic-data.json',import.meta.url),'utf8'));
const data=structuredClone(fixtures);
data.tenders.push({...structuredClone(data.tenders[0]),id:'T-125',title:'DEMO ONLY تجهيز لوحة كهرباء'});
const owner={userId:'demo_owner',companyId:'DEMO_CO_A',role:'owner',verified:true};
const now=()=>1792576800;
const store=()=>new MemoryStore();
const config=({store:db=store(),enabledBrain=true,enabledNotifications=false}={})=>createSuhailV2Routes({
 store:db,businessPorts:createMemoryPorts(data),enabledBrain,enabledNotifications,now,
 verifySession:async(req,{mutation})=>{
  if(!mutation||req.headers.get('x-aqsa-csrf')!=='valid' ||
     req.headers.get('origin')!=='https://local.invalid')throw new ApiError('UNAUTHENTICATED',401);
  return owner;
 }
});
let index=0;
function request(text,{csrf='valid',format='',body={},method='POST'}={}){
 return new Request('https://local.invalid/api/aqsa/v1/suhail/turn'+(format?'?format='+format:''),{
  method,headers:{'content-type':'application/json','x-aqsa-csrf':csrf,origin:'https://local.invalid'},
  body:method==='POST'?JSON.stringify({
    request_id:`00000000-0000-4000-8000-${String(++index).padStart(12,'0')}`,
    conversation_id:'integration-1',text,client:'aqsa-live',...body
   }):undefined
 });
}
test('Brain V2 disabled by default: no speculative execution',async()=>{
 const routes=config({enabledBrain:false});
 const r=await routes.fetch(request('سهيل جيب مناقصات كركوك'));
 assert.equal(r.status,503);
 assert.equal((await r.json()).error,'SUHAIL_BRAIN_DISABLED');
});
test('New brain endpoint enforces existing authenticated session and CSRF',async()=>{
 const routes=config();
 const r=await routes.fetch(request('جيب مناقصات كركوك',{csrf:'wrong'}));
 assert.equal(r.status,401);
});
test('Actual core adapter runs deterministic search > open > analysis > cost, no paid AI',async()=>{
 const routes=config();
 const steps=['سهيل جيب مناقصات كهرباء كركوك','بس الكهربائية','افتح الثانية','حللها','احسب كلفتها','رجع الشاشة للمناقصات'];
 const results=[];
 for(const text of steps){
  const r=await routes.fetch(request(text));
  assert.equal(r.status,200,`expected successful verified test step: ${text}`);
  results.push(await r.json());
 }
 assert.deepEqual(results[0].contextPatch.tenderIds,['T-123','T-125']);
 assert.deepEqual(results[1].contextPatch.tenderIds,['T-123','T-125']);
 assert.equal(results[1].toolResults[0].tool,'tender_search'); // Rechecks all source rows, not only the first conversation page.
 assert.equal(results[2].contextPatch.selectedTenderId,'T-125');
 assert.equal(results[3].toolResults[0].tool,'tender_analysis');
 assert.equal(results[4].toolResults[0].tool,'cost_calculation');
 for(const r of results)assert.equal(r.usage.mode,'deterministic');
 assert.equal(results[5].uiActions[0].type,'return_to_idle');
});
test('Read-only integration denies draft attempts without verified dispatch-time gate',async()=>{
 const routes=config();
 await routes.fetch(request('سهيل جيب مناقصات كهرباء كركوك'));
 await routes.fetch(request('افتح الثانية'));
 const r=await routes.fetch(request('جهز ملفها'));
 assert.equal(r.status,200);
 const reply=await r.json();
 assert.equal(reply.toolResults[0].status,'unavailable');
 assert.equal(reply.jobStatus,null);
});
test('Legacy compatibility response passes existing Aqsa Live format',async()=>{
 const routes=config();
 const r=await routes.fetch(request('جيب مناقصات كهرباء كركوك',{format:'live'}));
 assert.equal(r.status,200);
 const data=await r.json();
 assert.equal(data.data.kind,'tender_list');
 assert.equal(data.data.items[1].id,'T-125');
});
test('No invented notifications when authoritative resolver and D1 migration are absent',async()=>{
 const routes=config({enabledNotifications:true});
 const r=await routes.fetch(new Request('https://local.invalid/api/aqsa/v1/suhail/notifications'));
 assert.equal(r.status,503);
 assert.equal((await r.json()).error,'SUHAIL_NOTIFICATIONS_NOT_CONFIGURED');
});

test('Real live service bridge remains opt-in and preserves legacy-compatible payload',async()=>{
 const {createLiveService}=await import('../bot/cloudflare/aqsa-integration/service.mjs');
 const db=store();
 const ports=createMemoryPorts(data);
 const common={store:db,businessPorts:ports,secret:'d'.repeat(64),
  origin:'https://local.invalid',secure:false,development:false,companies:['DEMO_CO_A'],
  resolvePin:async()=>({userId:'demo_owner',role:'owner',companyId:'DEMO_CO_A',secretFp:'abc'}),
  currentFp:async()=> 'abc'};
 const service=createLiveService({...common,addonFactory:({auth,store,businessPorts})=>
  createSuhailV2Routes({verifySession:auth.verify,store,businessPorts,enabledBrain:true,bridgeToExistingUi:true})});
 const login=await service.fetch(new Request('https://local.invalid/api/aqsa/v1/session/login',{
  method:'POST',headers:{origin:'https://local.invalid','content-type':'application/json'},
  body:JSON.stringify({pin:'DEV'})
 }));
 assert.equal(login.status,200);
 const cookie=login.headers.get('set-cookie')?.split(';')[0];
 const {csrf_token}=await login.json();
 const r=await service.fetch(new Request('https://local.invalid/api/aqsa/v1/assistant/turn',{
  method:'POST',headers:{origin:'https://local.invalid','content-type':'application/json',
   cookie,'x-aqsa-csrf':csrf_token},
  body:JSON.stringify({request_id:`00000000-0000-4000-8000-${String(++index).padStart(12,'0')}`,
    conversation_id:'bridge-1',text:'سهيل جيب مناقصات كهرباء كركوك',client:'aqsa-live'})
 }));
 assert.equal(r.status,200);
 const value=await r.json();
 assert.equal(value.data.kind,'tender_list');
 assert.equal(value.data.items.length,2);
});


test('Memory V2 narrows only an unscoped deterministic search, never overrides explicit city',async()=>{
 const memoryStore={async getPreference(identity){
  assert.equal(identity.companyId,'DEMO_CO_A');assert.equal(identity.userId,'demo_owner');
  return {governorate:'Kirkuk',updated_at:100};
 }};
 const routes=createSuhailV2Routes({store:store(),businessPorts:createMemoryPorts(data),enabledBrain:true,
  memoryStore,now,verifySession:async()=>owner});
 const r=await routes.fetch(request('جيب المناقصات'));
 assert.equal(r.status,200);
 const result=await r.json();
 assert.equal(result.toolResults[0].tool,'tender_search');
 assert.deepEqual(result.contextPatch.tenderIds,['T-123','T-125']);
 assert.equal(result.usage.mode,'deterministic');
 // Search result should not switch to a different governorate when user explicitly named one.
 const explicit=await routes.fetch(request('جيب مناقصات بغداد'));
 assert.equal(explicit.status,200);
 const explicitResult=await explicit.json();
 assert.equal(explicitResult.usage.mode,'deterministic');
 // Baghdad fixture belongs to a different company: it must not leak across tenants.
 assert.deepEqual(explicitResult.contextPatch.tenderIds,[]);
});
test('Disabled Memory V2 returns explicit 503 rather than false confirmation',async()=>{
 const routes=config();
 const response=await routes.fetch(new Request('https://local.invalid/api/aqsa/v1/suhail/memory/preference'));
 assert.equal(response.status,503);
 assert.equal((await response.json()).error,'SUHAIL_MEMORY_NOT_ENABLED');
});


test('Merge R2: live-service cancellation is opt-in and still requires session plus CSRF',async()=>{
 const {createLiveService}=await import('../bot/cloudflare/aqsa-integration/service.mjs');
 const common={store:new MemoryStore(),businessPorts:createMemoryPorts(data),
  secret:'s'.repeat(64),origin:'https://local.invalid',secure:false,development:false,
  companies:['DEMO_CO_A'],
  resolvePin:async()=>({userId:'demo_owner',role:'owner',companyId:'DEMO_CO_A',secretFp:'abc'}),
  currentFp:async()=> 'abc'};
 const path='https://local.invalid/api/aqsa/v1/jobs/r2-synthetic-missing/cancel';
 const req=(headers={})=>new Request(path,{method:'POST',headers:{'content-type':'application/json',
  origin:'https://local.invalid',...headers},body:'{}'});
 const defaultOff=createLiveService(common);
 const disabled=await defaultOff.fetch(req());
 assert.equal(disabled.status,503);
 assert.equal((await disabled.json()).error,'CANCELLATION_DISABLED');
 const pilot=createLiveService({...common,r2CancelPilot:true});
 const unauthorized=await pilot.fetch(req());
 assert.equal(unauthorized.status,401);
 const login=await pilot.fetch(new Request('https://local.invalid/api/aqsa/v1/session/login',{
  method:'POST',headers:{origin:'https://local.invalid','content-type':'application/json'},
  body:JSON.stringify({pin:'DEV'})}));
 assert.equal(login.status,200);
 const cookie=login.headers.get('set-cookie')?.split(';')[0];
 const {csrf_token}=await login.json();
 const withoutCsrf=await pilot.fetch(req({cookie}));
 assert.notEqual(withoutCsrf.status,200);
 const withCsrf=await pilot.fetch(req({cookie,'x-aqsa-csrf':csrf_token}));
 assert.notEqual(withCsrf.status,503);
 assert.notEqual(withCsrf.status,200); // No matching job; never report an invented cancellation.
});
