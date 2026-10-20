import test from 'node:test';
import assert from 'node:assert/strict';
import {parseIntent,safeAiIntent} from '../intents.mjs';
import {requestBody} from '../validation.mjs';
import {createExecutor} from '../executor.mjs';
import {MemoryStore} from '../memory-store.mjs';
import {cachedTenderPorts} from '../../aqsa-integration/worker.mjs';
import {runBusinessTool} from '../../../aqsa-core/src/index.mjs';
const req=(text,action)=>({request_id:crypto.randomUUID(),conversation_id:'suhail',client:'aqsa-live',text,...(action?{action}:{})});
const identity={verified:true,userId:'owner',role:'owner',companyId:'company'};
const items=[
 {id:'later',title:'صيانة كهربائية',entity:'دائرة الخدمات',gov:'كركوك',close:'2030-02-02'},
 {id:'first',title:'محطات',entity:'وزارة الكهرباء',gov:'كركوك',close:'2030-01-01'},
 {id:'civil',title:'طريق',entity:'بلدية كركوك',gov:'كركوك',close:'2030-01-03'},
 {id:'rest',title:'Electrical power station',entity:'مديرية',gov:'المتبقي',sub:'الأنبار',close:'2030-02-03'}
];
const ports=cachedTenderPorts({get:async()=>JSON.stringify({at:Date.UTC(2026,9,20),items})});
function kit(){const store=new MemoryStore();return {store,executor:createExecutor({store,ports:{businessPorts:ports,runBusinessTool}})};}
test('Iraqi search, selection, analysis, cost and idle commands are deterministic',()=>{
 assert.deepEqual(parseIntent('دورلي مناقصات كهرباء بكركوك'),{intent:'search_tenders',args:{governorate:'Kirkuk',sector:'electricity'}});
 for(const phrase of ['افتح الثانية','افتح المناقصة الثانية','افتح رقم ٢'])assert.deepEqual(parseIntent(phrase),{intent:'select_tender',args:{index:1}});
 for(const phrase of ['جيبلي مناقصات الكهرباء بكركوك','سهيل، جيبلي مناقصات كركوك'])assert.equal(parseIntent(phrase).args.governorate,'Kirkuk');
 for(const phrase of ['ارجع للمناقصات','رجعلي المناقصات'])assert.equal(parseIntent(phrase).intent,'return_to_idle');
 for(const phrase of ['شكد تكلف؟','احسب تكلفتها'])assert.equal(parseIntent(phrase).intent,'estimate_cost');
 assert.equal(parseIntent('حللها').intent,'analyze_tender');
 assert.equal(parseIntent('احسب كلفتها').intent,'estimate_cost');
 assert.equal(parseIntent('ارجع للاستعداد').intent,'return_to_idle');
 assert.equal(parseIntent('لا تفتح الثانية').intent,'clarification');
});
test('filters use real title and issuer, preserve sub/source, sort authoritative IDs',async()=>{
 const {executor}=kit();
 const r=await executor.turn(req('دورلي مناقصات كهرباء بكركوك'),identity);
 assert.deepEqual(r.data.items.map(x=>x.id),['first','later']);
 assert.deepEqual(r.actions,[{type:'show_tenders'}]);
 assert.equal(r.data.limit,20);
 assert.equal(r.data.items[0].source_verified,false);
 const out=await runBusinessTool({tool:'search_tenders',args:{governorate:'الأنبار',sector:'electricity',query:'station'},context:{user_id:'owner',request_id:'query'}},ports);
 assert.equal(out.success,true);assert.deepEqual(out.data.items.map(x=>x.id),['rest']);
 assert.equal(out.data.items[0].sub,'الأنبار');
 assert.equal(out.data.items[0].source,'https://itp.iq/BUSINESS/tenders/rest');
});
test('spoken and clicked selection fetch details and idle retains IDs without cancelling jobs',async()=>{
 const {executor,store}=kit();
 await executor.turn(req('دورلي مناقصات كهرباء بكركوك'),identity);
 const second=await executor.turn(req('افتح الثانية'),identity);
 assert.equal(second.data.kind,'get_tender_details');assert.equal(second.data.details.tender.id,'later');
 assert.deepEqual(second.actions,[{type:'open_tender',tender_id:'later'}]);
 const clicked=await executor.turn(req('افتح المناقصة المحددة',{type:'open_tender',tender_id:'first'}),identity);
 assert.equal(clicked.data.details.tender.id,'first');
 const idle=await executor.turn(req('ارجع للاستعداد'),identity);
 assert.deepEqual(idle.actions,[{type:'return_to_idle'}]);assert.equal(idle.data.kind,'idle');
 assert.equal(store.jobs.size,0);
 const again=await executor.turn(req('افتح الثانية'),identity);assert.equal(again.data.tender_id,'later');
 const bad=await executor.turn(req('افتح المناقصة المحددة',{type:'open_tender',tender_id:'rest'}),identity);
 assert.equal(bad.status,'clarification');
 const session=await store.loadSession(identity.userId,'suhail',Math.floor(Date.now()/1000));
 assert.equal(session.selectedTenderId,'later');
});
test('click schema and AI filters reject arbitrary tools and invalid values',()=>{
 const body=req('افتح المناقصة المحددة',{type:'open_tender',tender_id:'first'});
 assert.deepEqual(requestBody(body).action,body.action);
 for(const action of [{type:'request_print',tender_id:'first'},{type:'open_tender',tender_id:'first',tool:'print'}, {type:'open_tender',tender_id:'../bad'}])assert.throws(()=>requestBody({...body,action}));
 assert.deepEqual(safeAiIntent({intent:'search_tenders',args:{sector:'electricity',query:'محطة'}}),{intent:'search_tenders',args:{sector:'electricity',query:'محطة'}});
 assert.equal(safeAiIntent({intent:'search_tenders',args:{query:{tool:'print'}}}).intent,'clarification');
});
test('idle never cancels a running queue and next search clears prior selection',async()=>{
 const {executor,store}=kit();
 await executor.turn(req('دور مناقصات كركوك'),identity);
 await executor.turn(req('الثانية'),identity);
 const job=await executor.turn(req('افحص اتصال اللابتوب'),identity);
 const before=structuredClone(await store.readJob(job.job.job_id));
 await executor.turn(req('رجعلي المناقصات'),identity);
 assert.deepEqual(await store.readJob(job.job.job_id),before);
 const status=await executor.turn(req('حالة المهمة'),identity);assert.equal(status.job.job_id,job.job.job_id);
 await executor.turn(req('جيبلي مناقصات بغداد'),identity);
 const details=await executor.turn(req('حللها'),identity);assert.equal(details.status,'clarification');
});
test('CORE rejects blank and control-character filters rather than silently broadening a search',async()=>{
 for(const args of [{governorate:''},{sector:'\u0000electricity'},{query:' '}]){
 const out=await runBusinessTool({tool:'search_tenders',args,context:{user_id:'owner',request_id:'query'}},ports);
 assert.equal(out.success,false,JSON.stringify(args));
 }
});
test('negated searches and unsupported AI governorates fail safely; keyword and number searches stay narrow',async()=>{
 for(const phrase of ['لا تجيب مناقصات','ما اريد مناقصات','لا تدورلي مناقصات كركوك'])assert.equal(parseIntent(phrase).intent,'clarification',phrase);
 assert.equal(safeAiIntent({intent:'search_tenders',args:{governorate:'invented'}}).intent,'clarification');
 assert.deepEqual(parseIntent('دور مناقصة رقم 123'),{intent:'search_tenders',args:{query:'123'}});
 assert.deepEqual(parseIntent('دور مناقصات كركوك محولات'),{intent:'search_tenders',args:{governorate:'Kirkuk',query:'محولات'}});
 const numbered=cachedTenderPorts({get:async()=>JSON.stringify({at:Date.UTC(2026,9,20),items:[{...items[0],number:'123'},{...items[1],number:'456'}]})});
 const out=await runBusinessTool({tool:'search_tenders',args:{query:'123'},context:{user_id:'owner',request_id:'query'}},numbered);
 assert.deepEqual(out.data.items.map(x=>x.id),['later']);
});
test('negated costing, analysis and read requests cannot execute affirmative intents',()=>{
 for(const phrase of ['لا احسب كلفتها','سهيل لا تحسب الكلفة','لا حللها','لا تحلل هاي المناقصة','رجاء لا تشرح هاي المناقصة','لا تجيب الموردين','ما اريدك تفحص حالة اللابتوب','لا تبحث بالارشيف']){
  assert.equal(parseIntent(phrase,{selectedTenderId:'later'}).intent,'clarification',phrase);
 }
 for(const [phrase,intent] of [['احسب كلفتها','estimate_cost'],['سهيل شكد تكلف؟','estimate_cost'],['حللها','analyze_tender'],['افحص حالة اللابتوب','device_report'],['جيبلي مناقصات الكهرباء بكركوك','search_tenders']])assert.equal(parseIntent(phrase).intent,intent,phrase);
});
