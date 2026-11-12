// V3-5a: manager decision with a normal director session, sharing one core with the legacy PIN route /office/decide.
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../bot/single/worker.js';
import {sqliteD1,MemoryKV} from './helpers/d1.mjs';
import {memoryDecisionGate} from './helpers/gate.mjs';
const ORIGIN='https://office.test';
function setup({flag='1',live='1'}={}){
 const {db,adapter}=sqliteD1();
 const kv=new MemoryKV({itp:JSON.stringify({at:Date.now(),items:[{id:'T100',title:'مناقصة',entity:'جهة',gov:'كركوك',close:'2099-03-01 12:00',number:'4/2099',cost:'500000000',cur:'IQD'}]}),'ai:jobs':JSON.stringify([{id:'a1',title:'قيّم T100',purpose:'tender_analysis',ref:{tender:'T100'},status:'done',result:'الحكم: ندخل بشرط تخويل المصنع، بعد مراجعة شروط المناقصة وتقييم الأهلية والسيولة والعمل المماثل والمدة والضمانات والغرامات بشكل كامل ومفصل.',at:1,upd:2}])});
 const env={AQSA_LIVE_ENABLED:live,AQSA_LIVE_DB:adapter,OFFICE_KV:kv,AQSA_SESSION_SECRET:'s'.repeat(48),AQSA_COMPANY_ID:'aqsa-alfurat',
  AQSA_LIVE_ORIGIN:ORIGIN,OFFICE_PIN:'owner-pin-test',MANAGER_PIN:'manager-pin-test',...(flag?{AQSA_APP_V3_ENABLED:flag}:{})};
 env.AQSA_DECISION_GATE=memoryDecisionGate(env);
 const ctx={waitUntil(){}};
 const call=(path,opts={})=>worker.fetch(new Request(ORIGIN+path,opts),env,ctx);
 const login=async pin=>{const r=await call('/api/aqsa/v1/session/login',{method:'POST',headers:{origin:ORIGIN,'content-type':'application/json'},body:JSON.stringify({pin})});
  assert.equal(r.status,200);return {cookie:r.headers.get('set-cookie').split(';')[0],csrf:(await r.json()).csrf_token};};
 const post=(s,body,{origin=ORIGIN,csrf=s?.csrf}={})=>call('/api/aqsa/v1/app/decision',{method:'POST',headers:{...(origin?{origin}:{}),...(s?{cookie:s.cookie}:{}),...(csrf?{'x-aqsa-csrf':csrf}:{}),'content-type':'application/json'},body:JSON.stringify(body)});
 const get=s=>call('/api/aqsa/v1/app/decisions',{headers:s?{cookie:s.cookie}:{}});
 const legacy=(body,pin='manager-pin-test')=>call('/office/decide',{method:'POST',headers:{'X-Office-Pin':pin,'content-type':'application/json'},body:JSON.stringify(body)});
 return {db,kv,env,login,post,get,legacy,call,done(){db.close();}};
}
const enter={tender_id:'T100',decision:'enter',title:'t',note:'ملاحظة',analysis_job_id:'a1',analysis_reviewed:true};
test('flag off: both routes 404 and legacy still works',async t=>{
 const k=setup({flag:''});t.after(()=>k.done());
 const s=await k.login('manager-pin-test');
 assert.equal((await k.post(s,enter)).status,404);assert.equal((await k.get(s)).status,404);
 assert.equal((await k.legacy({tender:'T100',title:'t',decision:'skip'})).status,200);
});
test('director decides enter/skip with identical record shape to legacy',async t=>{
 const k=setup();t.after(()=>k.done());
 const s=await k.login('manager-pin-test');
 const skip=await k.post(s,{tender_id:'T100',decision:'skip',title:'t',note:'x'});
 assert.equal(skip.status,200);const sj=await skip.json();
 const l=await (await k.legacy({tender:'T200',title:'t',decision:'skip',note:'x'})).json();
 assert.deepEqual(Object.keys(sj.decision).sort(),Object.keys(l.decision).sort());
 assert.equal(sj.decision.by,'manager');assert.equal(sj.mode,l.mode);assert.equal(sj.decision.tender,'T100');
 const en=await k.post(s,enter);assert.equal(en.status,200);const ej=await en.json();
 assert.equal(ej.decision.decision,'enter');assert.equal(ej.decision.bound.ok,true);assert.equal(ej.authoritative,true);
 const list=JSON.parse(await k.kv.get('dec:list'));assert.equal(list.length,3);assert.equal(list[0].tender,'T100');assert.equal(list[0].by,'manager');
});
test('owner cannot decide (403), nothing stored',async t=>{
 const k=setup();t.after(()=>k.done());
 const o=await k.login('owner-pin-test');
 const r=await k.post(o,enter);assert.equal(r.status,403);assert.equal(await k.kv.get('dec:list'),null);
});
test('no session, missing CSRF or Origin are rejected',async t=>{
 const k=setup();t.after(()=>k.done());
 const s=await k.login('manager-pin-test');
 assert.equal((await k.post(null,enter)).status,401);
 assert.equal((await k.post(s,enter,{csrf:null})).status,403);
 assert.equal((await k.post(s,enter,{csrf:'wrong'})).status,403);
 assert.equal((await k.post(s,enter,{origin:null})).status,403);
 assert.equal((await k.post(s,enter,{origin:'https://evil.test'})).status,403);
 assert.equal(await k.kv.get('dec:list'),null);
});
test('bad decision / tender_id → 400',async t=>{
 const k=setup();t.after(()=>k.done());
 const s=await k.login('manager-pin-test');
 for(const b of [{tender_id:'T100',decision:'maybe'},{tender_id:'bad id!',decision:'skip'},{decision:'skip'},{tender_id:'x'.repeat(65),decision:'skip'}]){
  const r=await k.post(s,b);assert.equal(r.status,400);assert.equal((await r.json()).error,'bad decision');}
 assert.equal(await k.kv.get('dec:list'),null);
});
test('binding failure → explicit error, nothing claimed or stored',async t=>{
 const k=setup();t.after(()=>k.done());
 const s=await k.login('manager-pin-test');
 delete k.env.AQSA_DECISION_GATE;
 const r=await k.post(s,{tender_id:'T100',decision:'skip'});const j=await r.json();
 assert.equal(r.status,503);assert.equal(j.ok,false);assert.equal(j.error,'MANAGEMENT_DECISION_NOT_CONFIRMED');assert.equal(j.retry_required,true);
 assert.equal(await k.kv.get('dec:list'),null);
 const lg=await k.legacy({tender:'T100',decision:'skip'});assert.equal(lg.status,503);assert.deepEqual(await lg.json(),j);
});
test('GET decisions: owner and director read safe fields; no session rejected',async t=>{
 const k=setup();t.after(()=>k.done());
 const m=await k.login('manager-pin-test'),o=await k.login('owner-pin-test');
 await k.post(m,enter);
 assert.equal((await k.get(null)).status,401);
 for(const s of [m,o]){
  const r=await k.get(s);assert.equal(r.status,200);const j=await r.json();
  assert.equal(j.decisions[0].tender,'T100');assert.equal(j.decisions[0].by,'manager');assert.deepEqual(Object.keys(j.decisions[0].bound).sort(),['ok','why']);
  assert.equal(j.evals[0].tender,'T100');assert.equal(j.evals[0].id,'a1');} /* رقم مهمة الدراسة يطلع: «ندخل» ينربط بيه مثل hq */
});
test('legacy PIN route unchanged: owner 403, bad 400, GET shape',async t=>{
 const k=setup();t.after(()=>k.done());
 assert.equal((await k.legacy({tender:'T100',decision:'skip'},'owner-pin-test')).status,403);
 assert.equal((await k.legacy({tender:'T100',decision:'maybe'})).status,400);
 assert.equal((await k.legacy({tender:'T100',decision:'skip'},'nope')).status,403);
 const g=await (await k.call('/office/decide',{headers:{'X-Office-Pin':'owner-pin-test'}})).json();
 assert.deepEqual(Object.keys(g).sort(),['decisions','evals','ok']);assert.equal(g.evals[0].id,'a1');
});
