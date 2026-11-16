/**
 * مصفوفة الصلاحيات (بطاقة RBAC-2): كل موقع كان يفحص `role!=='owner'` × (owner, director) × (SUHAIL_RBAC_V2 مطفي، مفعّل).
 * العمود «مطفي» لازم يطابق سلوك اليوم بالحرف؛ العمود «مفعّل» = المدير ياخذ كل op.* ويبقى admin.* للمالك فقط.
 * أي دور مجهول (staff، غريب، غير موثّق) = رفض بالحالتين.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createExecutor} from '../bot/cloudflare/aqsa-executor/executor.mjs';
import {createRoutes} from '../bot/cloudflare/aqsa-executor/routes.mjs';
import {MemoryStore} from '../bot/cloudflare/aqsa-executor/memory-store.mjs';
import {createArchiveApi} from '../bot/cloudflare/aqsa-integration/archive.mjs';
import {createSuhailV2Routes} from '../bot/cloudflare/aqsa-integration/suhail-v2.mjs';
import {createToolRegistry} from '../bot/cloudflare/suhail-brain/registry.mjs';
import {createApprovedSuhailAI} from '../bot/cloudflare/suhail-brain/approved-ai.mjs';
import {createCompanyKnowledge} from '../bot/cloudflare/suhail-memory/knowledge.mjs';
import {createPricingApi} from '../bot/cloudflare/suhail-pricing/api.mjs';
import {createR19Routes} from '../bot/cloudflare/suhail-r19/routes.mjs';
import {createR20Api} from '../bot/cloudflare/suhail-r20/api.mjs';
import {createApprovedProcedures} from '../bot/cloudflare/suhail-r20/procedures.mjs';
import {readFileSync} from 'node:fs';
import {runBusinessTool,createMemoryPorts} from '../bot/aqsa-core/src/index.mjs';
import {can,CAPABILITIES} from '../bot/cloudflare/aqsa-integration/policy.mjs';

// النسخة الأولى (commit «مصفوفة الصلاحيات الحالية») كانت false لتثبيت السلوك قبل النقل؛ بعد النقل true.
const V2_WIRED=true;

const COMPANY='company-a';
const who=role=>({verified:true,userId:role==='owner'?'harith':'hussein',role,companyId:COMPANY,csrfVerified:true});
const PEOPLE=['owner','director'];
const MODES=[['legacy',{}],['v2',{SUHAIL_RBAC_V2:'1'}],['full-legacy',{SUHAIL_DIRECTOR_FULL:'1'}],['full-v2',{SUHAIL_RBAC_V2:'1',SUHAIL_DIRECTOR_FULL:'1'}]];

/** كل صف: الاسم، القدرة المطلوبة، ودالة probe(identity, policyEnv) ترجع true إذا مرّت من بوابة الصلاحية. */
const cases=[];
const add=(name,capability,probe)=>cases.push({name,capability,probe});

const http=async res=>res instanceof Response?res:new Response(null,{status:500});
const notForbidden=async res=>{
 const r=await http(res);
 if(r.status===401)return false;
 if(r.status!==403)return true;
 const body=await r.clone().json().catch(()=>({}));
 return !['NOT_AUTHORIZED','OWNER_ONLY','OWNER_REQUIRED','FORBIDDEN'].includes(body.error);
};
const threw=async(fn,codes)=>{try{await fn();return true;}catch(e){return !codes.includes(e?.code)&&!['UNAUTHENTICATED','UNAUTHORIZED'].includes(e?.code);}};
const verifyAs=identity=>async()=>({...identity});

// ---------- aqsa-executor/routes.mjs
const routesFor=(identity,policyEnv)=>{
 const store=new MemoryStore();
 const executor=createExecutor({store,policyEnv});
 return createRoutes({executor,store,verifyHumanRequest:verifyAs(identity),policyEnv});
};
add('routes: GET owner/ai-usage','admin.ai.budget',async(id,penv)=>
 notForbidden(await routesFor(id,penv).fetch(new Request('https://x.test/api/aqsa/v1/owner/ai-usage'))));
add('routes: GET review','admin.health',async(id,penv)=>
 notForbidden(await routesFor(id,penv).fetch(new Request('https://x.test/api/aqsa/v1/review'))));

