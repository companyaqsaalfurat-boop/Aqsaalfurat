// V3-5b: GET /api/aqsa/v1/app/home (read only). No network, no AI.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sqliteD1,MemoryKV} from './helpers/d1.mjs';
import {createAppHomeApi,daysLeft,verdictOf,headlineOf} from '../bot/cloudflare/aqsa-integration/app-home.mjs';
import {ApiError} from '../bot/cloudflare/aqsa-executor/validation.mjs';

const rd=n=>readFileSync(new URL('../bot/cloudflare/aqsa-executor/'+n,import.meta.url),'utf8');
const A='aqsa-alfurat',B='other-co';
const NOW=Math.floor(Date.parse('2026-11-12T10:00:00Z')/1000);
const people={owner:{verified:true,userId:'harith',role:'owner',companyId:A},director:{verified:true,userId:'hussein',role:'director',companyId:A}};
const FLAGS={AQSA_APP_V3_ENABLED:'1',ITP_RATING_ENABLED:'1',TENDER_REGISTER_ENABLED:'1'};
const day=n=>new Date((NOW+3*3600+n*86400)*1000).toISOString().slice(0,10);
const item=(id,o={})=>({id:String(id),title:'مناقصة '+id,entity:'جهة '+id,gov:'كركوك',close:day(5),publish:'2026-11-1'+(id%9),rating:{color:'green',reasons:[]},...o});
const realFetch=globalThis.fetch;
test.before(()=>{globalThis.fetch=()=>{throw new Error('NETWORK_CALL_FORBIDDEN');};});
test.after(()=>{globalThis.fetch=realFetch;});

function setup({items=[],jobs=[],dec=[],flags={},policyEnv={},now=NOW,kvInit,migrate=true}={}){
 const {db,adapter}=sqliteD1();if(migrate)db.exec(rd('aqsa_executor_006_tender_register_REVIEW_ONLY.sql'));
 const kv=new MemoryKV(kvInit??{itp:JSON.stringify({at:1,items}),'ai:jobs':JSON.stringify(jobs),'dec:list':JSON.stringify(dec)});
 const writes=[];const origPut=kv.put.bind(kv);kv.put=async(...a)=>{writes.push(a);return origPut(...a);};
 const api=createAppHomeApi({verifySession:async req=>{const w=people[req.headers.get('x-who')];if(!w)throw new ApiError('UNAUTHENTICATED',401);return w;},
  kv,db:adapter,flags:{...FLAGS,...flags},policyEnv,now:()=>now});
 const get=async(who,path='/api/aqsa/v1/app/home')=>{const r=await api.fetch(new Request('https://x.test'+path,{headers:who?{'x-who':who}:{}}));return {status:r.status,text:await r.clone().text(),body:await r.json()};};
 return {db,kv,api,get,writes};
}
const job=(tender,o={})=>({id:'j'+tender,purpose:'tender_analysis',status:'done',ref:{tender:String(tender)},title:'دراسة '+tender,result:'## تحليل\nالحكم: ندخل\nتفاصيل',done_at:NOW,...o});

test('flag off: 404 before any session or read',async()=>{
 const s=setup({flags:{AQSA_APP_V3_ENABLED:'0'}});
 assert.equal((await s.get('owner')).status,404);assert.equal((await s.get(null)).status,404);
});
test('no session: 401',async()=>{assert.equal((await setup().get(null)).status,401);});
test('unrelated path is not handled',async()=>{const s=setup();assert.equal(await s.api.fetch(new Request('https://x.test/api/aqsa/v1/app/other')),null);});

test('new_green: green only, future only, not skipped, newest first, limit 5, total counts all',async()=>{
 const items=[1,2,3,4,5,6,7].map(i=>item(i,{publish:'2026-11-0'+i}));
 items.push(item(20,{rating:{color:'yellow'}}),item(21,{rating:{color:'red'}}),item(22,{close:day(-1)}),item(23,{close:'bad'}),item(24));
 const s=setup({items,dec:[{tender:'24',decision:'skip'},{tender:'3',decision:'enter'}]});
 const g=(await s.get('owner')).body.sections.new_green;
 assert.equal(g.available,true);assert.equal(g.total,7);assert.equal(g.items.length,5);
 assert.deepEqual(g.items.map(x=>x.id),['7','6','5','4','3']);
 assert.deepEqual(Object.keys(g.items[0]).sort(),['closing','entity','governorate','id','rating','title']);
 assert.equal(g.items[0].governorate,'كركوك');
});
test('new_green: rating off -> flag_off; closing today still counts',async()=>{
 const s=setup({items:[item(1)],flags:{ITP_RATING_ENABLED:'0'}});
 const g=(await s.get('owner')).body.sections.new_green;assert.deepEqual([g.available,g.reason,g.total],[false,'flag_off',0]);
 const t=setup({items:[item(1,{close:day(0)})]});assert.equal((await t.get('owner')).body.sections.new_green.total,1);
});

