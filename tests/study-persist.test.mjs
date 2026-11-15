// V3-7c: the in-app study is saved where the manager's app reads it (ai:jobs + study:<company>:<tender>).
import test from 'node:test';
import assert from 'node:assert/strict';
import {MemoryKV} from './helpers/d1.mjs';
import {MemoryStore} from '../bot/cloudflare/aqsa-executor/memory-store.mjs';
import {createSuhailV2Routes} from '../bot/cloudflare/aqsa-integration/suhail-v2.mjs';
import {createAppV3Api,makeStudyPersister,studyKey,STUDY_MAX_BYTES} from '../bot/cloudflare/aqsa-integration/app-v3.mjs';
import {createAppHomeApi} from '../bot/cloudflare/aqsa-integration/app-home.mjs';

const study=(o={})=>({schema_version:2,source:{name:'a.pdf',sha256:'x'},tender:{title:'مناقصة الصيانة'},contradictions:['تناقض'],eligibility_notes:['أهلية'],
 study_text:'دراسة أولية للمناقصة: الأهلية، الفلوس، الدفع، الغرامات. الحكم: ندخل.',missing_information:['ناقص'],
 recommendation:{verdict:'enter',headline:'ندخل بشرط التخويل',reasons:[{text:'سبب',kind:'x',pages:[3]}]},facts:{},facts_pages:{},
 legal_checks:[{id:'bid_security',rule:'م27',status:'ok',text_ar:'تمام'}],pdf_base64:'AAAA',...o});
const NOW=Date.parse('2026-11-14T10:00:00Z');
function rig({jobs=[],failSave=false,failKv=false,notify=true}={}){
 const kv=new MemoryKV({'ai:jobs':JSON.stringify(jobs)});
 const puts=[];const put=kv.put.bind(kv);kv.put=async(k,v,o)=>{if(failKv&&k.startsWith('study:'))throw new Error('kv down');puts.push([k,v,o]);return put(k,v,o);};
 const sent=[];
 const jobsApi={get:async()=>JSON.parse(await kv.get('ai:jobs')),save:async l=>{if(failSave)throw new Error('save down');await put('ai:jobs',JSON.stringify(l.slice(0,60)));}};
 const persist=makeStudyPersister({kv,jobs:jobsApi,notifyManager:notify?async t=>{sent.push(t);}:null,now:()=>NOW});
 return {kv,puts,sent,persist};
}
const jobsOf=async kv=>JSON.parse(await kv.get('ai:jobs'));
const args=(o={})=>({requestId:'doc-r1',tenderId:'T100',companyId:'aqsa-alfurat',study:study(),...o});

test('persist: one tender_analysis job shaped like the existing ones, idempotent on retry, notifies once',async()=>{
 const k=rig();
 assert.deepEqual(await k.persist(args()),{persisted:true,job_id:'doc-r1'});
 const j=await jobsOf(k.kv);assert.equal(j.length,1);
 assert.equal(j[0].purpose,'tender_analysis');assert.equal(j[0].status,'done');assert.equal(j[0].ref.tender,'T100');
 assert.equal(j[0].id,'doc-r1');assert.ok(j[0].at&&j[0].upd&&j[0].done_at);
 assert.match(j[0].result,/الحكم: ندخل/);assert.match(j[0].result,/^ندخل بشرط التخويل/);
 await k.persist(args());
 assert.equal((await jobsOf(k.kv)).length,1);assert.equal(k.sent.length,1);
 assert.match(k.sent[0],/دراسة مناقصة جاهزة: مناقصة الصيانة\. افتح التطبيق وقرّر\./);
});
test('persist: KV study shape, TTL 365d, company scoped, no pdf/base64, size cap',async()=>{
 const k=rig();await k.persist(args());
 const [key,val,opt]=k.puts.find(p=>p[0].startsWith('study:'));
 assert.equal(key,studyKey('aqsa-alfurat','T100'));assert.equal(opt.expirationTtl,365*86400);
 const rec=JSON.parse(val);assert.equal(rec.job_id,'doc-r1');assert.equal(rec.study.recommendation.verdict,'enter');
 assert.ok(!('pdf_base64' in rec.study));assert.ok(!/AAAA/.test(val));
 const big=rig();
 const r=await big.persist(args({study:study({study_text:'ب'.repeat(19000),contradictions:Array(30).fill('ت'.repeat(590)),eligibility_notes:Array(40).fill('أ'.repeat(590))})}));
 assert.equal(r.persisted,true);
 assert.ok(big.puts.find(p=>p[0].startsWith('study:'))[1].length<=STUDY_MAX_BYTES);
});
test('persist: failure never throws and says persisted:false; notify failure is harmless',async()=>{
 assert.equal((await rig({failSave:true}).persist(args())).persisted,false);
 assert.equal((await rig({failKv:true}).persist(args())).persisted,false);
 const k=rig();const p=makeStudyPersister({kv:k.kv,jobs:{get:async()=>[],save:async()=>{}},notifyManager:async()=>{throw new Error('tg');}});
 assert.equal((await p(args())).persisted,true);
});

