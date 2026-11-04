import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createOutgoing} from '../outgoing.mjs';
import {createRoutes} from '../routes.mjs';
import {signDevice} from '../crypto.mjs';
import {outgoingForOwner} from '../../aqsa-integration/worker.mjs';
const SECRET='f'.repeat(40),OFFICE='o'.repeat(40),T=1_700_000_000;
function d1(raw){
 const db=raw||new DatabaseSync(':memory:');
 db.exec(readFileSync(new URL('../aqsa_executor_004_outgoing_REVIEW_ONLY.sql',import.meta.url),'utf8'));
 return {prepare(sql){let v=[];return {bind(...p){v=p;return this;},async first(){return db.prepare(sql).get(...v)??null;},
  async run(){return {meta:{changes:db.prepare(sql).run(...v).changes}};},async all(){return {results:db.prepare(sql).all(...v)};}};},
  async batch(st){db.exec('BEGIN');try{const r=[];for(const s of st)r.push(await s.run());db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}}};
}
async function setup({enabled=true,seed=true}={}){
 const raw=new DatabaseSync(':memory:'),db=d1(raw),o=createOutgoing(db,{now:()=>T});
 if(seed)await o.seed({companyId:'aqsa',nextNumber:50});
 const nonces=new Set();
 const routes=createRoutes({executor:{},store:{rememberNonce:async(d,n)=>!nonces.has(n)&&!!nonces.add(n)},
  verifyHumanRequest:async()=>({verified:true,userId:'hussein',role:'director',csrfVerified:true}),
  deviceSecrets:{'harith-laptop':SECRET,'office-laptop':OFFICE},now:()=>T,
  outgoing:enabled?o:null,outgoingCompanyId:'aqsa',factoryDeviceIds:['harith-laptop']});
 return {routes,db:raw};
}
const PATH='/api/aqsa/v1/agent/outgoing/reserve';
async function call(routes,body,{id='harith-laptop',secret=SECRET,sign=true,nonce='n'+Math.random().toString(36).slice(2,12)+'abcd'}={}){
 const raw=JSON.stringify(body),h={'content-type':'application/json'};
 if(sign){h['x-aqsa-device-id']=id;h['x-aqsa-timestamp']=String(T);h['x-aqsa-nonce']=nonce;
  h['x-aqsa-signature']=await signDevice({secret,method:'POST',path:PATH,body:raw,timestamp:String(T),nonce});}
 const r=await routes.fetch(new Request('https://x'+PATH,{method:'POST',headers:h,body:raw}));
 return {status:r.status,body:await r.json()};
}
test('factory-signed reserve hands out numbers; they are logged against the device',async()=>{
 const {routes,db}=await setup();
 const a=await call(routes,{count:2,subject:'حزمة LMD-18',tender_number:'LMD-18',ref:'x1'});
 assert.equal(a.status,200);assert.deepEqual(a.body.numbers,[50,51]);
 const b=await call(routes,{count:1});
 assert.deepEqual(b.body.numbers,[52]);
 assert.equal(db.prepare('SELECT reserved_by r FROM aqsa_outgoing_log WHERE number=50').get().r,'factory:harith-laptop');
});
test('unsigned, wrong key, office laptop, and disabled/unseeded are refused',async()=>{
 const {routes,db}=await setup();
 assert.equal((await call(routes,{count:1},{sign:false})).status,401);
 assert.equal((await call(routes,{count:1},{secret:'z'.repeat(40)})).status,401);
 const office=await call(routes,{count:1},{id:'office-laptop',secret:OFFICE});
 assert.equal(office.status,403);
 assert.equal((await call(routes,{count:1,extra:1})).status,400);
 assert.equal(db.prepare('SELECT next_number n FROM aqsa_outgoing_counter').get().n,50);
 assert.equal((await call((await setup({enabled:false})).routes,{count:1})).body.error,'OUTGOING_COUNTER_DISABLED');
 const un=await call((await setup({seed:false})).routes,{count:1});
 assert.equal(un.status,409);assert.equal(un.body.error,'counter_not_seeded');
});
test('human session (manager) cannot reach the reserve route',async()=>{
 const {routes}=await setup();
 const r=await routes.fetch(new Request('https://x'+PATH,{method:'POST',headers:{'content-type':'application/json',cookie:'s=1'},body:'{"count":1}'}));
 assert.equal(r.status,401);
});
test('owner path (PC_KEY side): next/reserve/log/seed, seed once, off by default',async()=>{
 const env={AQSA_OUTGOING_COUNTER_ENABLED:'1',AQSA_LIVE_DB:d1(),AQSA_COMPANY_ID:'aqsa'};
 assert.equal((await outgoingForOwner({AQSA_LIVE_DB:env.AQSA_LIVE_DB,AQSA_COMPANY_ID:'aqsa'},{action:'next'},'Claude')).status,503);
 assert.equal((await outgoingForOwner(env,{action:'next'},'Claude')).body.error,'counter_not_seeded');
 assert.equal((await outgoingForOwner(env,{action:'seed',next_number:243},'Claude')).status,200);
 assert.equal((await outgoingForOwner(env,{action:'seed',next_number:1},'Claude')).body.error,'already_seeded');
 assert.equal((await outgoingForOwner(env,{action:'next'},'Claude')).body.next_number,243);
 const r=await outgoingForOwner(env,{action:'reserve',count:2,subject:'s'},'Codex');
 assert.deepEqual(r.body.numbers,[243,244]);
 assert.equal((await outgoingForOwner(env,{action:'log'},'Claude')).body.entries[0].reserved_by,'owner:Codex');
 assert.equal((await outgoingForOwner(env,{action:'zzz'},'Claude')).status,400);
});