test('decisions_waiting: studied tenders without decision; verdict only when explicit; latest job wins',async()=>{
 const items=[item(1),item(2),item(3),item(4)];
 const jobs=[job(1),job(2,{result:'ملخص بدون حكم صريح'}),job(3),job(4,{result:'الحكم: لا ندخل'}),job(1,{result:'الحكم: لا ندخل',done_at:NOW-5000}),
  job(9,{status:'new'}),job(8,{purpose:'general'})];
 const s=setup({items,jobs,dec:[{tender:'3',decision:'enter'}]});
 const d=(await s.get('director')).body.sections.decisions_waiting;
 assert.equal(d.available,true);
 assert.deepEqual(d.items.map(x=>x.tender_id).sort(),['1','2','4']);
 const by=Object.fromEntries(d.items.map(x=>[x.tender_id,x]));
 assert.equal(by['1'].study.verdict,'enter');assert.equal(by['2'].study.verdict,'unclear');assert.equal(by['4'].study.verdict,'skip');
 assert.equal(by['1'].entity,'جهة 1');assert.equal(by['1'].closing,day(5));assert.equal(by['1'].study.ready,true);
});
test('decisions_waiting: D1 decision also hides the tender',async()=>{
 const s=setup({items:[item(1)],jobs:[job(1)]});
 s.db.prepare("INSERT INTO aqsa_decisions(decision_id,tender_id,company_id,purpose,decision,tender_version,binding_hash,decided_by,decided_at,expires_at) VALUES('d','1',?,'prepare_package','enter','v','h','manager',1,2)").run(A);
 assert.equal((await s.get('owner')).body.sections.decisions_waiting.items.length,0);
});

test('print_waiting is honestly telegram_only',async()=>{
 const p=(await setup().get('owner')).body.sections.print_waiting;
 assert.deepEqual([p.available,p.reason,p.items],[false,'telegram_only',[]]);
});

test('upcoming: 30 days window, sorted, kinds, guarantees only with op.register',async()=>{
 const items=[item(1,{close:day(10)}),item(2,{close:day(2)}),item(3,{close:day(31)}),item(4,{close:day(-1)}),item(5,{rating:{color:'red'},close:day(3)})];
 const s=setup({items});
 s.db.prepare(`INSERT INTO aqsa_tender_register(company_id,tender_id,entity,tender_number,title,governorate,estimated_cost_iqd,closing_date,stage,updated_at) VALUES(?,?,?,?,?,?,?,?,?,1)`).run(A,'r1','جهة','1','سجل',"كركوك",1,day(7),'studied');
 s.db.prepare(`INSERT INTO aqsa_tender_register(company_id,tender_id,entity,tender_number,title,governorate,estimated_cost_iqd,closing_date,stage,updated_at) VALUES(?,?,?,?,?,?,?,?,?,1)`).run(B,'r2','جهة','1','غريبة',"كركوك",1,day(8),'studied');
 s.db.prepare(`INSERT INTO aqsa_expiries(company_id,ref,kind,amount_iqd,expiry_date,notes,created_at) VALUES(?,?,?,?,?,?,1)`).run(A,'18478','guarantee',5100000,day(14),'');
 s.db.prepare(`INSERT INTO aqsa_expiries(company_id,ref,kind,amount_iqd,expiry_date,notes,created_at) VALUES(?,?,?,?,?,?,1)`).run(B,'999','guarantee',1,day(3),'');
 const own=(await s.get('owner')).body.sections.upcoming;
 assert.deepEqual(own.items.map(x=>[x.kind,x.days_left]),[['closing',2],['closing',7],['closing',10],['guarantee_expiry',14]]);
 assert.ok(!JSON.stringify(own).includes('غريبة')&&!JSON.stringify(own).includes('999'));
 assert.equal(own.partial,undefined);
 // legacy policy: director has no op.register -> closings only, and says so
 const dir=(await s.get('director')).body.sections.upcoming;
 assert.ok(dir.items.every(x=>x.kind==='closing'));assert.deepEqual(dir.partial,['guarantee_expiry:not_permitted']);
});
test('role visibility with V2 policy: director sees guarantees too',async()=>{
 const s=setup({policyEnv:{SUHAIL_RBAC_V2:'1'}});
 s.db.prepare(`INSERT INTO aqsa_expiries(company_id,ref,kind,amount_iqd,expiry_date,notes,created_at) VALUES(?,?,?,?,?,?,1)`).run(A,'18478','guarantee',5,day(14),'');
 const dir=(await s.get('director')).body.sections.upcoming;
 assert.deepEqual(dir.items.map(x=>x.kind),['guarantee_expiry']);
});
test('days_left follows the Baghdad day boundary',()=>{
 const late=Math.floor(Date.parse('2026-11-11T21:30:00Z')/1000); // 00:30 on 12/11 in Baghdad
 assert.equal(daysLeft('2026-11-12',late),0);assert.equal(daysLeft('2026-11-11',late),-1);
 const before=Math.floor(Date.parse('2026-11-11T20:59:00Z')/1000); // 23:59 on 11/11
 assert.equal(daysLeft('2026-11-12',before),1);assert.equal(daysLeft('x',before),null);
});
test('boundary end to end: a tender closing today (Baghdad) is 0 days left',async()=>{
 const late=Math.floor(Date.parse('2026-11-11T21:30:00Z')/1000);
 const s=setup({now:late,items:[item(1,{close:'2026-11-12'})]});
 const u=(await s.get('owner')).body.sections.upcoming;assert.equal(u.items[0].days_left,0);
});

