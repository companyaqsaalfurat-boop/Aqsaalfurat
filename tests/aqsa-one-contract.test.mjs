// Synthetic data only. These tests call the actual executor and CORE, without network or a device.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createExecutor} from '../bot/cloudflare/aqsa-executor/executor.mjs';
import {MemoryStore} from '../bot/cloudflare/aqsa-executor/memory-store.mjs';
import {runBusinessTool,createMemoryPorts} from '../bot/aqsa-core/src/index.mjs';
const fixture=JSON.parse(readFileSync(new URL('../bot/aqsa-core/fixtures/synthetic-data.json',import.meta.url)));
const seed=fixture.tenders[0];
fixture.tenders=[...['ONE','TWO','THREE'].map((n,i)=>({...structuredClone(seed),id:`SYNTHETIC-${n}`,title:`SYNTHETIC ONLY ${i+1} - تجهيز معدات كهربائية`,deadline:`2027-0${i+2}-01`})),
 {...structuredClone(seed),id:'SYNTHETIC-CIVIL',title:'SYNTHETIC ONLY - إنشاء مدرسة',sector:'construction'},
 {...structuredClone(seed),id:'SYNTHETIC-BAGHDAD',title:'SYNTHETIC ONLY - معدات كهربائية بغداد',governorate:'Baghdad'}];
const who={verified:true,userId:'owner',role:'owner',companyId:'DEMO_CO_A'};
function kit(){const store=new MemoryStore();return {store,e:createExecutor({store,ports:{runBusinessTool,businessPorts:createMemoryPorts(structuredClone(fixture))},enabledOperations:['mock_noop','device_status']})};}
const body=(text,extra={})=>({request_id:crypto.randomUUID(),conversation_id:'aqsa-one',client:'aqsa-live',text,...extra});
test('AQSA ONE: exact Iraqi sequence preserves ordered second tender details and analysis',async()=>{
 const {e,store}=kit();const list=await e.turn(body('جيبلي مناقصات الكهرباء بكركوك'),who);
 assert.equal(list.data.kind,'tender_list');assert.equal(list.data.items.length,3);
 assert.ok(list.data.items.every(x=>x.governorate==='Kirkuk'&&x.sector==='electricity'));
 assert.deepEqual(list.actions,[{type:'show_tenders'}]);const second=list.data.items[1];
 const details=await e.turn(body('افتح الثانية'),who);assert.equal(details.data.kind,'get_tender_details');assert.equal(details.data.tender_id,second.id);
 assert.deepEqual(details.actions,[{type:'open_tender',tender_id:second.id}]);assert.ok(JSON.stringify(details.data.details).includes(second.title));
 const analysis=await e.turn(body('حللها'),who);assert.equal(analysis.data.kind,'analyze_tender');assert.equal(analysis.data.tender_id,second.id);
 assert.ok(JSON.stringify(analysis.data.details).includes(second.title));assert.equal(analysis.data.details.can_submit,false);
 const idle=await e.turn(body('ارجع للمناقصات'),who);assert.deepEqual(idle.actions,[{type:'return_to_idle'}]);
 assert.deepEqual((await store.loadSession(who.userId,'aqsa-one',Math.floor(Date.now()/1000))).tenderIds,list.data.items.map(x=>x.id));
});
test('AQSA ONE: click selection and ordinal selection share server context; unsafe actions fail',async()=>{
 const {e}=kit();const list=await e.turn(body('جيبلي مناقصات الكهرباء بكركوك'),who);const second=list.data.items[1];
 const r=await e.turn(body('افتح المناقصة المحددة',{action:{type:'open_tender',tender_id:second.id}}),who);assert.equal(r.data.tender_id,second.id);
 assert.equal((await e.turn(body('حللها'),who)).data.tender_id,second.id);
 for(const action of [{type:'open_tender',tender_id:'SYNTHETIC-BAGHDAD'},{type:'print_document',tender_id:second.id},{type:'open_tender',tender_id:second.id,tool:'print_document'}]){
  let r;try{r=await e.turn(body('افتح المناقصة المحددة',{action}),who);}catch(error){assert.ok(error.code);continue;}
  assert.ok(['error','clarification'].includes(r.status),'unsafe actions must never execute');assert.equal(r.job,null);
 }
});
test('AQSA ONE: voice approval never queues work; director cannot request owner device work',async()=>{
 const {e,store}=kit();for(const role of ['owner','director']){
  const actor={...who,userId:role,role};
  for(const text of ['نعم موافق','ندخل المناقصة','اطبع المناقصة']){const r=await e.turn(body(text),actor);assert.equal(r.job,null);}
 }
 const director={...who,userId:'director',role:'director'};
 assert.equal((await e.turn(body('تقرير حالة اللابتوب'),director)).job,null);
 assert.equal(store.jobs.size,0);assert.equal(store.approvals.size,0);
});

test('AQSA ONE: owner may queue enabled read-only device report; director may not',async()=>{
 const {e,store}=kit();const owner=await e.turn(body('تقرير حالة اللابتوب'),who);assert.ok(owner.job);assert.equal(store.jobs.size,1);
 const denied=await e.turn(body('تقرير حالة اللابتوب'),{...who,userId:'director',role:'director'});assert.equal(denied.job,null);assert.equal(store.jobs.size,1);
});
