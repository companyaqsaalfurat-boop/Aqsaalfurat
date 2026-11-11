// بطاقة TENDER-WORKSPACE المرحلة 1 (قراءة فقط): docs/TENDER_WORKSPACE_DESIGN_AR.md §3 و§6. بدون شبكة ولا ذكاء.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sqliteD1,MemoryKV} from './helpers/d1.mjs';
import {createTenderWorkspaceApi,deviation,daysLeft,clean} from '../bot/cloudflare/aqsa-integration/tender-workspace.mjs';
import {stateLine,alertsFor} from '../bot/cloudflare/suhail-app/src/tender-core.mjs';
import {ApiError} from '../bot/cloudflare/aqsa-executor/validation.mjs';

const read=n=>readFileSync(new URL('../bot/cloudflare/aqsa-executor/'+n,import.meta.url),'utf8');
const M={reg:read('aqsa_executor_006_tender_register_REVIEW_ONLY.sql'),ev:read('aqsa_executor_011_evidence_REVIEW_ONLY.sql'),
 files:read('aqsa_executor_012_files_REVIEW_ONLY.sql'),batch:read('aqsa_executor_014_batch_queue_REVIEW_ONLY.sql'),
 price:readFileSync(new URL('../bot/cloudflare/suhail-pricing/001_pricing_versions.sql',import.meta.url),'utf8')};
const A='aqsa-alfurat',B='other-co',T='12345',NOW=Math.floor(Date.parse('2026-11-11T09:00:00Z')/1000);
const people={
 owner:{verified:true,userId:'harith',role:'owner',companyId:A},
 director:{verified:true,userId:'hussein',role:'director',companyId:A},
 ownerB:{verified:true,userId:'harith',role:'owner',companyId:B},
 ghost:{verified:true,userId:'x',role:'intern',companyId:A}
};
const ALL_FLAGS={SUHAIL_TENDER_WORKSPACE:'1',TENDER_REGISTER_ENABLED:'1',SUHAIL_FILES_R2_ENABLED:'1',hasFilesBucket:true,SUHAIL_EVIDENCE_ENABLED:'1',
 SUHAIL_PRICE_ENGINE_ENABLED:'1',SUHAIL_ARCHIVE_ENABLED:'1',SUHAIL_BATCH_ENABLED:'1',AQSA_LIVE_ENABLED:'1'};
const realFetch=globalThis.fetch;
test.before(()=>{globalThis.fetch=()=>{throw new Error('NETWORK_CALL_FORBIDDEN');};});
test.after(()=>{globalThis.fetch=realFetch;});

const gateOf=decision=>({idFromName:n=>n,get:()=>({fetch:async()=>Response.json({decision})})});
function setup({migrations=['reg','ev','files','batch','price'],flags={},gate=gateOf('pending'),wrap=d=>d}={}){
 const {db,adapter}=sqliteD1();
 for(const m of migrations)db.exec(M[m]);
 const spy={prepares:0},sql=[];
 const counted=wrap({...adapter,prepare(q){spy.prepares++;sql.push(q);return adapter.prepare(q);}});
 const kv=new MemoryKV();
 const api=createTenderWorkspaceApi({db:counted,kv,gate,flags:{...ALL_FLAGS,...flags},jobsTtlMs:0,now:()=>NOW,
  verifySession:async req=>{const w=people[req.headers.get('x-who')];if(!w)throw new ApiError('UNAUTHENTICATED',401);return w;}});
 const get=async(who,id=T,qs='')=>{
  const r=await api.fetch(new Request('https://x.test/api/aqsa/v1/tenders/'+id+'/workspace'+qs,{headers:who?{'x-who':who}:{}}));
  return {status:r.status,headers:r.headers,text:r.status?await r.clone().text():'',body:await r.json()};
 };
 const reg=(company=A,id=T,o={})=>db.prepare(`INSERT INTO aqsa_tender_register(company_id,tender_id,entity,tender_number,title,governorate,estimated_cost_iqd,closing_date,stage,updated_at)
  VALUES(?,?,?,?,?,?,?,?,?,?)`).run(company,id,o.entity??'شركة نفط الشمال',o.number??'1/2026',o.title??'كنس وتنظيف',o.gov??'كركوك',
  o.cost===undefined?1_000_000_000:o.cost,o.closing??'2026-11-30',o.stage??'studied',1);
 return {db,kv,api,get,reg,spy,sql};
}