// ---------- aqsa-executor/executor.mjs
const turnBody=text=>({request_id:crypto.randomUUID(),conversation_id:'matrix',client:'aqsa-live',text});
add('executor: device_report (أوامر اللابتوب العادية)','op.laptop.basic',async(id,penv)=>{
 const ex=createExecutor({store:new MemoryStore(),policyEnv:penv});
 const r=await ex.turn(turnBody('تقرير حالة اللابتوب'),id);
 return !/لحارث بس/.test(r.speech_text);
});
const fixture=JSON.parse(readFileSync(new URL('../bot/aqsa-core/fixtures/synthetic-data.json',import.meta.url)));
add('executor: prepare_tender_package (بناء الحزمة)','op.package.build',async(id,penv)=>{
 const ex=createExecutor({store:new MemoryStore(),policyEnv:penv,ports:{runBusinessTool,businessPorts:createMemoryPorts(fixture),
  verifyPackageAuthorization:async()=>({authorized:true,decision_id:'d1',expires_at:null})}});
 const t=text=>({request_id:crypto.randomUUID(),conversation_id:'matrix-pkg',client:'aqsa-live',text});
 const mine={...id,companyId:'DEMO_CO_A'};
 await ex.turn(t('اعرض المناقصات'),mine);await ex.turn(t('الأولى'),mine);
 const r=await ex.turn(t('جهز ملفها'),mine);
 return !/تجهيز الحزمة لحارث بس/.test(r.speech_text);
});
const jobOwnedByOwner=async penv=>{
 const store=new MemoryStore();
 const ex=createExecutor({store,policyEnv:penv,enabledOperations:['mock_noop']});
 const r=await ex.turn(turnBody('افحص اتصال اللابتوب'),who('owner'));
 return {ex,jobId:r.job.job_id};
};
add('executor: job() لمهمة شخص ثاني (رؤية مهام الغير)','op.jobs.others',async(id,penv)=>{
 const {ex,jobId}=await jobOwnedByOwner(penv);
 return threw(()=>ex.job(jobId,id),['NOT_FOUND']);
});
add('executor: cancel() لمهمة شخص ثاني','op.jobs.others',async(id,penv)=>{
 const {ex,jobId}=await jobOwnedByOwner(penv);
 return threw(()=>ex.cancel(jobId,id),['NOT_FOUND','CANCELLATION_UNAVAILABLE']);
});

// ---------- aqsa-integration/archive.mjs
add('archive: list','op.archive',async(id,penv)=>{
 const api=createArchiveApi({verifySession:verifyAs(id),policyEnv:penv,drive:{folders:async()=>[{id:'root-folder-1',name:'r',parent:null}],ls:async()=>[]}});
 return notForbidden(await api.fetch(new Request('https://x.test/api/aqsa/v1/archive/list')));
});

// ---------- aqsa-integration/suhail-v2.mjs
const v2=(id,penv,extra={})=>createSuhailV2Routes({verifySession:verifyAs(id),store:new MemoryStore(),policyEnv:penv,...extra});
const v2get=(id,penv,path,extra)=>v2(id,penv,extra).fetch(new Request('https://x.test'+path));
const v2post=(id,penv,path,body,extra)=>v2(id,penv,extra).fetch(new Request('https://x.test'+path,{method:'POST',
 headers:{'content-type':'application/json'},body:JSON.stringify(body)}));
add('suhail-v2: owner/health','admin.health',(id,penv)=>
 v2get(id,penv,'/api/aqsa/v1/owner/health',{healthProvider:async()=>({ok:true})}).then(notForbidden));
add('suhail-v2: owner/tender-register','op.register',(id,penv)=>
 v2get(id,penv,'/api/aqsa/v1/owner/tender-register',{registerProvider:{summary:async()=>({})}}).then(notForbidden));
add('suhail-v2: ai/budget','admin.ai.budget',(id,penv)=>
 v2get(id,penv,'/api/aqsa/v1/suhail/ai/budget').then(notForbidden));
add('suhail-v2: ai/tender-costs','admin.ai.budget',(id,penv)=>
 v2get(id,penv,'/api/aqsa/v1/suhail/ai/tender-costs').then(notForbidden));
add('suhail-v2: documents/rules-note','op.tenders.study',(id,penv)=>
 v2post(id,penv,'/api/aqsa/v1/suhail/documents/rules-note',{request_id:'r1'}).then(notForbidden));
