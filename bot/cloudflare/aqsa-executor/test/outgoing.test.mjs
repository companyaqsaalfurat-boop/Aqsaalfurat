import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createOutgoing} from '../outgoing.mjs';
function sqlite(){
 const db=new DatabaseSync(':memory:');
 db.exec(readFileSync(new URL('../aqsa_executor_004_outgoing_REVIEW_ONLY.sql',import.meta.url),'utf8'));
 return {db,d1:{
  prepare(sql){let v=[];return {bind(...p){v=p;return this;},
   async first(){return db.prepare(sql).get(...v)??null;},
   async run(){return {meta:{changes:db.prepare(sql).run(...v).changes}};},
   async all(){return {results:db.prepare(sql).all(...v)};}};},
  async batch(stmts){db.exec('BEGIN');try{const r=[];for(const s of stmts)r.push(await s.run());db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}}
 }};
}
const code=p=>p.then(()=>null,e=>e.code??e.message);
test('unseeded counter refuses; seed once; second seed refused',async()=>{
 const {d1}=sqlite(),o=createOutgoing(d1);
 assert.equal(await code(o.reserve({companyId:'aqsa',count:1,by:'t'})),'counter_not_seeded');
 assert.equal(await code(o.next('aqsa')),'counter_not_seeded');
 assert.deepEqual(await o.seed({companyId:'aqsa',nextNumber:300}),{company_id:'aqsa',next_number:300});
 assert.equal(await code(o.seed({companyId:'aqsa',nextNumber:5})),'already_seeded');
 assert.equal((await o.next('aqsa')).next_number,300);
});
test('20 concurrent reservations get distinct consecutive numbers',async()=>{
 const {d1,db}=sqlite(),o=createOutgoing(d1);
 await o.seed({companyId:'aqsa',nextNumber:100});
 const out=await Promise.all(Array.from({length:20},(_,i)=>o.reserve({companyId:'aqsa',count:1,by:'factory',meta:{subject:'s'+i,ref:'r'+i}})));
 const nums=out.flatMap(r=>r.numbers).sort((a,b)=>a-b);
 assert.deepEqual(nums,Array.from({length:20},(_,i)=>100+i));
 assert.equal(db.prepare('SELECT next_number n FROM aqsa_outgoing_counter').get().n,120);
 assert.equal(db.prepare('SELECT COUNT(*) c FROM aqsa_outgoing_log').get().c,20);
});
test('skipped numbers are passed over, batch reservation is consecutive',async()=>{
 const {d1}=sqlite(),o=createOutgoing(d1);
 await o.seed({companyId:'aqsa',nextNumber:10,skipped:[11,13]});
 assert.equal((await o.next('aqsa')).next_number,10);
 assert.deepEqual((await o.reserve({companyId:'aqsa',count:4,by:'t'})).numbers,[10,12,14,15]);
 assert.equal((await o.next('aqsa')).next_number,16);
});
test('same ref replays the same numbers; a clashing count is refused',async()=>{
 const {d1}=sqlite(),o=createOutgoing(d1);
 await o.seed({companyId:'aqsa',nextNumber:1});
 const a=await o.reserve({companyId:'aqsa',count:2,by:'t',meta:{ref:'pkg-1'}});
 const b=await o.reserve({companyId:'aqsa',count:2,by:'t',meta:{ref:'pkg-1'}});
 assert.deepEqual(b.numbers,a.numbers);assert.equal(b.replayed,true);
 assert.equal(await code(o.reserve({companyId:'aqsa',count:3,by:'t',meta:{ref:'pkg-1'}})),'REF_COUNT_CONFLICT');
 assert.equal((await o.next('aqsa')).next_number,3);
});
test('concurrent requests with the same ref reserve only one batch',async()=>{
 const {d1,db}=sqlite(),o=createOutgoing(d1);
 await o.seed({companyId:'aqsa',nextNumber:243});
 const results=await Promise.all(Array.from({length:20},()=>o.reserve({companyId:'aqsa',count:2,by:'t',meta:{ref:'same'}})));
 for(const result of results)assert.deepEqual(result.numbers,[243,244]);
 assert.equal((await o.next('aqsa')).next_number,245);
 assert.equal(db.prepare('SELECT COUNT(*) c FROM aqsa_outgoing_log').get().c,2);
});
test('concurrent same-ref requests with conflicting counts cannot reserve twice',async()=>{
 const {d1,db}=sqlite(),o=createOutgoing(d1);
 await o.seed({companyId:'aqsa',nextNumber:243});
 const requests=[1,2].map(count=>o.reserve({companyId:'aqsa',count,by:'t',meta:{ref:'same'}}));
 const results=await Promise.allSettled(requests),success=results.find(r=>r.status==='fulfilled');
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(results.find(r=>r.status==='rejected').reason.code,'REF_COUNT_CONFLICT');
 assert.equal(db.prepare('SELECT COUNT(*) c FROM aqsa_outgoing_log').get().c,success.value.numbers.length);
 assert.equal((await o.next('aqsa')).next_number,243+success.value.numbers.length);
});
test('bad input is refused and log lists newest first',async()=>{
 const {d1}=sqlite(),o=createOutgoing(d1);
 await o.seed({companyId:'aqsa',nextNumber:1});
 for(const count of [0,21,1.5,'2'])assert.equal(await code(o.reserve({companyId:'aqsa',count,by:'t'})),'INVALID_COUNT');
 assert.equal(await code(o.reserve({companyId:'../x',count:1,by:'t'})),'INVALID_COMPANY');
 await o.reserve({companyId:'aqsa',count:2,by:'t',meta:{subject:'x'}});
 const l=await o.log('aqsa');
 assert.deepEqual(l.entries.map(e=>e.number),[2,1]);
});
