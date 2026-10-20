import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../bot/single/worker.js';
import {sqliteD1} from './helpers/d1-sqlite.mjs';

function setup(){
  const map=new Map();const db=sqliteD1();
  return {db,env:{LIVE_PREVIEW_ENABLED:'1',LIVE_JOBS_ENABLED:'1',LIVE_JOBS_DB:db,
    LIVE_JOBS_DEVICE_TOKEN:'test-only-independent-device-token-0001',LIVE_JOBS_DEVICE_ID:'preview-office',
    OFFICE_PIN:'owner-test',MANAGER_PIN:'manager-test',
    OFFICE_KV:{get:async k=>map.get(k)??null,put:async(k,v)=>{map.set(k,v)}}}};
}
const create={schemaVersion:1,type:'noop',payload:{probe:'connectivity'},idempotencyKey:'test-key-0001'};
const api=(env,path,method='GET',body,headers={})=>worker.fetch(new Request('https://aqsa.test'+path,{method,
  headers:{...(body?{'Content-Type':'application/json'}:{}),...headers},...(body?{body:JSON.stringify(body)}:{})}),env,{});

test('bundled route stays disabled unless both development flags are explicit',async()=>{
  const {env,db}=setup();try{
    delete env.LIVE_JOBS_ENABLED;
    for(const path of ['/live/jobs','/live/jobs/claim'])assert.equal((await api(env,path,'POST',{})).status,404);
    env.LIVE_JOBS_ENABLED='1';delete env.LIVE_PREVIEW_ENABLED;
    assert.equal((await api(env,'/live/jobs')).status,404);
  }finally{db.close()}
});
test('real worker role gates and device credentials remain separate',async()=>{
  const {env,db}=setup();try{
    assert.equal((await api(env,'/live/jobs')).status,403);
    assert.equal((await api(env,'/live/jobs','POST',create,{'X-Office-Pin':'manager-test'})).status,403);
    assert.equal((await api(env,'/live/jobs/claim','POST',{schemaVersion:1},{'X-Office-Pin':'owner-test'})).status,403);
    assert.equal((await api(env,'/live/jobs','GET',undefined,{Authorization:'Bearer '+env.LIVE_JOBS_DEVICE_TOKEN})).status,403);
    const owner={'X-Office-Pin':'owner-test'};
    assert.equal((await api(env,'/live/jobs','POST',create,{...owner,Origin:'https://evil.test'})).status,403);
    assert.equal((await api(env,'/live/jobs','POST',{...create,type:'print'},owner)).status,400);
  }finally{db.close()}
});
test('bundled noop lifecycle returns genuine persisted agent states and private lease only to device',async()=>{
  const {env,db}=setup();const owner={'X-Office-Pin':'owner-test'},device={Authorization:'Bearer '+env.LIVE_JOBS_DEVICE_TOKEN};
  try{
    const created=await api(env,'/live/jobs','POST',create,owner);assert.equal(created.status,201);
    const initial=await created.json();assert.equal(initial.job.state,'queued');
    const leased=await api(env,'/live/jobs/claim','POST',{schemaVersion:1},device);assert.equal(leased.status,200);
    const {job}=await leased.json();assert.ok(job.leaseToken);assert.equal(job.id,initial.job.id);
    const detail=async()=>{const r=await api(env,'/live/jobs?id='+job.id,'GET',undefined,owner);assert.equal(r.status,200);return r.json()};
    assert.equal((await detail()).job.state,'leased');
    const ack={schemaVersion:1,id:job.id,leaseToken:job.leaseToken};
    assert.equal((await api(env,'/live/jobs/ack','POST',ack,device)).status,200);
    assert.equal((await detail()).job.state,'running');
    const result={...ack,ok:true,result:{probe:'connectivity',agent:'aqsa-noop-v1'}};
    assert.equal((await api(env,'/live/jobs/result','POST',result,device)).status,200);
    const confirmed=await detail();assert.equal(confirmed.job.state,'completed');
    const serialized=JSON.stringify(confirmed);
    assert.ok(!serialized.includes(job.leaseToken));assert.ok(!serialized.includes(env.LIVE_JOBS_DEVICE_TOKEN));
    assert.equal((await api(env,'/live/jobs/claim','POST',{schemaVersion:1},device)).status,204);
  }finally{db.close()}
});