test('sources missing -> available:false with reason, response still 200',async()=>{
 const s=setup({kvInit:{}});
 const r=(await s.get('owner'));assert.equal(r.status,200);
 const sec=r.body.sections;
 assert.deepEqual([sec.new_green.available,sec.new_green.reason],[false,'source_unavailable']);
 assert.deepEqual([sec.upcoming.available,sec.upcoming.reason],[true,undefined]); // register is still readable
 assert.equal(sec.decisions_waiting.available,true); // empty feeds are valid: nothing waiting
});
test('one source throwing does not break the others',async()=>{
 const s=setup({items:[item(1)],jobs:[job(1)]});
 const get=s.kv.get.bind(s.kv);s.kv.get=async k=>{if(k==='ai:jobs')throw new Error('boom');return get(k);};
 const r=await s.get('owner');assert.equal(r.status,200);
 assert.deepEqual([r.body.sections.decisions_waiting.available,r.body.sections.decisions_waiting.reason],[false,'source_unavailable']);
 assert.equal(r.body.sections.new_green.available,true);assert.equal(r.body.sections.upcoming.available,true);
});
test('register table missing: upcoming keeps tender closings and flags the gap',async()=>{
 const s=setup({items:[item(1)],migrate:false});
 const u=(await s.get('owner')).body.sections.upcoming;
 assert.equal(u.available,true);assert.equal(u.items.length,1);assert.ok(u.partial.includes('register_unavailable'));
});
test('register flag off: guarantee gap is flag_off',async()=>{
 const u=(await setup({items:[item(1)],flags:{TENDER_REGISTER_ENABLED:'0'}}).get('owner')).body.sections.upcoming;
 assert.deepEqual(u.partial,['guarantee_expiry:flag_off']);
});

test('counts.todo = decisions + print + OUR dates (register/guarantees) within 7 days, not every platform tender; read only, leaks nothing',async()=>{
 const s=setup({items:[item(1,{close:day(3)}),item(2,{close:day(20)})],jobs:[job(1)]});
 const r=await s.get('owner');
 assert.equal(r.body.counts.todo,1); // قرار واحد؛ غلق مناقصة من المنصة مو «شغلة» (كان يطلع 20 غلط)
 assert.equal(r.body.ok,true);assert.equal(r.body.role,'owner');
 assert.equal(s.writes.length,0);
 assert.ok(!/j1|secret|token|pin|cookie|csrf|sid|"id":"j/i.test(r.text.replace(/tender_id/g,'')),r.text);
 assert.ok(r.text.length<8000);
});
test('helpers: verdict and headline',()=>{
 assert.equal(verdictOf('الحكم النهائي: ما ندخل'),'skip');assert.equal(verdictOf('التوصية: ندخل'),'enter');assert.equal(verdictOf('نص'),'unclear');
 assert.equal(headlineOf('\n## **عنوان** قصير\nباقي'),'عنوان قصير');assert.equal(headlineOf(''),null);
});
test('wired: service routes the path and worker passes the flag-gated factory',()=>{
 assert.match(readFileSync(new URL('../bot/cloudflare/aqsa-integration/service.mjs',import.meta.url),'utf8'),/\/api\/aqsa\/v1\/app\/home/);
 assert.match(readFileSync(new URL('../bot/cloudflare/aqsa-integration/worker.mjs',import.meta.url),'utf8'),/AQSA_APP_V3_ENABLED==='1'\?\(\{auth\}\)=>createAppHomeApi/);
});
