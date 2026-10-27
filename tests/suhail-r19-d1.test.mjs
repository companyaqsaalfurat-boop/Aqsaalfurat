import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {R19D1Store} from '../bot/cloudflare/suhail-r19/store.mjs';
import {sha256} from '../bot/cloudflare/aqsa-executor/crypto.mjs';
function storage(){
 const db=new DatabaseSync(':memory:');
 db.exec(readFileSync(new URL('../bot/cloudflare/suhail-r19/suhail_r19_001_REVIEW_ONLY.sql',import.meta.url),'utf8'));
 return {db,adapter:{prepare(sql){
  let params=[];return {bind(...p){params=p;return this;},async first(){return db.prepare(sql).get(...params)??null;},
   async run(){const out=db.prepare(sql).run(...params);return {meta:{changes:out.changes}};}};
 }}};
}
test('R19 D1 SQL atomic claim, nonce replay, exact review->owner->staging transitions',async()=>{
 const {db,adapter}=storage(),store=new R19D1Store(adapter),id=crypto.randomUUID(),requestId=crypto.randomUUID();
 const obj={id,requestId,userId:'owner',companyId:'aqsa',recipient:'وزارة',subject:'موضوع',body:'نص كتاب تجريبي',at:1000};
 try{
  assert.equal((await store.create(obj)).state,'queued');
  assert.equal((await store.create(obj)).id,id);
  assert.equal(await store.nonce('device1','nonce-one',1000),true);
  assert.equal(await store.nonce('device1','nonce-one',1000),false);
  assert.equal(await store.claim('review','other-company-device',crypto.randomUUID(),1001,'other'),null);
  assert.equal(await store.claim('review','unscoped',crypto.randomUUID(),1001),null);
  const claims=await Promise.all([store.claim('review','manager',crypto.randomUUID(),1001,'aqsa'),store.claim('review','manager',crypto.randomUUID(),1001,'aqsa')]);
  assert.equal(claims.filter(Boolean).length,1,'only one D1 update can lease');
  const held=claims.find(Boolean);
  assert.equal((await store.approve(id,'owner','a'.repeat(64),1002)),null,'must review first');
  const done=await store.reviewed(id,'manager',held.leaseHash,'a'.repeat(64),123,'r19/review/example.docx',1003);
  assert.equal(done.state,'review_ready');
  assert.equal((await store.approve(id,'intruder','a'.repeat(64),1004)),null);
  assert.equal((await store.approve(id,'owner','b'.repeat(64),1004)),null);
  assert.equal((await store.approve(id,'owner','a'.repeat(64),1004)).state,'print_authorized');
  const printerToken=crypto.randomUUID(),print=await store.claim('printer','printer',printerToken,1005,'aqsa');
  assert.equal(print.state,'printer_leased');
  assert.equal((await store.staged(id,'manager',print.leaseHash,'a'.repeat(64),1006)),null);
  assert.equal((await store.staged(id,'printer',print.leaseHash,'b'.repeat(64),1006)),null);
  assert.equal((await store.staged(id,'printer',print.leaseHash,'a'.repeat(64),1006)).state,'printer_staged');
  assert.equal((await store.staged(id,'printer',print.leaseHash,'a'.repeat(64),1007)),null,'cannot double-complete');
 }finally{db.close();}
});
test('R19 D1 expired lease is uncertain and never claimed again',async()=>{
 const {db,adapter}=storage(),store=new R19D1Store(adapter);
 try{
  const id=crypto.randomUUID();
  await store.create({id,requestId:crypto.randomUUID(),userId:'o',companyId:'aqsa',recipient:'A',subject:'B',body:'C',at:1000});
  const c=await store.claim('review','review-laptop',crypto.randomUUID(),1000,'aqsa');
  await store.markExpired(1301);
  assert.equal((await store.get(id)).state,'review_uncertain');
  assert.equal(await store.claim('review','other',crypto.randomUUID(),1302,'aqsa'),null);
  assert.equal(await store.reviewed(id,'review-laptop',c.leaseHash,'f'.repeat(64),10,'key',1302),null);
 }finally{db.close();}
});
