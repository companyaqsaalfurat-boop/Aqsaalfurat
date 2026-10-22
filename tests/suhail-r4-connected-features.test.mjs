// Staging-only end-to-end integration with generated Worker and SQLite D1 stand-in.
// NO production resources, network delivery, printers or company records.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import worker from '../bot/single/worker.js';
import {sqliteD1,MemoryKV} from './helpers/d1.mjs';

const ORIGIN='https://suhail.test';
const K='a'.repeat(64);
function fixture({knowledge=false,notifications=false}={}){
 const {db,adapter}=sqliteD1();
 for(const x of [
   '../bot/cloudflare/suhail-memory/migrations/0002_knowledge_REVIEW_ONLY.sql',
   '../bot/cloudflare/suhail-notifications/migrations/0001_suhail_notifications_REVIEW_ONLY.sql'
 ])db.exec(readFileSync(new URL(x,import.meta.url),'utf8'));
 const env={
  AQSA_LIVE_ENABLED:'1',AQSA_LIVE_DB:adapter,OFFICE_KV:new MemoryKV(),
  AQSA_SESSION_SECRET:'s'.repeat(48),AQSA_COMPANY_ID:'aqsa-alfurat',
  AQSA_LIVE_ORIGIN:ORIGIN,OFFICE_PIN:'owner-pin-test',MANAGER_PIN:'manager-pin-test',
  AQSA_DEVICE_OPS:'device_status',AQSA_DEVICE_ID:'office-laptop',AQSA_DEVICE_SECRET:'device-secret-for-tests-only-0123456789abcdef',
  SUHAIL_KNOWLEDGE_V2_ENABLED:knowledge?'1':'0',
  SUHAIL_NOTIFICATIONS_V2_ENABLED:notifications?'1':'0'
 };
 const ctx={waitUntil(){}};
 const call=(path,opts={})=>worker.fetch(new Request(ORIGIN+path,opts),env,ctx);
 const login=async pin=>{
  const res=await call('/api/aqsa/v1/session/login',{method:'POST',
   headers:{origin:ORIGIN,'content-type':'application/json'},body:JSON.stringify({pin})});
  assert.equal(res.status,200);
  const obj=await res.json();
  return {cookie:res.headers.get('set-cookie').split(';')[0],csrf:obj.csrf_token};
 };
 const api=async(path,{session=null,method='GET',body=null,csrf=true}={})=>{
  const headers={...(session?{cookie:session.cookie}:{}),
   ...(body!==null?{'content-type':'application/json'}:{})};
  if(session&&method!=='GET'&&csrf){headers.origin=ORIGIN;headers['x-aqsa-csrf']=session.csrf;}
  const res=await call(path,{method,headers,...(body!==null?{body:JSON.stringify(body)}:{})});
  return {status:res.status,body:await res.json()};
 };
 return {db,env,call,login,api,close:()=>db.close()};
}

test('R4: curated knowledge is connected to the Worker, owner writes only, manager reads company records',async t=>{
 const k=fixture({knowledge:true});t.after(()=>k.close());
 const owner=await k.login('owner-pin-test'),manager=await k.login('manager-pin-test');
 const path='/api/aqsa/v1/suhail/knowledge';
 assert.equal((await k.api(path+'?q=cable')).status,401);
 const item={id:'cable_1',title:'Cable reference',excerpt:'cable specification needs verification',
  source_ref:'internal-reference-1',source_sha256:K,visibility:'company'};
 assert.equal((await k.api(path,{session:manager,method:'POST',body:item})).status,403);
 assert.equal((await k.api(path,{session:owner,method:'POST',body:item,csrf:false})).status,403);
 const added=await k.api(path,{session:owner,method:'POST',body:item});
 assert.equal(added.status,201);
 assert.equal(added.body.source_status,'owner_declared_unverified');
 const result=await k.api(path+'?q=cable',{session:manager});
 assert.equal(result.status,200);
 assert.equal(result.body.items[0].id,'cable_1');
 assert.equal(result.body.items[0].source_status,'owner_declared_unverified');
 assert.equal((await k.api(path+'/cable_1',{session:manager,method:'DELETE'})).status,403);
 assert.deepEqual(await k.api(path+'/cable_1',{session:owner,method:'DELETE'}),{status:200,body:{deleted:true}});
 assert.deepEqual((await k.api(path+'?q=cable',{session:manager})).body.items,[]);
});
test('R4: knowledge remains disabled without explicit flag even if its table exists',async t=>{
 const k=fixture();t.after(()=>k.close());const owner=await k.login('owner-pin-test');
 assert.equal((await k.api('/api/aqsa/v1/suhail/knowledge?q=cable',{session:owner})).status,503);
});
test('R4: notification inbox derives from canonical D1 job, owner-only receipt, no delivery invoked',async t=>{
 const k=fixture({notifications:true});t.after(()=>k.close());
 const owner=await k.login('owner-pin-test'),manager=await k.login('manager-pin-test');
 const queue=await k.api('/api/aqsa/v1/assistant/turn',{session:owner,method:'POST',
  body:{text:'تقرير حالة اللابتوب',request_id:crypto.randomUUID(),conversation_id:'r4-test',client:'aqsa-live'}});
 assert.equal(queue.status,200);
 assert.equal(queue.body.job?.state,'queued',JSON.stringify(queue));
 const feed=await k.api('/api/aqsa/v1/suhail/notifications',{session:owner});
 assert.equal(feed.status,200);
 assert.ok(feed.body.items.some(x=>x.type==='job_queued'));
 const replay=await k.api('/api/aqsa/v1/assistant/turn',{session:owner,method:'POST',
  body:{text:'تقرير حالة اللابتوب',request_id:queue.body.request_id,conversation_id:'r4-test',client:'aqsa-live'}});
 assert.equal(replay.status,200);
 const afterReplay=await k.api('/api/aqsa/v1/suhail/notifications',{session:owner});
 assert.equal(afterReplay.body.items.filter(x=>x.type==='job_queued').length,1,
  'canonical request replay cannot produce duplicated notifications');
 const other=await k.api('/api/aqsa/v1/suhail/notifications',{session:manager});
 assert.equal(other.status,200);
 assert.deepEqual(other.body.items,[],'manager cannot read owner inbox');
});

