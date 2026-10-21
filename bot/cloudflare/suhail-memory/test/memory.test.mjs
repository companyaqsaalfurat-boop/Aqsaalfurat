import test from 'node:test';
import assert from 'node:assert/strict';
import {createMemoryStore} from '../store.mjs';
import {createMemoryApi} from '../api.mjs';
import {ApiError} from '../../aqsa-executor/validation.mjs';
function fakeD1(){
 const records=new Map();
 let fail=false;
 return {setFail(v){fail=v},prepare(sql){let values=[];
  return {bind(...a){values=a;return this;},async first(){
   if(fail)throw new Error('D1_OFFLINE');
   const key=values.slice(0,2).join(':');
   if(!sql.startsWith('SELECT'))throw new Error('SELECT_EXPECTED');
   return records.get(key)??null;
  },async run(){
   if(fail)throw new Error('D1_OFFLINE');
   const key=values.slice(0,2).join(':');
   if(sql.startsWith('INSERT'))records.set(key,{preference_value:values[3],updated_at:values[4]});
   else if(sql.startsWith('DELETE'))records.delete(key);
   else throw new Error('SQL_UNEXPECTED');
   return {success:true};
  }}}
 };
}
const owner={companyId:'aqsa1',userId:'harith',role:'owner'};
const director={companyId:'aqsa1',userId:'hussein',role:'director'};
test('explicit memory survives new store instance; scoped by company and user',async()=>{
 const db=fakeD1(), first=createMemoryStore(db,{now:()=>500});
 assert.deepEqual(await first.setPreference(owner,'Kirkuk'),{governorate:'Kirkuk'});
 assert.deepEqual(await createMemoryStore(db).getPreference(owner),{governorate:'Kirkuk',updated_at:500});
 assert.equal(await first.getPreference(director),null);
 assert.equal(await first.getPreference({...owner,companyId:'aqsa2'}),null);
 await assert.rejects(()=>first.setPreference(owner,'SELECT * FROM keys'),e=>e.code==='MEMORY_GOVERNORATE_NOT_ALLOWED');
 assert.deepEqual(await first.deletePreference(owner),{deleted:true});
 assert.equal(await first.getPreference(owner),null);
});
test('memory D1 failures do not create false state',async()=>{
 const db=fakeD1(),store=createMemoryStore(db);
 db.setFail(true);
 await assert.rejects(()=>store.setPreference(owner,'Kirkuk'),/D1_OFFLINE/);
 await assert.rejects(()=>store.getPreference(owner),/D1_OFFLINE/);
});
test('memory HTTP API requires canonical user and mutation auth, rejects unsafe bodies',async()=>{
 const db=fakeD1(), store=createMemoryStore(db), authorized=[];
 const api=createMemoryApi({store,verifySession:async(req,{mutation})=>{
  authorized.push(mutation);
  if(req.headers.get('x-csrf')!=='ok'&&mutation)throw new ApiError('CSRF_VERIFICATION_REQUIRED',403);
  return owner;
 }});
 const req=(method,body,csrf='ok')=>new Request('https://test.example/api/aqsa/v1/suhail/memory/preference',
  {method,headers:{...(csrf?{'x-csrf':csrf}:{}),...(body!==undefined?{'content-type':'application/json'}:{})},
   ...(body!==undefined?{body:JSON.stringify(body)}:{})});
 let r=await api.fetch(req('PUT',{governorate:'Kirkuk'}));
 assert.equal(r.status,200);
 assert.equal((await r.json()).preference.governorate,'Kirkuk');
 r=await api.fetch(req('GET'));assert.equal((await r.json()).preference.governorate,'Kirkuk');
 r=await api.fetch(req('PUT',{governorate:'Baghdad',userId:'hussein'}));assert.equal(r.status,400);
 r=await api.fetch(req('PUT',{governorate:'Baghdad'},''));assert.equal(r.status,403);
 r=await api.fetch(req('DELETE'));assert.equal(r.status,200);
 assert.deepEqual(authorized,[true,false,true,true,true]);
});
