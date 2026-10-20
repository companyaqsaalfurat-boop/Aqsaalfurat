import test from 'node:test';
import assert from 'node:assert/strict';
import { sqliteD1 } from './helpers/d1-sqlite.mjs';
import { liveJobsRoute } from '../bot/cloudflare/live-jobs.js';
const token='device-independent-token-0123456789';
const createBody=(key='test_key_001')=>({schemaVersion:1,type:'noop',payload:{probe:'connectivity'},idempotencyKey:key});
function setup(t) {
  const db=sqliteD1({forcePython:process.env.AQSA_TEST_SQLITE_PYTHON === '1'}); t.after(()=>db.close());
  const env={LIVE_PREVIEW_ENABLED:'1',LIVE_JOBS_ENABLED:'1',LIVE_JOBS_DB:db,LIVE_JOBS_DEVICE_TOKEN:token,LIVE_JOBS_DEVICE_ID:'test-device',OFFICE_PIN:'owner',MANAGER_PIN:'manager',PC_KEY:'pc',CODEX_KEY:'codex'};
  async function request(path='',body,role='owner',headers={}) {
    const req=new Request('https://preview.example/live/jobs'+path,{method:body===undefined?'GET':'POST',headers:{...(role==='device'?{Authorization:'Bearer '+token}: {'X-Office-Pin':role}),...headers},...(body===undefined?{}:{body:typeof body==='string'?body:JSON.stringify(body)})});
    return liveJobsRoute(req,env,new URL(req.url),async r=>r.headers.get('X-Office-Pin')==='owner'?null:new Response('denied',{status:403}));
  }
  async function create(key) { const r=await request('',createBody(key)); assert.equal(r.status,201); return (await r.json()).job; }
  async function claim() { const r=await request('/claim',{schemaVersion:1},'device'); assert.equal(r.status,200); return (await r.json()).job; }
  return {db,env,request,create,claim};
}
const ackBody=j=>({schemaVersion:1,id:j.id,leaseToken:j.leaseToken});
const resultBody=j=>({...ackBody(j),ok:true,result:{probe:'connectivity',agent:'aqsa-noop-v1'}});
test('jobs are disabled by default and missing DB fails closed',async t=>{
 const {env,request}=setup(t); env.LIVE_JOBS_ENABLED='0'; assert.equal((await request()).status,404); env.LIVE_JOBS_ENABLED='1'; env.LIVE_PREVIEW_ENABLED='0'; assert.equal((await request('/claim',{schemaVersion:1},'device')).status,404); env.LIVE_PREVIEW_ENABLED='1'; delete env.LIVE_JOBS_DB; assert.equal((await request()).status,503);
});
test('strict owner schema and bounded request body',async t=>{
 const {request}=setup(t);
 for(const body of [null,[],{}, {...createBody(),extra:1},{...createBody(),schemaVersion:2},{...createBody(),type:'print'},{...createBody(),payload:{probe:'connectivity',file:'x'}},{...createBody(),idempotencyKey:'bad key'},'{', ' '.repeat(4097)]) assert.equal((await request('',body===null?'null':body)).status,400);
 const j=await (await request('',createBody())).json(); assert.equal(j.job.type,'noop');
});
test('owner, manager, device roles and origin remain separated',async t=>{
 const {request}=setup(t);
 for(const role of ['manager','pc','codex','device','invalid']) assert.equal((await request('',createBody(),role)).status,403);
 for(const role of ['owner','manager','pc','codex','invalid']) assert.equal((await request('/claim',{schemaVersion:1},role)).status,403);
 for(const headers of [{Origin:'https://evil.example'},{'Sec-Fetch-Site':'cross-site'},{'Sec-Fetch-Site':'same-site'}]) assert.equal((await request('',createBody(),'owner',headers)).status,403);
 assert.equal((await request('',createBody(),'owner',{Origin:'https://preview.example','Sec-Fetch-Site':'same-origin'})).status,201);
});
test('device configuration rejects weak and reused credentials',async t=>{
 const {request,env}=setup(t);
 for(const secret of ['short',env.OFFICE_PIN,env.MANAGER_PIN,env.PC_KEY,env.CODEX_KEY]) { env.LIVE_JOBS_DEVICE_TOKEN=secret; assert.equal((await request('/claim',{schemaVersion:1},'device',{Authorization:'Bearer '+secret})).status,503); }
 env.LIVE_JOBS_DEVICE_TOKEN=token; env.OFFICE_PIN=token; assert.equal((await request('/claim',{schemaVersion:1},'device')).status,503);
 env.OFFICE_PIN='owner'; for(const id of ['', 'bad device', 'x'.repeat(81)]) { env.LIVE_JOBS_DEVICE_ID=id; assert.equal((await request('/claim',{schemaVersion:1},'device')).status,503); }
});
test('idempotency persists a single job and event; owner data has no leases',async t=>{
 const {request,create,db}=setup(t); const j=await create();
 const replay=await request('',createBody()); assert.equal(replay.status,200); assert.equal((await replay.json()).job.id,j.id);
 assert.equal((await db.prepare('SELECT count(*) AS n FROM live_job_events').first()).n,1);
 const get=await (await request('?id='+j.id)).json(); assert.equal(get.job.id,j.id);
 const listed=await (await request()).json(); assert.equal(listed.jobs.length,1); assert.deepEqual(Object.keys(listed.jobs[0]).sort(),['id','type','state','attempts','createdAt','updatedAt','acknowledged','result'].sort());
 assert.equal((await request('?id=missing')).status,404);
 const bad={...createBody(),payload:{probe:'different'}}; assert.equal((await request('',bad)).status,400);
});
test('concurrent claims reserve a job once, then ack precedes terminal result',async t=>{
 const {request,create,db}=setup(t); await create();
 const responses=await Promise.all(Array.from({length:8},()=>request('/claim',{schemaVersion:1},'device'))); assert.equal(responses.filter(r=>r.status===200).length,1); assert.equal(responses.filter(r=>r.status===204).length,7);
 const j=(await responses.find(r=>r.status===200).json()).job; assert.equal(j.payload.probe,'connectivity');
 assert.equal((await request('/result',resultBody(j),'device')).status,409);
 for(let n=0;n<2;n++) assert.equal((await request('/ack',ackBody(j),'device')).status,200);
 assert.equal((await request('/result',resultBody(j),'device')).status,200);
 await db.prepare('UPDATE live_jobs SET lease_until=0').run();
 assert.equal((await request('/result',resultBody(j),'device')).status,200);
 assert.equal((await request('/result',{...ackBody(j),ok:false,error:'MOCK_FAILURE'},'device')).status,409);
 const events=await db.prepare('SELECT * FROM live_job_events').all(); assert.deepEqual(events.results.map(e=>e.kind),['queued','leased','running','completed']); assert.ok(!JSON.stringify(events).includes(j.leaseToken));
 const publicBody=JSON.stringify(await (await request()).json()); assert.ok(!publicBody.includes(j.leaseToken)); assert.ok(!publicBody.includes(token));
});
test('lease expiry reclaims safely, rejects stale callbacks, and exhausts visibly',async t=>{
 const {request,create,claim,db}=setup(t); await create(); const first=await claim();
 await db.prepare('UPDATE live_jobs SET lease_until = 0').run(); assert.equal((await request('/ack',ackBody(first),'device')).status,409);
 const second=await claim(); assert.notEqual(second.leaseToken,first.leaseToken); assert.equal((await request('/result',resultBody(first),'device')).status,409);
 await request('/ack',ackBody(second),'device'); await db.prepare('UPDATE live_jobs SET lease_until = 0').run(); assert.equal((await request('/result',resultBody(second),'device')).status,409);
 const third=await claim(); await db.prepare('UPDATE live_jobs SET lease_until = 0').run(); assert.equal((await request('/claim',{schemaVersion:1},'device')).status,204);
 const row=await db.prepare('SELECT * FROM live_jobs').first(); assert.equal(row.state,'failed'); assert.equal(row.attempts,3); assert.equal(row.error,'LEASE_EXHAUSTED'); assert.equal((await request('/result',resultBody(third),'device')).status,409);
 const events=(await db.prepare("SELECT * FROM live_job_events WHERE kind='failed'").all()).results; assert.equal(events.length,1);
});
test('terminal result replay survives expiry and validates exact callback schemas',async t=>{
 const {request,create,claim,db}=setup(t); await create(); const j=await claim();
 for(const body of [{...ackBody(j),extra:1},{...ackBody(j),schemaVersion:2},{...ackBody(j),leaseToken:'bad'}]) assert.ok([400,409].includes((await request('/ack',body,'device')).status));
 await request('/ack',ackBody(j),'device');
 for(const body of [{...resultBody(j),extra:1},{...resultBody(j),result:{probe:'connectivity',agent:'other'}},{...ackBody(j),ok:false,error:'raw stack trace'},{...resultBody(j),error:'MOCK_FAILURE'}]) assert.equal((await request('/result',body,'device')).status,400);
 const failure={...ackBody(j),ok:false,error:'MOCK_FAILURE'}; assert.equal((await request('/result',failure,'device')).status,200); await db.prepare('UPDATE live_jobs SET lease_until=0').run(); assert.equal((await request('/result',failure,'device')).status,200);
 assert.equal((await request('/result',{...failure,leaseToken:crypto.randomUUID()},'device')).status,409);
});
test('list is capped, unsupported methods and DB errors are sanitized',async t=>{
 const {request,create,env}=setup(t); for(let i=0;i<24;i++) await create('key_'+String(i).padStart(8,'0')); assert.equal((await (await request()).json()).jobs.length,20);
 assert.equal((await request('/unknown',{},'device')).status,404);
 env.LIVE_JOBS_DB={prepare(){throw new Error('secret SQL trace '+token)}}; const r=await request(); assert.equal(r.status,503); assert.ok(!(await r.text()).includes(token));
});