test('R4: owner-only knowledge stays hidden from manager even when search terms match',async t=>{
 const k=fixture({knowledge:true});t.after(()=>k.close());
 const owner=await k.login('owner-pin-test'),manager=await k.login('manager-pin-test');
 const item={id:'private_1',title:'Private cable terms',excerpt:'private cable excerpt',
  source_ref:'owner-internal-1',source_sha256:K,visibility:'owner'};
 const path='/api/aqsa/v1/suhail/knowledge';
 assert.equal((await k.api(path,{session:owner,method:'POST',body:item})).status,201);
 assert.equal((await k.api(path+'?q=cable',{session:owner})).body.items.length,1);
 assert.equal((await k.api(path+'?q=cable',{session:manager})).body.items.length,0);
});

test('R4: notification read requires CSRF and is scoped to the signed-in user',async t=>{
 const k=fixture({notifications:true});t.after(()=>k.close());
 const owner=await k.login('owner-pin-test'),manager=await k.login('manager-pin-test');
 const queued=await k.api('/api/aqsa/v1/assistant/turn',{session:owner,method:'POST',
  body:{text:'تقرير حالة اللابتوب',request_id:crypto.randomUUID(),conversation_id:'r4-read-test',client:'aqsa-live'}});
 assert.equal(queued.status,200);
 const feed=await k.api('/api/aqsa/v1/suhail/notifications',{session:owner});
 const id=feed.body.items.find(x=>x.type==='job_queued')?.id;
 assert.match(id,/^suhn_[a-f0-9]{48}$/);
 const route='/api/aqsa/v1/suhail/notifications/'+id+'/read';
 assert.equal((await k.api(route,{session:owner,method:'POST',csrf:false})).status,403);
 const unauthorized=await k.api(route,{session:manager,method:'POST'});
 assert.equal(unauthorized.status,200);
 assert.deepEqual(unauthorized.body,{read:false},'other user cannot mark someone else’s notification');
 assert.deepEqual(await k.api(route,{session:owner,method:'POST'}),{status:200,body:{read:true}});
 const unread=await k.api('/api/aqsa/v1/suhail/notifications/unread-count',{session:owner});
 assert.equal(unread.body.unread,0);
});

test('R4: knowledge D1 outage cannot return stale search or acknowledge a write',async t=>{
 const k=fixture({knowledge:true});t.after(()=>k.close());
 const owner=await k.login('owner-pin-test');
 k.db.exec('DROP TABLE suhail_v2_knowledge');
 const path='/api/aqsa/v1/suhail/knowledge';
 const lookup=await k.api(path+'?q=anything',{session:owner});
 assert.notEqual(lookup.status,200);
 const create=await k.api(path,{session:owner,method:'POST',body:{
   id:'ref_1',title:'Reference',excerpt:'Example only',source_ref:'local-source',
   source_sha256:K,visibility:'owner'}});
 assert.notEqual(create.status,201);
});
