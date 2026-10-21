import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {D1NotificationStore,createSuhailNotificationEngine} from '../src/index.mjs';
const owner={verified:true,userId:'harith',companyId:'aqsa',role:'owner'};
const manager={verified:true,userId:'hussein',companyId:'aqsa',role:'director'};
const now=Date.parse('2026-10-21T18:00:00Z');
function createDB(){
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec('PRAGMA foreign_keys=ON;');
 sqlite.exec(readFileSync(new URL('../migrations/0001_suhail_notifications_REVIEW_ONLY.sql',import.meta.url),'utf8'));
 const prep=(sql)=>({
  bind(...args){
   const stmt=sqlite.prepare(sql);
   return {
    async run(){const r=stmt.run(...args);return {meta:{changes:r.changes}};},
    async first(){return stmt.get(...args)||null;},
    async all(){return {results:stmt.all(...args)};}
   };
  }
 });
 return {sqlite,prepare:prep,async batch(stmts){
  sqlite.exec('BEGIN TRANSACTION');
  try{
   const result=[];for(const stmt of stmts)result.push(await stmt.run());
   sqlite.exec('COMMIT');return result;
  }catch(e){sqlite.exec('ROLLBACK');throw e;}
 }};
}
function service(){
 const db=createDB(),store=new D1NotificationStore(db);
 const engine=createSuhailNotificationEngine({store,now:()=>now,
  resolveVerifiedRecord:async(type,id)=>({kind:'tender',id,companyId:'aqsa',revision:'stable-v1',
   state:'open',classification:'company',
   source:{system:'tender-feed',reference:'verified-source',verifiedAt:now-1000},
   recipients:[{userId:'harith',companyId:'aqsa',role:'owner'},{userId:'hussein',companyId:'aqsa',role:'director'}]})});
 return {db,store,engine};
}
test('D1 migration schema, feed, read, filters and idempotency',async()=>{
 const {db,engine}=service();
 const a=await engine.publishSuhailEvent({type:'new_tender',subjectId:'t1'});
 assert.equal(a.inserted,true);
 assert.equal((await engine.publishSuhailEvent({type:'new_tender',subjectId:'t1'})).inserted,false);
 assert.equal((await engine.getUnreadCount(owner)).unread,1);
 assert.equal((await engine.getUnreadCount(manager)).unread,1);
 assert.equal((await engine.listUserNotifications(owner,{unread:true})).length,1);
 assert.equal((await engine.markNotificationRead(owner,a.event_id)).read,true);
 assert.equal((await engine.getUnreadCount(owner)).unread,0);
 assert.equal((await engine.getUnreadCount(manager)).unread,1);
 const raw=db.sqlite.prepare('SELECT count(*) AS n FROM suhn_events').get();
 assert.equal(raw.n,1);
 db.sqlite.close();
});
test('D1 CAS delivery claim allows single active sender, retryable only after due',async()=>{
 const {db,store,engine}=service();
 const e=await engine.publishSuhailEvent({type:'new_tender',subjectId:'t3'});
 const props={key:'delivery_test1',eventId:e.event_id,userId:owner.userId,channel:'telegram',target:'telegram',nowMs:now};
 assert.equal((await Promise.all([store.claimDelivery(props),store.claimDelivery(props)])).filter(Boolean).length,1);
 assert.equal(await store.reconcileExpiredLeases(now+61000),1);
 assert.equal(await store.claimDelivery({...props,nowMs:now+62000}),null);
 // Provider cannot be presumed to have failed after an abandoned request.
 const r=db.sqlite.prepare("SELECT status FROM suhn_deliveries WHERE delivery_id='delivery_test1'").get();
 assert.equal(r.status,'uncertain');
 db.sqlite.close();
});
test('D1 enforces company, role and subscription security',async()=>{
 const {db,store,engine}=service();
 const e=await engine.publishSuhailEvent({type:'new_tender',subjectId:'t2'});
 assert.equal(await store.getInbox({...owner,companyId:'other'},e.event_id),null);
 const subscription={id:'push_abc',endpoint:'https://fcm.googleapis.com/fcm/send/abc',p256dh:'A'.repeat(55),auth:'B'.repeat(22)};
 await store.upsertSubscription(owner,subscription);
 assert.equal(await store.getSubscription(manager,subscription.id),null);
 assert.equal((await store.listSubscriptions(owner)).length,1);
 assert.equal(await store.revokeSubscription(manager,subscription.id),false);
 assert.equal(await store.revokeSubscription(owner,subscription.id),true);
 await store.setPreferences(owner,{audio:true,quietStart:'21:00'});
 assert.equal((await store.getPreferences(owner)).audio,true);
 assert.equal((await store.getPreferences(manager)).audio,false);
 db.sqlite.close();
});