function route({flagOn=true,failing=false,run}={}){
 const k=rig({failSave:failing});
 const lane={enabled:true,run:run||(async()=>({ok:true,tier:'sonnet',study:study()}))};
 const api=createSuhailV2Routes({verifySession:async()=>({userId:'u1',role:'owner',companyId:'aqsa-alfurat',verified:true}),store:new MemoryStore(),
  documentLane:lane,studyPersist:flagOn?k.persist:null});
 const post=b=>api.fetch(new Request('https://x.test/api/aqsa/v1/suhail/documents/study',{method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({request_id:'r1',tender_id:'T100',name:'a.pdf',task:'new_study',consent:'I_APPROVE_PAID_AI_REQUEST',pdf_base64:'JVBERi0xLjQK',...b})}));
 return {...k,post};
}
test('route: real study persists; response carries persisted + job_id and the study',async()=>{
 const t=route();const r=await t.post({});const j=await r.json();
 assert.equal(r.status,200);assert.equal(j.persisted,true);assert.equal(j.job_id,'doc-r1');assert.ok(j.study);
 assert.equal((await jobsOf(t.kv)).length,1);
});
test('route: dry run, bad tender id, or flag off write nothing and keep today\'s response',async()=>{
 const t=route({run:async()=>({ok:true,dry_run:true,estimate_micros_max:5})});
 assert.equal('persisted' in await (await t.post({dry_run:true,consent:undefined})).json(),false);
 const bad=route();await bad.post({tender_id:'bad id!'});
 const off=route({flagOn:false});const j=await (await off.post({})).json();
 assert.equal('persisted' in j,false);assert.ok(j.study);
 for(const x of [t,bad,off])assert.equal(await x.kv.get('study:aqsa-alfurat:T100'),null);
 for(const x of [t,off])assert.equal((await jobsOf(x.kv)).length,0);
});
test('route: persistence failure still returns the study with persisted:false',async()=>{
 const t=route({failing:true});const j=await (await t.post({})).json();
 assert.equal(j.persisted,false);assert.ok(j.study.study_text);
});

function studyApi(kv,who={role:'director',companyId:'aqsa-alfurat'}){
 const api=createAppV3Api({verifySession:async()=>({verified:true,userId:'u',...who}),decide:async()=>{},read:async()=>({}),kv});
 return p=>api.fetch(new Request('https://x.test/api/aqsa/v1/app/study/'+p));
}
test('GET study: stored study, 404 when absent, company isolation, no pdf',async()=>{
 const k=rig();await k.persist(args());
 const r=await studyApi(k.kv)('T100');assert.equal(r.status,200);
 const j=await r.json();assert.equal(j.job_id,'doc-r1');assert.equal(j.study.recommendation.verdict,'enter');assert.ok(!('pdf_base64' in j.study));
 assert.equal((await studyApi(k.kv)('T999')).status,404);
 assert.equal((await studyApi(k.kv,{role:'director',companyId:'other-co'})('T100')).status,404);
});
test('app-home decisions_waiting picks the new job; decision binding path accepts its id',async()=>{
 const k=rig();await k.persist(args());
 const home=createAppHomeApi({verifySession:async()=>({verified:true,userId:'h',role:'director',companyId:'aqsa-alfurat'}),kv:k.kv,db:null,
  flags:{AQSA_APP_V3_ENABLED:'1'},now:()=>Math.floor(NOW/1000)});
 const b=await (await home.fetch(new Request('https://x.test/api/aqsa/v1/app/home'))).json();
 const it=b.sections.decisions_waiting.items.find(x=>x.tender_id==='T100');
 assert.ok(it);assert.equal(it.study.verdict,'enter');
 // the decisions feed exposes the same id that «ندخل» sends as analysis_job_id
 const evals=(await jobsOf(k.kv)).filter(j=>j.ref?.tender==='T100'&&j.purpose==='tender_analysis'&&j.status==='done');
 assert.equal(evals[0].id,'doc-r1');
});