test('1) العلم مطفي: 404 NOT_FOUND وماكو أي استعلام D1',async()=>{
 const s=setup({flags:{SUHAIL_TENDER_WORKSPACE:'0'}});s.reg();const before=s.spy.prepares;
 const r=await s.get('owner');
 assert.equal(r.status,404);assert.equal(r.body.error,'NOT_FOUND');assert.equal(s.spy.prepares,before);
});

test('2) 401 بدون جلسة، 403 لدور مجهول، والمدير بالسياسة القديمة يشوف الرأس والأقسام المحجوبة صريحة',async()=>{
 const s=setup();s.reg();
 assert.equal((await s.get(null)).status,401);
 assert.equal((await s.get('ghost')).status,403);
 const r=await s.get('director');
 assert.equal(r.status,200);
 assert.equal(r.body.header.state,'ok');assert.equal(r.body.header.title,'كنس وتنظيف');
 for(const k of ['pricing','archive','package','ai_cost'])
  assert.deepEqual([r.body.sections[k].state,r.body.sections[k].reason],['disabled','not_authorized'],k);
 assert.deepEqual(r.body.events_state,{state:'disabled',reason:'not_authorized'});
 assert.equal(r.body.sections.study.state==='disabled',false);
 assert.equal(r.headers.get('cache-control'),'no-store');
});

test('3) عزل الشركة: نفس tender_id لشركة ثانية = 404',async()=>{
 const s=setup();s.reg(A);
 assert.equal((await s.get('ownerB')).status,404);
 assert.equal((await s.get('ownerB')).body.error,'TENDER_NOT_FOUND');
 assert.equal((await s.get('owner')).status,200);
 s.reg(B,'777',{title:'مناقصة ثانية'});
 assert.equal((await s.get('owner','777')).status,404);
});

test('4) الجداول الناقصة: disabled/missing_table والرد 200؛ السجل الناقص 503',async()=>{
 const s=setup({migrations:['reg']});s.reg();
 const r=await s.get('owner');
 assert.equal(r.status,200);
 for(const k of ['files','evidence','pricing','night'])
  assert.deepEqual([r.body.sections[k].state,r.body.sections[k].reason],['disabled','missing_table'],k);
 assert.equal(r.body.sections.deadlines.state,'ok');
 const bare=setup({migrations:[]});
 const b=await bare.get('owner');
 assert.equal(b.status,503);assert.equal(b.body.error,'TENDER_REGISTER_DISABLED');
 const off=setup({flags:{TENDER_REGISTER_ENABLED:'0'}});off.reg();
 assert.equal((await off.get('owner')).status,503);
 const flagsOff=setup({flags:{SUHAIL_FILES_R2_ENABLED:'0',SUHAIL_EVIDENCE_ENABLED:'0',SUHAIL_PRICE_ENGINE_ENABLED:'0',SUHAIL_BATCH_ENABLED:'0',SUHAIL_ARCHIVE_ENABLED:'0'}});flagsOff.reg();
 const f=await flagsOff.get('owner');
 for(const k of ['files','evidence','pricing','night','archive'])assert.deepEqual([f.body.sections[k].state,f.body.sections[k].reason],['disabled','flag_off'],k);
 const nobucket=setup({flags:{hasFilesBucket:false}});nobucket.reg();
 assert.equal((await nobucket.get('owner')).body.sections.files.reason,'missing_binding');
});

test('5) فشل قسم = error بكود عام بدون e.message، والباقي ok',async()=>{
 const s=setup({wrap:d=>({...d,prepare(q){
  if(/suhail_files/.test(q))return {bind(){return this;},async all(){throw new Error('SECRET_INTERNAL_DETAIL 10.0.0.1');},async first(){throw new Error('x');}};
  return d.prepare(q);}})});
 s.reg();
 const r=await s.get('owner');
 assert.equal(r.status,200);
 assert.deepEqual(r.body.sections.files,{state:'error',code:'SECTION_UNAVAILABLE'});
 assert.equal(r.body.sections.deadlines.state,'ok');assert.equal(r.body.header.state,'ok');
 assert.ok(!r.text.includes('SECRET_INTERNAL_DETAIL'));
});

