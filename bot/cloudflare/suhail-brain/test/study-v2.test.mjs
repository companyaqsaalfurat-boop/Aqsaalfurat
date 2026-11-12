import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {MemoryStore} from '../../aqsa-executor/memory-store.mjs';
import {buildStudyRequest,createDocumentLane,validateStudy,validateStudyV2,STUDY_RULES} from '../document-lane.mjs';
import {computeLegalChecks,STUDY_V2_RULES,COMPANY_FACTS} from '../study-v2.mjs';

const sha=s=>createHash('sha256').update(s).digest('hex');
const source={name:'t.pdf',sha256:'a'.repeat(64)};
const tender={number:'8/2026',entity:'x',title:'t',closing:'2026-11-05',closing_time:null,estimated_cost:1000000000,validity_days:120,
 performance_pct:5,similar_years:10,similar_pct:30,items:[]};
const base={tender,contradictions:[],eligibility_notes:[],study_text:'دراسة أولية للمناقصة 8/2026 تفاصيل كافية للتحقق',missing_information:[]};
const v2raw=()=>({...base,
 recommendation:{verdict:'enter',headline:'ندخل، الشروط معقولة',reasons:[{text:'التأمينات 2%',kind:'ok',pages:[3,2]}]},
 facts:{bid_security_pct:2,bid_security_amount:null,performance_pct:5,penalty_max_pct:10,duration_days:90,payment_terms:'دفعات شهرية',objection_days:7},
 facts_pages:{bid_security_pct:[3],penalty_max_pct:[9]}});
const status=(facts,t=tender)=>Object.fromEntries(computeLegalChecks({facts,tender:t}).map(c=>[c.id,c.status]));

test('flag off: request body and validated output are byte-identical to before',()=>{
 const req=buildStudyRequest({model:'claude-sonnet-5-5',task:'new_study',pdfBase64:'QUJD',name:'t.pdf',staticContext:'ctx',maxOutputTokens:6000});
 assert.equal(sha(JSON.stringify(req)),'4d7744b2ddc331fe79286b89fb239d853291220614287d9fe14f52bee433ab2a');
 const out=validateStudy({...base,tender:{...tender,estimated_cost:null,performance_pct:5,similar_years:null,similar_pct:null}},{source});
 assert.equal(sha(JSON.stringify(out)),'c5156e00fa5b91366b25e8b8a071f6584cfed80ea5b876a680c8e6ae038e7184');
 assert.equal(out.schema_version,1);
 assert.equal(req.system[0].text,STUDY_RULES);
});

test('flag on: V2 section appended after the untouched v1 prompt',()=>{
 const req=buildStudyRequest({model:'claude-sonnet-5-5',task:'new_study',pdfBase64:'QUJD',name:'t.pdf',maxOutputTokens:6000,studyV2:true});
 assert.ok(req.system[0].text.startsWith(STUDY_RULES));
 assert.ok(req.system[0].text.endsWith(STUDY_V2_RULES));
 const other=buildStudyRequest({model:'claude-haiku-5-5',task:'classify',pdfBase64:'QUJD',name:'t.pdf',maxOutputTokens:600,studyV2:true});
 assert.ok(!other.system[0].text.includes('study V2'));
});

test('valid V2 output passes; pages sorted, out-of-range dropped',()=>{
 const raw=v2raw();raw.recommendation.reasons.push({text:'صفحة بعيدة',kind:'warn',pages:[0,99,-1,2.5,5]});
 raw.facts_pages.penalty_max_pct=[9,500];
 const o=validateStudyV2(raw,{source,pageCount:10});
 assert.equal(o.schema_version,2);
 assert.deepEqual(o.recommendation.reasons[0].pages,[2,3]);
 assert.deepEqual(o.recommendation.reasons[1].pages,[5]);
 assert.deepEqual(o.facts_pages,{bid_security_pct:[3],penalty_max_pct:[9]});
 assert.equal(o.authorized_to_build,false);assert.equal(o.manager_decision_required,true);
 assert.ok(Array.isArray(o.legal_checks)&&o.legal_checks.length===5);
 assert.equal(o.tender.number,'8/2026'); // v1 fields kept
});

test('invalid recommendation falls back to unclear and keeps the v1 study',()=>{
 for(const bad of [{verdict:'maybe',headline:'x',reasons:[]},{verdict:'enter',headline:'x'.repeat(141),reasons:[]},
   {verdict:'enter',headline:'x',reasons:Array(7).fill({text:'a',kind:'ok',pages:[]})},
   {verdict:'enter',headline:'x',reasons:[{text:'a',kind:'great',pages:[]}]},null]){
  const raw=v2raw();raw.recommendation=bad;
  const o=validateStudyV2(raw,{source,pageCount:10});
  assert.deepEqual(o.recommendation,{verdict:'unclear',headline:'الدراسة ناقصة، راجع الوثيقة',reasons:[]});
  assert.equal(o.study_text,base.study_text);
  assert.equal(o.facts.bid_security_pct,2);
 }
 const raw=v2raw();delete raw.recommendation;delete raw.facts;
 const o=validateStudyV2(raw,{source});
 assert.equal(o.recommendation.verdict,'unclear');assert.equal(o.facts.duration_days,null);assert.equal(o.schema_version,2);
 assert.throws(()=>validateStudyV2({...raw,study_text:'x'},{source}),/INVALID_STUDY_OUTPUT/);
});