test('D1 batch rolls reservation and audit back together on failure',async t=>{
 const {request,create,db}=setup(t); await create();
 await db.prepare("CREATE TRIGGER audit_failure BEFORE INSERT ON live_job_events WHEN NEW.kind='leased' BEGIN SELECT RAISE(ABORT, 'private SQL detail'); END").run();
 const r=await request('/claim',{schemaVersion:1},'device'); assert.equal(r.status,503); assert.ok(!(await r.text()).includes('private SQL detail'));
 const row=await db.prepare('SELECT state,attempts,lease_token FROM live_jobs').first(); assert.deepEqual({...row},{state:'queued',attempts:0,lease_token:null});
 assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM live_job_events').first()).n,1);
});
test('persistent idempotency conflict fails closed and wrong tokens cannot ack',async t=>{
 const {request,create,claim,db}=setup(t); await create();
 await db.prepare("UPDATE live_jobs SET payload_json = ?").bind('{"probe":"corrupt"}').run();
 assert.equal((await request('',createBody())).status,409);
 await db.prepare('UPDATE live_jobs SET payload_json = ?').bind('{"probe":"connectivity"}').run();
 const j=await claim(); assert.equal((await request('/ack',{...ackBody(j),leaseToken:crypto.randomUUID()},'device')).status,409);
 assert.equal((await request('/ack',{...ackBody(j),id:crypto.randomUUID()},'device')).status,409);
});
test('all independent device secret reuse checks apply even to long secrets',async t=>{
 const {request,env}=setup(t);
 for(const name of ['OFFICE_PIN','MANAGER_PIN','PC_KEY','CODEX_KEY']) {
   const previous=env[name]; env[name]=token;
   assert.equal((await request('/claim',{schemaVersion:1},'device')).status,503); env[name]=previous;
 }
});
test('malformed request bytes, strict claim schema and unsupported methods reject',async t=>{
 const {request,env}=setup(t);
 assert.equal((await request('/claim',{schemaVersion:1,extra:true},'device')).status,400);
 assert.equal((await request('', '😀'.repeat(1100))).status,400);
 for(const path of ['/live/jobs','/live/jobs/claim']) {
  const req=new Request('https://preview.example'+path,{method:'DELETE'});
  assert.equal((await liveJobsRoute(req,env,new URL(req.url),async()=>null)).status,405);
 }
});
test('corrupted stored noop contract cannot ack or accept a result',async t=>{
 const {request,create,claim,db}=setup(t); await create(); const j=await claim();
 await db.prepare('UPDATE live_jobs SET payload_json = ?').bind('{"probe":"corrupt"}').run();
 assert.equal((await request('/ack',ackBody(j),'device')).status,409);
 await db.prepare('UPDATE live_jobs SET payload_json = ?').bind('{"probe":"connectivity"}').run();
 assert.equal((await request('/ack',ackBody(j),'device')).status,200);
 await db.prepare('UPDATE live_jobs SET payload_json = ?').bind('{"probe":"corrupt"}').run();
 assert.equal((await request('/result',resultBody(j),'device')).status,409);
});
test('Python SQLite fallback supports real binding, returning and transaction rollback',async t=>{
 const db=sqliteD1({forcePython:true}); t.after(()=>db.close());
 await db.prepare('CREATE TABLE adapter_probe (id TEXT PRIMARY KEY, n INTEGER)').run();
 assert.equal((await db.prepare('INSERT INTO adapter_probe VALUES (?,?) RETURNING n').bind('bound',7).all()).results[0].n,7);
 assert.equal(await db.prepare('SELECT n FROM adapter_probe WHERE id=?').bind('bound').first('n'),7);
 await assert.rejects(db.batch([db.prepare('UPDATE adapter_probe SET n=?').bind(8),db.prepare('INSERT INTO missing_table VALUES (?)').bind('fails')]));
 assert.equal(await db.prepare('SELECT n FROM adapter_probe').first('n'),7);
});