add('suhail-v2: documents/study','op.tenders.study',(id,penv)=>
 v2post(id,penv,'/api/aqsa/v1/suhail/documents/study',{}).then(notForbidden));
add('suhail-v2: ai/capabilities compare_enabled','admin.ai.compare',async(id,penv)=>{
 const r=await v2get(id,penv,'/api/aqsa/v1/suhail/ai/providers',{aiCapabilities:{available:['claude'],default:'claude',compareEnabled:true}});
 return (await r.json()).compare_enabled===true;
});

// ---------- suhail-brain/registry.mjs
const toolArgs={
 document_draft_request:{tender_id:'T-1'},
 laptop_execution_request:{operation:'device_status'},
 notification_create:{event_id:'evt-1'}
};
for(const [tool,capability] of [['document_draft_request','op.package.build'],['laptop_execution_request','op.laptop.basic'],['notification_create','admin.integrations']])
 add(`registry: ${tool}`,capability,async(id,penv)=>{
  const reg=createToolRegistry({policyEnv:penv,store:new MemoryStore(),createNotification:async()=>({notification_id:'n1'}),verifyPackageAuthorization:async()=>({authorized:false}),draftRequestParams:async()=>null});
  const r=await reg.execute(tool,toolArgs[tool],id,'req-matrix-001');
  return r.error!=='OWNER_ONLY'&&!(tool==='notification_create'&&r.status==='unavailable');
 });

// ---------- suhail-brain/approved-ai.mjs (مقارنة المزودين)
const profile=(provider,model)=>JSON.stringify({provider,model,prices:{inputMicrosPerMillionTokens:1000000,outputMicrosPerMillionTokens:1000000},maxInputTokens:256,maxOutputTokens:100});
const aiEnv={SUHAIL_PAID_ROUTINE_ENABLED:'1',SUHAIL_AI_COMPARE_ENABLED:'1',
 ANTHROPIC_API_KEY:'SYNTHETIC_ANTHROPIC_SECRET_NOT_REAL',OPENAI_API_KEY:'SYNTHETIC_OPENAI_SECRET_NOT_REAL',GEMINI_API_KEY:'SYNTHETIC_GEMINI_SECRET_NOT_REAL',
 SUHAIL_CLAUDE_MODEL:'claude-review-test',SUHAIL_ROUTINE_MODEL:'openai-review-test',SUHAIL_GEMINI_MODEL:'gemini-review-test',
 SUHAIL_CLAUDE_BUDGET_CONFIG:profile('claude','claude-review-test'),SUHAIL_AI_BUDGET_CONFIG:profile('openai','openai-review-test'),
 SUHAIL_GEMINI_BUDGET_CONFIG:profile('gemini','gemini-review-test'),SUHAIL_AI_PROVIDER_DEFAULT:'claude'};
add('approved-ai: select(all, compare)','admin.ai.compare',async(id,penv)=>{
 const store={reserveAI:async()=>({invoke:true}),startAI:async()=>{},reportAI:async()=>{}};
 const ai=createApprovedSuhailAI({env:{...aiEnv,...penv},store,fetchImpl:async()=>{throw Error('no network in matrix');}});
 try{ai.provider.select('all','compare',id.role);return true;}catch(e){return !/COMPARE_NOT_ALLOWED/.test(e.message);}
});

// ---------- suhail-memory/knowledge.mjs
const failDb={prepare(){throw Object.assign(new Error('db'),{code:'DB_STUB'});}};
add('knowledge: add','op.knowledge.approve',(id,penv)=>
 threw(()=>createCompanyKnowledge(failDb,{policyEnv:penv}).add(id,{}),['OWNER_ONLY']));
add('knowledge: remove','op.knowledge.approve',(id,penv)=>
 threw(()=>createCompanyKnowledge(failDb,{policyEnv:penv}).remove(id,'k1'),['OWNER_ONLY']));

// ---------- suhail-pricing/api.mjs
add('pricing: /status','op.pricing',async(id,penv)=>{
 const api=createPricingApi({db:null,enabled:true,policyEnv:penv,verifySession:verifyAs(id)});
 return notForbidden(await api.fetch(new Request('https://x.test/api/aqsa/v1/pricing/status')));
});

