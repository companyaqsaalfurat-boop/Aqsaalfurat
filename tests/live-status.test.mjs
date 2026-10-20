import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../bot/single/worker.js';
import {understand} from '../bot/cloudflare/live-core.js';

function setup(jobs='[]') {
  const reads=[];
  const values={itp:JSON.stringify({at:Date.now(),items:[]}),seen:String(Date.now()),'ai:jobs':jobs};
  return {reads,env:{LIVE_PREVIEW_ENABLED:'1',OFFICE_PIN:'owner-test',MANAGER_PIN:'manager-test',
    OFFICE_KV:{get:async key=>{reads.push(key);return values[key]??null},put:async()=>{throw Error('unexpected write')}}}};
}
async function read(env,pin='owner-test') {
  const response=await worker.fetch(new Request('https://aqsa.test/live/data',{headers:{'X-Office-Pin':pin}}),env,{});
  assert.equal(response.status,200);return response.json();
}
test('owner status snapshot exposes only bounded, reported NEXUS metadata',async()=>{
  const now=Date.now()-1000;
  const jobs=Array.from({length:40},(_,i)=>({id:'a'+i,title:'مهمة '+i,status:i===0?'done':'working',upd:now,
    body:'SECRET-BODY',result:'SECRET-RESULT',args:{path:'SECRET-PATH'},by:'SECRET-ACTOR'}));
  jobs.push(null);
  const {env,reads}=setup(JSON.stringify(jobs));const data=await read(env);
  assert.equal(data.tasks.available,true);assert.equal(data.tasks.source,'nexus-reported');
  assert.equal(data.tasks.items.length,30);
  assert.deepEqual(data.tasks.items[0],{id:'a0',title:'مهمة 0',status:'done',updated:now});
  assert.doesNotMatch(JSON.stringify(data),/SECRET/);
  assert.deepEqual(reads.sort(),['ai:jobs','bad:x','itp','seen']);
});
test('manager gets no task metadata and never reads the private task store',async()=>{
  const {env,reads}=setup('[{"id":"a1","title":"PRIVATE"}]');const data=await read(env,'manager-test');
  assert.equal(data.tasks,null);assert.equal(data.laptop,null);assert.deepEqual(reads,['bad:x','itp']);
});
test('invalid or failed task storage does not masquerade as empty tasks or break tenders',async()=>{
  for(const value of ['{bad','{}','null']){
    const {env}=setup(value);const data=await read(env);
    assert.deepEqual(data.tasks,{available:false,source:'nexus-reported',items:[]});assert.deepEqual(data.items,[]);
  }
  const {env}=setup();const get=env.OFFICE_KV.get;
  env.OFFICE_KV.get=key=>key==='ai:jobs'?Promise.reject(Error('unavailable')):get(key);
  assert.equal((await read(env)).tasks.available,false);
});
test('missing task store is empty, unknown state and invalid timestamps never become completion',async()=>{
  const {env}=setup(null);assert.equal((await read(env)).tasks.items.length,0);
  const malformed=setup(JSON.stringify([{id:'a1',title:'x',status:'approved',upd:Date.now()+60000},null,{},
    {id:'a2',title:'y'.repeat(300),status:'done',upd:-1}]));
  const items=(await read(malformed.env)).tasks.items;
  assert.equal(items.length,2);assert.equal(items[0].status,'unknown');assert.equal(items[0].updated,null);
  assert.equal(items[1].title.length,200);assert.equal(items[1].updated,null);
});
test('narrow Iraqi status intents preserve tender context and reject compound execution',()=>{
  const previous={ids:['t1','t2'],selected:'t2'};
  for(const phrase of ['وين وصلت المهمة اللي طلبتها؟','حالة المهام','وين وصلت المهام']){
    const r=understand(phrase,previous,[]);assert.equal(r.kind,'task_status');assert.deepEqual(r.context,previous);
  }
  for(const phrase of ['الحاسبة متصلة؟','اللابتوب متصل','حالة الحاسبة'])assert.equal(understand(phrase).kind,'laptop_status');
  for(const phrase of ['حالة المهام واطبع الثانية','الحاسبة متصلة شغل الطابعة'])assert.equal(understand(phrase).kind,'blocked');
  assert.equal(understand('لا تعرض حالة المهام').kind,'unsupported');
  assert.equal(understand('وين وصلت مهمة الكتاب الأخير').kind,'unsupported');
});