test('lease boundary is sixty seconds and expiration is exclusive',async t=>{
 const {request,create,claim}=setup(t); let now=1000000; t.mock.method(Date,'now',()=>now);
 await create(); const j=await claim(); assert.equal(j.leaseUntil,1060000);
 now=j.leaseUntil; assert.equal((await request('/ack',ackBody(j),'device')).status,409);
 const replacement=await claim(); assert.notEqual(replacement.leaseToken,j.leaseToken); assert.equal(replacement.leaseUntil,1120000);
});
function delayedDeviceBody(env,path,body,onRead) {
 const stream=new ReadableStream({pull(controller) {
   onRead(); controller.enqueue(new TextEncoder().encode(JSON.stringify(body))); controller.close();
 }},{highWaterMark:0});
 const req=new Request('https://preview.example/live/jobs/'+path,{method:'POST',headers:{Authorization:'Bearer '+token},body:stream,duplex:'half'});
 return liveJobsRoute(req,env,new URL(req.url),async()=>null);
}
test('ack evaluates expiry after the entire delayed body arrives',async t=>{
 const {env,create,claim,db}=setup(t); let now=1000000; t.mock.method(Date,'now',()=>now);
 await create(); const j=await claim(); now=j.leaseUntil-1;
 const response=await delayedDeviceBody(env,'ack',ackBody(j),()=>{now=j.leaseUntil+1;});
 assert.equal(response.status,409);
 assert.equal((await db.prepare('SELECT state FROM live_jobs').first()).state,'leased');
});
test('result evaluates expiry after the entire delayed body arrives',async t=>{
 const {env,request,create,claim,db}=setup(t); let now=1000000; t.mock.method(Date,'now',()=>now);
 await create(); const j=await claim(); await request('/ack',ackBody(j),'device'); now=j.leaseUntil-1;
 const response=await delayedDeviceBody(env,'result',resultBody(j),()=>{now=j.leaseUntil+1;});
 assert.equal(response.status,409);
 assert.equal((await db.prepare('SELECT state FROM live_jobs').first()).state,'running');
});
test('claim lease begins after the entire delayed body arrives',async t=>{
 const {env,create}=setup(t); let now=1000000; t.mock.method(Date,'now',()=>now); await create();
 const response=await delayedDeviceBody(env,'claim',{schemaVersion:1},()=>{now=1120000;});
 assert.equal(response.status,200); assert.equal((await response.json()).job.leaseUntil,1180000);
});