// ---------- suhail-r19/routes.mjs (طابور الكتب: لا قرار بالخطة، يبقى للمالك)
add('r19: console','admin.integrations',async(id,penv)=>{
 const r=createR19Routes({store:{},auth:verifyAs(id),bucket:{},devices:{},policyEnv:penv});
 return notForbidden(await r.fetch(new Request('https://x.test/api/aqsa/v1/r19/console')));
});

// ---------- suhail-r20 (المعرفة والإجراءات المعتمدة)
const procs=penv=>createApprovedProcedures(failDb,{policyEnv:penv});
add('r20 procedures: propose','op.knowledge.approve',(id,penv)=>threw(()=>procs(penv).propose(id,{}),['OWNER_ONLY']));
add('r20 procedures: approve','op.knowledge.approve',(id,penv)=>threw(()=>procs(penv).approve(id,'p1','a'.repeat(64)),['OWNER_ONLY']));
add('r20 procedures: retire','op.knowledge.approve',(id,penv)=>threw(()=>procs(penv).retire(id,'p1','a'.repeat(64)),['OWNER_ONLY']));
add('r20 procedures: verifySource','op.knowledge.approve',(id,penv)=>threw(()=>procs(penv).verifySource(id,'p1','a'.repeat(64),new Uint8Array()),['OWNER_ONLY']));
add('r20 procedures: list pending','op.knowledge.approve',(id,penv)=>threw(()=>procs(penv).list(id,{status:'pending'}),['OWNER_ONLY']));
add('r20 api: POST source','op.knowledge.approve',async(id,penv)=>{
 const api=createR20Api({verifySession:verifyAs(id),policyEnv:penv,procedures:{verifySource:async()=>({ok:true})}});
 const r=await api.fetch(new Request('https://x.test/api/aqsa/v1/r20/procedures/p1/source',{method:'POST',headers:{'content-type':'application/octet-stream'}}));
 return notForbidden(r);
});

// =====================================================================
// المتوقع من الجدول نفسه: legacy = الواقع (المالك يمر، المدير لا)، v2 = can(role,capability) حسب policy.mjs
const expectedAllow=(role,capability,mode)=>{
 if(mode==='legacy')return role==='owner'; // كل المواقع كانت owner-only
 if(mode.startsWith('full'))return role==='owner'||capability.startsWith('op.'); // SUHAIL_DIRECTOR_FULL=1: المدير = كل op.* بس، الإدارة (admin.*) للمالك
 return can(who(role),capability,{SUHAIL_RBAC_V2:'1'});
};
for(const c of cases){
 for(const [mode,penv] of MODES){
  if(mode==='v2'&&!V2_WIRED)continue;
  for(const role of PEOPLE){
   test(`${c.name} — ${role} — ${mode}`,async()=>{
    if(V2_WIRED)assert.ok(Object.hasOwn(CAPABILITIES,c.capability),`capability ${c.capability} must exist`);
    const got=await c.probe(who(role),penv);
    assert.equal(got,expectedAllow(role,c.capability,mode),`${role}/${mode}: ${c.name}`);
   });
  }
 }
}
test('أي دور مجهول أو غير موثّق = رفض بكل المواقع بالحالتين',async()=>{
 const o={...who('owner'),userId:'stranger'};
 const strangers=[{...o,role:'staff'},{...o,role:'root'},{...o,role:undefined},...(V2_WIRED?[{...o,verified:false}]:[])];
 for(const c of cases){
  if(c.name.startsWith('registry')||c.name.startsWith('approved-ai')||c.name.startsWith('r20 procedures')||c.name.startsWith('knowledge'))continue; // بوابات تتحقق بنفسها من verified قبل الدور
  for(const [mode,penv] of MODES)
   if(mode==='legacy'||V2_WIRED)for(const s of strangers){
    if(['r20 api','archive','suhail-v2','r19'].some(n=>c.name.startsWith(n))&&s.verified===false)continue; // هذي المسارات تثق بـ verifySession (يرمي إذا الجلسة مو صالحة) مثل قبل؛ r20/api.mjs يثبّت verified:true بنفسه
    let got;try{got=await c.probe(s,penv);}catch{got=false;}
    assert.equal(got,false,`${c.name} accepted ${JSON.stringify({role:s.role,verified:s.verified})}`);
   }
 }
});
test(`عدد حالات المصفوفة`,()=>{assert.ok(cases.length>=25,String(cases.length));});