test('invalid facts become all-null, never kept',()=>{
 for(const bad of [{bid_security_pct:-1},{bid_security_pct:Infinity},{bid_security_pct:'2'},{duration_days:1.5},{payment_terms:'x'.repeat(301)}]){
  const raw=v2raw();raw.facts={...raw.facts,...bad};
  const o=validateStudyV2(raw,{source,pageCount:10});
  assert.ok(Object.values(o.facts).every(v=>v===null));
  assert.deepEqual(o.facts_pages,{});
 }
});

test('bid security: 1% and 3% edges ok, just outside fail, amount-only works',()=>{
 assert.equal(status({bid_security_pct:1}).bid_security,'ok');
 assert.equal(status({bid_security_pct:3}).bid_security,'ok');
 assert.equal(status({bid_security_pct:0.99}).bid_security,'fail');
 assert.equal(status({bid_security_pct:3.01}).bid_security,'fail');
 assert.equal(status({bid_security_amount:10000000}).bid_security,'ok');   // exactly 1% of 1,000,000,000
 assert.equal(status({bid_security_amount:30000000}).bid_security,'ok');   // exactly 3%
 assert.equal(status({bid_security_amount:9999999}).bid_security,'fail');
 assert.equal(status({bid_security_amount:30000001}).bid_security,'fail');
 assert.equal(status({bid_security_amount:10000000},{...tender,estimated_cost:null}).bid_security,'unknown');
 assert.equal(status({}).bid_security,'unknown');
});

test('performance bond, penalty, objection',()=>{
 assert.equal(status({performance_pct:5}).performance_bond,'ok');
 assert.equal(status({performance_pct:10}).performance_bond,'warn');
 assert.equal(status({},{...tender,performance_pct:null}).performance_bond,'unknown');
 assert.equal(status({penalty_max_pct:10}).penalty,'ok');
 assert.equal(status({penalty_max_pct:25}).penalty,'ok');
 assert.equal(status({penalty_max_pct:25.1}).penalty,'fail');
 assert.equal(status({penalty_max_pct:9}).penalty,'warn');
 assert.equal(status({}).penalty,'unknown');
 assert.equal(status({objection_days:7}).objection,'ok');
 assert.equal(status({objection_days:3}).objection,'warn');
 assert.equal(status({}).objection,'unknown');
});

test('similar work: Mishraq is under execution so never silently ok',()=>{
 const c=computeLegalChecks({facts:{},tender}).find(x=>x.id==='similar_work');
 assert.equal(c.status,'warn');assert.match(c.text_ar,/قيد التنفيذ/);
 assert.equal(status({},{...tender,similar_pct:90}).similar_work,'fail'); // 900M > 830M
 assert.equal(status({},{...tender,similar_pct:83}).similar_work,'warn'); // exactly 830M still covered by value
 assert.equal(status({},{...tender,similar_pct:null}).similar_work,'unknown');
 const done={similar_works:[{...COMPANY_FACTS.similar_works[0],completed:true}]};
 assert.equal(computeLegalChecks({facts:{},tender,company:done}).find(x=>x.id==='similar_work').status,'ok');
 for(const x of computeLegalChecks({facts:{},tender}))assert.ok(x.text_ar.length<=200,x.id);
});

test('company facts constant matches the factory data file',()=>{
 const f=JSON.parse(readFileSync(new URL('../../../laptop/factory/data/aqsa_facts.json',import.meta.url),'utf8')).similar_works[0];
 const c=COMPANY_FACTS.similar_works[0];
 assert.equal(c.key,f.key);assert.equal(c.value,f.value);assert.match(f.note,/قيد التنفيذ/);assert.equal(c.completed,false);
});

test('lane: flag on sends V2 prompt and returns schema 2; flag off keeps schema 1',async()=>{
 const KEY='synthetic-anthropic-key-for-tests-only-0123456789';
 const NOW=Date.UTC(2026,9,28,12,0,0)/1000;
 const cfg=JSON.stringify({models:{study:'claude-sonnet-5-5',light:'claude-haiku-5-5'},maxInputTokens:150000,maxOutputTokens:6000});
 const pdf=new TextEncoder().encode('%PDF-1.4\n'+Array.from({length:3},(_,i)=>`${i+1} 0 obj <</Type /Page>> endobj\n`).join('')+'%%EOF');
 for(const on of [false,true]){
  const store=new MemoryStore();store.provisionBudget('2026-10',5_000_000);
  let sent;
  const fetchImpl=async(u,o)=>{sent=JSON.parse(o.body);
   const study=on?v2raw():base;
   return new Response(JSON.stringify({stop_reason:'end_turn',content:[{type:'text',text:JSON.stringify({study,recipe_proposal:null})}],usage:{input_tokens:100,output_tokens:50}}),{status:200});};
  const lane=createDocumentLane({env:{SUHAIL_DOCUMENT_LANE_ENABLED:'1',ANTHROPIC_API_KEY:KEY,SUHAIL_DOCUMENT_LANE_CONFIG:cfg,...(on?{SUHAIL_STUDY_V2:'1'}:{})},store,fetchImpl,now:()=>NOW});
  const r=await lane.run({requestId:'req-v2-test-'+on,tenderId:'T-1',task:'new_study',pdf});
  assert.equal(r.ok,true);
  assert.equal(r.study.schema_version,on?2:1);
  assert.equal(sent.system[0].text.includes('study V2'),on);
  if(on)assert.deepEqual(r.study.recommendation.reasons[0].pages,[2,3]);
 }
});
