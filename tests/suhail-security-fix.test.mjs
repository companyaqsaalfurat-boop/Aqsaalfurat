import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {recordBoundDecision,verifyPackageAuthorization,decisionGuardKey} from
  '../bot/cloudflare/aqsa-integration/decisions.mjs';
import {createSessionAuth} from '../bot/cloudflare/aqsa-integration/session.mjs';

const tenderId='T-123',companyId='co-a';
const tender={id:tenderId,title:'اختبار مناقصة',entity:'شركة',close:'2027-12-30',number:'12'};
const reviewedJob={id:'a123456',purpose:'tender_analysis',ref:{tender:tenderId},
  status:'done',result:'تم تحليل الوثائق والشروط والأهلية والمدة والأسعار والضمانات والمخاطر، وتحتاج هذه المناقصة إلى مراجعة بشرية قبل القرار.'.repeat(2)};
function memoryKV(){
 const data=new Map([['itp',JSON.stringify({items:[tender]})]]);
 return {data,async get(k){return data.get(k)??null;},async put(k,v){data.set(k,v);},
   async delete(k){data.delete(k);}};
}
function fakeD1(){
 const rows=[];
 return {rows,fail:false,prepare(sql){let args=[];
   return {bind(...v){args=v;return this;},
     async run(){
       if(sql.includes('INSERT INTO aqsa_decisions')){
         if(db.fail)throw Error('D1_UNAVAILABLE');
         const cols=['decision_id','tender_id','company_id','purpose','decision','tender_version',
           'analysis_ref','analysis_hash','binding_hash','decided_by','decided_at','expires_at'];
         rows.push(Object.fromEntries(cols.map((c,i)=>[c,args[i]])));
       }
       return {success:true};
     },
     async first(){
       return rows.filter(r=>r.tender_id===args[0]&&r.company_id===args[1]&&r.purpose===args[2])
        .sort((a,b)=>b.decided_at-a.decided_at).at(0)??null;
     }};
 },
 async batch(statements){
   const original=rows.length;
   try{const results=[];for(const stmt of statements)results.push(await stmt.run());return results;}
   catch(e){rows.length=original;throw e;}
 } };
}
let db;
const testGate=async ids=>{
  const row=db.rows.filter(r=>r.tender_id===ids.tender_id&&r.company_id===ids.company_id)
    .sort((a,b)=>b.decided_at-a.decided_at).at(0);
  return row?{decision:row.decision,decision_id:row.decision_id}:null;
};
const authorized=(kv,ids,now)=>verifyPackageAuthorization(db,kv,ids,now,testGate);
test('D1 outage when manager says skip leaves sticky block and no false authorization',async()=>{
 const kv=memoryKV();db=fakeD1();
 kv.data.set('ai:jobs',JSON.stringify([reviewedJob]));
 await recordBoundDecision(db,kv,{tenderId,companyId,decision:'enter',now:100,
   analysisJobId:reviewedJob.id,analysisReviewed:true});
 const ids={tender_id:tenderId,company_id:companyId};
 assert.equal((await authorized(kv,ids,101)).authorized,true);
 db.fail=true;
 await assert.rejects(recordBoundDecision(db,kv,{tenderId,companyId,decision:'skip',now:102}),/D1_UNAVAILABLE/);
 assert.ok(await kv.get(decisionGuardKey(tenderId,companyId)));
 assert.deepEqual((await authorized(kv,ids,103)).authorized,false);
 db.fail=false;
 await recordBoundDecision(db,kv,{tenderId,companyId,decision:'skip',now:104});
 assert.equal((await authorized(kv,ids,105)).authorized,false);
});
test('arbitrary completed job cannot be passed off as reviewed tender analysis',async()=>{
 const kv=memoryKV();db=fakeD1();
 kv.data.set('ai:jobs',JSON.stringify([{...reviewedJob,purpose:'general'}]));
 const payload={tenderId,companyId,decision:'enter',now:100,analysisJobId:reviewedJob.id};
 await assert.rejects(recordBoundDecision(db,kv,{...payload,analysisReviewed:true}),/MANAGER_REVIEWED_ANALYSIS_REQUIRED/);
 kv.data.set('ai:jobs',JSON.stringify([reviewedJob]));
 await assert.rejects(recordBoundDecision(db,kv,{...payload,analysisReviewed:false}),/MANAGER_REVIEWED_ANALYSIS_REQUIRED/);
 assert.equal(db.rows.length,0);
 await recordBoundDecision(db,kv,{...payload,analysisReviewed:true});
 assert.equal((await authorized(kv,{tender_id:tenderId,company_id:companyId},101)).authorized,true);
 const tampered={...reviewedJob,result:reviewedJob.result+' تم تعديل النتيجة'};
 kv.data.set('ai:jobs',JSON.stringify([tampered]));
 assert.equal((await authorized(kv,{tender_id:tenderId,company_id:companyId},102)).authorized,false);
});
test('login failures from other IP addresses cannot globally lock correct user',async()=>{
 const failures=new Map();
 const store={
  async loginFailures(bucket,now,seconds,{increment}){
    let n=failures.get(bucket)||0;if(increment){n++;failures.set(bucket,n);}return n;
  },
  async createLiveSession(){},async readLiveSession(){return null;}
 };
 const origin='https://company.invalid';
 const auth=createSessionAuth({secret:'long-session-secret-'.repeat(3),origin,store,
   resolvePin:async pin=>pin==='correct'?{userId:'a',role:'owner',companyId:'co-a',secretFp:'fp'}:null});
 const request=(pin,ip)=>new Request(origin+'/api/aqsa/v1/session/login',{
   method:'POST',headers:{origin,'cf-connecting-ip':ip,'content-type':'application/json'},body:JSON.stringify({pin})});
 for(let ip=1;ip<=6;ip++){
   for(let tries=0;tries<9;tries++){
     const res=await auth.login(request('wrong',`198.51.100.${ip}`));
     assert.equal(res.status,401);
   }
 }
 const correct=await auth.login(request('correct','198.51.100.99'));
 assert.equal(correct.status,200);
});
test('sensitive endpoint and PIN storage regressions',async()=>{
 const worker=await readFile(new URL('../bot/cloudflare/worker.js',import.meta.url),'utf8');
 assert.match(worker,/MANAGEMENT_DECISION_NOT_CONFIRMED/);
 assert.ok(worker.includes("safe.headers.set('Cache-Control', 'no-store, private')"));
 assert.ok(worker.includes('return out;'));
 for(const name of ['office.html','nexus.html']){
   const t=await readFile(new URL('../bot/cloudflare/'+name,import.meta.url),'utf8');
   assert.ok(t.includes('if(k === "aqsa-office-pin")'));
 }
 const hq=await readFile(new URL('../bot/cloudflare/hq.html',import.meta.url),'utf8');
 assert.doesNotMatch(hq,/sessionStorage\.setItem\('aqsa-hq-session',pin\)/);
 const ci=await readFile(new URL('../.github/workflows/validate.yml',import.meta.url),'utf8');
 assert.doesNotMatch(ci,/branches-ignore:/);
});
