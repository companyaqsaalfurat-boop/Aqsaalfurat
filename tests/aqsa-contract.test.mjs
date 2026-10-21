import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createExecutor} from '../bot/cloudflare/aqsa-executor/executor.mjs';
import {MemoryStore} from '../bot/cloudflare/aqsa-executor/memory-store.mjs';
import {runBusinessTool,createMemoryPorts} from '../bot/aqsa-core/src/index.mjs';
const fixture=JSON.parse(readFileSync(new URL('../bot/aqsa-core/fixtures/synthetic-data.json',import.meta.url)));
const who={verified:true,userId:'user-a',role:'owner',companyId:'DEMO_CO_A'};
const body=text=>({request_id:crypto.randomUUID(),conversation_id:'integration',client:'aqsa-live',text});
function kit(){return createExecutor({store:new MemoryStore(),ports:{runBusinessTool,businessPorts:createMemoryPorts(fixture)}});}
async function select(e){await e.turn(body('اعرض المناقصات'),who);await e.turn(body('الأولى'),who);}
test('real CORE analysis receives company only from verified identity',async()=>{
 const e=kit();await select(e);const r=await e.turn(body('حلللي هاي المناقصة'),who);
 assert.equal(r.data.details.company_id,'DEMO_CO_A');assert.equal(r.data.details.can_submit,false);
});
test('draft intent maps to actual CORE document_type, without claiming file creation',async()=>{
 const e=kit();await select(e);const r=await e.turn(body('جهزلي كتاب تخويل'),who);
 assert.equal(r.data.spec.document_type,'authorization_letter');assert.equal(r.data.spec.preview_metadata.final_file_created,false);
});
test('tender display preserves region deadline and provenance without paid calls',async()=>{
 const e=kit();const r=await e.tenders(who);assert.equal(r.items[0].governorate,fixture.tenders.find(t=>t.id===r.items[0].id).governorate);
 assert.match(r.items[0].closing_date,/^\d{4}-\d{2}-\d{2}$/);assert.equal(r.items[0].is_mock,true);assert.equal(r.items[0].source_verified,false);
});
test('voice tender-search response matches UI tender_list contract with all display fields',async()=>{
 const e=kit();const r=await e.turn(body('دور مناقصات كركوك'),who);
 assert.equal(r.data.kind,'tender_list');assert.equal(r.data.items[0].governorate,'Kirkuk');assert.equal(r.data.items[0].is_mock,true);
});
test('company change cannot reuse selected tender context or replay old company response',async()=>{
 const e=kit();await select(e);const request=body('حلللي هاي المناقصة');await e.turn(request,who);
 const other={...who,companyId:'DEMO_CO_B'};
 await assert.rejects(()=>e.turn(request,other),{code:'REQUEST_ID_CONFLICT'});
 const r=await e.turn(body('حلللي هاي المناقصة'),other);assert.equal(r.status,'clarification');
});