test('6) حدود الانحراف: 19.9% warn.. أقل من 15 ok، 20.0% و−20.0% excluded',()=>{
 const est=1_000_000_000;
 assert.equal(deviation(est*1.149,est).band,'ok');
 assert.equal(deviation(1_150_000_000,est).band,'warn');
 assert.equal(deviation(1_199_000_000,est).band,'warn');
 assert.equal(deviation(1_199_999_999,est).band,'warn');
 assert.equal(deviation(1_200_000_000,est).band,'excluded');
 assert.equal(deviation(800_000_001,est).band,'warn');
 assert.equal(deviation(800_000_000,est).band,'excluded');
 assert.equal(deviation(500_000_000,est).band,'excluded');
 assert.equal(deviation(850_000_000,est).band,'warn');
 assert.equal(deviation(850_000_001,est).band,'ok');
 assert.deepEqual(deviation(1,0),{deviation_pct:null,band:null});
 assert.equal(deviation(1_199_000_000,est).deviation_pct,19.9);
});

test('6b) التسعير بالـ API: النسخة الأخيرة، الانحراف عن تخميني السجل، وتحذير الحد',async()=>{
 const s=setup();s.reg();
 const put=(rev,total)=>s.db.prepare(`INSERT INTO suhail_pricing_versions(company_id,tender_id,revision,pricing_version,parent_version,input_json,result_json,actor_id,action,reason,created_at)
  VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(A,T,rev,'v'+rev,null,'{"workbook":{"settings":{}}}',JSON.stringify({total_point_iqd:total}),'harith','compute','','2026-11-10');
 assert.deepEqual((await s.get('owner')).body.sections.pricing,{state:'empty',reason:'no_version'});
 put(1,900_000_000);put(2,1_199_000_000);
 let p=(await s.get('owner')).body.sections.pricing;
 assert.deepEqual([p.state,p.revision,p.total_iqd,p.estimate_iqd,p.band,p.deviation_pct],['ok',2,1_199_000_000,1_000_000_000,'warn',19.9]);
 put(3,1_200_000_000);
 p=(await s.get('owner')).body.sections.pricing;assert.equal(p.band,'excluded');
 const r=await s.get('owner');
 assert.equal(r.body.next_step.code,'fix_pricing_deviation');
 assert.ok(alertsFor(r.body).some(a=>a.includes('20%')));
});

test('7) ماكو تسريب: binding_hash/lease_token/params_json/IBAN، والحجم ≤64KiB ويه 1000 حدث',async()=>{
 const s=setup();s.reg();
 const ins=s.db.prepare('INSERT INTO aqsa_tender_events(id,company_id,tender_id,stage,actor,at,notes) VALUES(?,?,?,?,?,?,?)');
 for(let i=0;i<1000;i++)ins.run('e'+i,A,T,'rated','system',1000+i,i%2?'حساب IQ98NBIQ850123456789012 والمصرف 1234567890123456 '+'ن'.repeat(900):'ملاحظة '+i);
 for(let i=0;i<30;i++)s.db.prepare('INSERT INTO suhail_files(id,sha256,name,size,mime,uploader,company_id,tender_id,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
  .run('fabcdef0123'+String(i).padStart(2,'0'),'a'.repeat(64),'ملف '+i,10,'application/pdf','harith',A,T,i+1);
 s.kv.put('ai:jobs',JSON.stringify([{id:'j1',purpose:'tender_analysis',status:'done',ref:{tender:T},result:'دراسة '+'س'.repeat(5000),done_at:NOW}]));
 const r=await s.get('owner');
 assert.equal(r.status,200);
 assert.ok(r.text.length<=64*1024,String(r.text.length));
 assert.ok(r.body.events.length<=20);assert.ok(r.body.sections.files.items.length<=20);assert.equal(r.body.sections.files.truncated,true);
 assert.ok(r.body.sections.study.summary_ar.length<=300);
 assert.ok(r.body.events.every(e=>e.notes.length<=300));
 for(const bad of [/binding_hash/,/lease_token/,/params_json/,/\bIQ\d{2}[A-Z0-9]{8,}/,/\d{12,}/,/r2[.:]|https:\/\/[^"]*r2/i,/secret|token/i])
  assert.ok(!bad.test(r.text),String(bad));
 assert.ok(r.text.includes('[محجوب]'));
 assert.equal(clean('IQ98NBIQ850123456789012'),'[محجوب]');
});

test('8) tender_id غلط ← 400؛ أي query param ← 400',async()=>{
 const s=setup();s.reg();
 for(const id of ['a%2Fb','a%2E%2E%2Fb','x'.repeat(121),'a%20b','a%24b','%E0%A4%A','-start'])
  assert.equal((await s.get('owner',id)).status,400,id);
 assert.equal((await s.get('owner',T,'?x=1')).status,400);
 assert.equal((await s.get('owner',T,'?x=1')).body.error,'INVALID_QUERY');
 assert.equal((await s.get('owner','x'.repeat(120))).status,404);
 const post=await s.api.fetch(new Request('https://x.test/api/aqsa/v1/tenders/'+T+'/workspace',{method:'POST',headers:{'x-who':'owner'}}));
 assert.equal(post.status,405);
 assert.equal(await s.api.fetch(new Request('https://x.test/api/aqsa/v1/tenders/'+T+'/other')),null);
});

test('9) الصفحة: tender.mjs ما بيه innerHTML ولا insertAdjacentHTML ولا eval',()=>{
 for(const f of ['tender.mjs','tender-core.mjs']){
  const src=readFileSync(new URL('../bot/cloudflare/suhail-app/src/'+f,import.meta.url),'utf8');
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/.test(src),f);
 }
});

test('الأقسام الباقية: القرار والدراسة ودراسة الليل وكلفة الذكاء والرأس',async()=>{
 const s=setup();s.reg();
 let r=await s.get('owner');
 assert.deepEqual([r.body.sections.decision.state,r.body.sections.decision.decision,r.body.sections.decision.package_authorized],['ok','pending',false]);
 assert.equal(r.body.next_step.code,'run_study');
 assert.equal(r.body.header.itp_url,'https://itp.iq/BUSINESS/tenders/12345');
 assert.deepEqual(r.body.sections.package,{state:'empty',reason:'not_linked'});
 assert.equal(r.body.sections.deadlines.days_left,19);
 s.kv.put('ai:jobs',JSON.stringify([{id:'j1',purpose:'tender_analysis',status:'done',ref:{tender:T},result:'دراسة جاهزة للمناقصة',done_at:NOW},
  {id:'j2',purpose:'tender_analysis',status:'done',ref:{tender:'999'},result:'ثانية'}]));
 s.db.prepare("INSERT INTO suhail_batch_queue(night_key,tender_key,company_id,meta,added_by,added_at,status,verdict_json,updated_at) VALUES('n-2026-11-10',?,?,'{}','harith',5,'done',?,5)")
  .run(T,A,JSON.stringify({fit:'yes',needs_study:true,reason:'مناسبة'}));
 s.db.prepare("INSERT INTO aqsa_tender_costs(request_id,month,tender_id,tier,task,estimated_cost_micros,created_at) VALUES('req-12345678','2026-11',?,'haiku','study',42000,1)").run(T);
 r=await s.get('owner');
 assert.equal(r.body.sections.study.state,'ok');assert.equal(r.body.sections.study.origin,'ai_jobs');assert.equal(r.body.sections.study.verdict,'unknown');
 assert.equal(r.body.next_step.code,'await_manager_decision');
 assert.deepEqual([r.body.sections.night.state,r.body.sections.night.status,r.body.sections.night.fit],['ok','done','yes']);
 assert.deepEqual([r.body.sections.ai_cost.month,r.body.sections.ai_cost.cost_micros,r.body.sections.ai_cost.runs],['2026-11',42000,1]);
 // gate يرجع enter بدون قرار مربوط ← الحزمة مو مسموحة
 const e=setup({gate:gateOf('enter')});e.reg();
 const d=(await e.get('owner')).body.sections.decision;
 assert.equal(d.package_authorized,false);assert.ok(d.reason);
 // بدون ربط البوابة
 const g=setup({gate:null});g.reg();
 assert.deepEqual((await g.get('owner')).body.sections.decision,{state:'disabled',reason:'missing_binding'});
});

test('الربط ثابت: worker.mjs يمرر workspaceFactory ورا العلم، وservice يوجهه',()=>{
 const w=readFileSync(new URL('../bot/cloudflare/aqsa-integration/worker.mjs',import.meta.url),'utf8');
 assert.match(w,/workspaceFactory:env\.SUHAIL_TENDER_WORKSPACE==='1'/);
 const sv=readFileSync(new URL('../bot/cloudflare/aqsa-integration/service.mjs',import.meta.url),'utf8');
 assert.match(sv,/\/workspace'\)\)return workspace/);
 const pkg=readFileSync(new URL('../package.json',import.meta.url),'utf8');
 assert.match(pkg,/node --test tests\/\*\.test\.mjs/);
});

test('تلميحات الواجهة والمساعدات',()=>{
 assert.equal(stateLine({state:'disabled',reason:'not_authorized'}),'ما عندك صلاحية');
 assert.equal(stateLine({state:'ok'}),null);
 assert.equal(daysLeft('2026-11-30',NOW),19);
 assert.equal(daysLeft('bad',NOW),null);
});
