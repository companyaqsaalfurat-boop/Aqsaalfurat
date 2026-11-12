import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {normalize,wordDiff,fingerprint,classifyEvent,validateRule,thresholdReached} from '../learn-rules.mjs';
const ev=(before,after,o={})=>({kind:'wording',scopeKey:'aqsa:submission',origin:'human',before,after,...o});
const rule=(o={})=>({kind:'wording',scope:{company:'aqsa',doc_kind:'submission',entity:null},match:'يرجى التفضل',replacement:'نرجو التفضل',
 source:{origin:'human',count:3,docs:2},...o});
const DAY=86400,NOW=1_800_000_000;
const hu=(i,ref,ageDays)=>({at:NOW-ageDays*DAY,sourceRef:ref,origin:'human',id:i});

test('wordDiff returns the smallest changed span',()=>{
 assert.deepEqual(wordDiff('نرجو قبول فائق الاحترام والتقدير','نرجو قبول فائق التقدير والاحترام').before,'الاحترام والتقدير');
 assert.deepEqual(wordDiff('أ ب ج','أ د ج'),{before:'ب',after:'د',changed:true});
});
test('numbers/dates/amounts only are dropped',()=>{
 assert.equal(classifyEvent(ev('المبلغ 1,500,000 دينار','المبلغ 2,000,000 دينار')).reason,'numeric_only');
 assert.equal(classifyEvent(ev('بتاريخ 2026/11/05','بتاريخ 2026/11/12')).reason,'numeric_only');
 assert.equal(classifyEvent(ev('المدة 90 يوم','المدة ١٢٠ يوم')).reason,'numeric_only');
});
test('wage fields are dropped',()=>{
 assert.equal(classifyEvent(ev('اجور العمال الماهرين','اجور العمال')).reason,'wage_field');
 assert.equal(classifyEvent(ev('a','b',{field:'يومية المهندس'})).reason,'wage_field');
 assert.equal(classifyEvent(ev('الراتب الشهري','الراتب')).reason,'wage_field');
});
test('protected company constants are dropped',()=>{
 assert.equal(classifyEvent(ev('حسين حمود عبد','حسين محمود')).reason,'protected_constant');
 assert.equal(classifyEvent(ev('اتصل 07716428069','اتصل 07700000000')).reason,'protected_constant');
 assert.equal(classifyEvent(ev('شركة اقصى الفرات','شركة الفرات')).reason,'protected_constant');
 assert.equal(classifyEvent(ev('شمس الهمام','الهمام')).reason,'protected_constant');
});
test('non-human origin is dropped',()=>{
 for(const origin of ['ai','rules','pdf','web',undefined])assert.equal(classifyEvent(ev('يرجى','نرجو',{origin})).reason,'origin_not_human');
 assert.equal(classifyEvent(ev('يرجى التفضل','نرجو التفضل')).keep,true);
});
test('long spans are dropped',()=>{
 const long=Array.from({length:13},(_,i)=>'كلمة'+String.fromCharCode(0x0627+i)).join(' ');
 assert.equal(classifyEvent(ev(long,'x')).reason,'too_long');
 assert.equal(classifyEvent(ev('ا'.repeat(201),'ب')).reason,'too_long');
});
test('ratio/factor/distribution on the total is rejected',()=>{
 assert.equal(classifyEvent(ev('زيادة نسبة 8% على المجموع','زيادة نسبة 10% على المجموع',{kind:'price_ref'})).reason,'ratio_or_distribution');
 assert.equal(classifyEvent(ev('a','b',{kind:'ratio'})).reason,'ratio_or_distribution');
 assert.equal(validateRule(rule({kind:'price_ref',match:'وزع الفرق على المجموع',replacement:'وزع نسبة على المجموع',source:{origin:'human',count:3,docs:2,evidence_ids:['e1']}})).reason,'ratio_or_distribution');
});
test('normalize unifies alef forms, tashkeel, tatweel and digit scripts into one fingerprint',async()=>{
 const base=await fingerprint({kind:'term',scopeKey:'aqsa:any',before:'إلى السيد المدير',after:'الى السيد 12'});
 for(const [b,a] of [['أَلَى السَّيِّد المـــدير','الى السيد ١٢'],['آلى السيد المدير','الى  السيد ۱۲'],['الى السيد المدير','إلى السيد 12']]){
  assert.equal(await fingerprint({kind:'term',scopeKey:'aqsa:any',before:b,after:a}),base);
 }
 assert.notEqual(await fingerprint({kind:'term',scopeKey:'aqsa:joint',before:'إلى السيد المدير',after:'الى السيد 12'}),base);
 assert.match(base,/^[0-9a-f]{64}$/);
 assert.equal(normalize('أإآ ى',{}),'أإآ ى');
 assert.equal(normalize('أإآ ى',{fold:true}),'ااا ي');
 assert.equal(normalize('٠١٢٣ ۴۵'),'0123 45');
});
test('threshold: one document is not enough, two are',()=>{
 assert.equal(thresholdReached([hu(1,'d1',1),hu(2,'d1',2),hu(3,'d1',3)],{now:NOW}).reached,false);
 const r=thresholdReached([hu(1,'d1',1),hu(2,'d1',2),hu(3,'d2',3)],{now:NOW});
 assert.deepEqual([r.reached,r.count,r.docs],[true,3,2]);
 assert.equal(thresholdReached([hu(1,'d1',1),hu(2,'d2',2)],{now:NOW}).reached,false);
});
test('threshold: events outside 90 days or non-human are not counted; config overrides',()=>{
 const old=[hu(1,'d1',1),hu(2,'d2',2),hu(3,'d3',91)];
 assert.equal(thresholdReached(old,{now:NOW}).count,2);
 assert.equal(thresholdReached(old,{now:NOW}).reached,false);
 assert.equal(thresholdReached(old,{now:NOW,days:120}).reached,true);
 assert.equal(thresholdReached([hu(1,'d1',1),hu(2,'d2',2),{...hu(3,'d3',3),origin:'ai'}],{now:NOW}).count,2);
 assert.equal(thresholdReached([hu(1,'d1',1),hu(2,'d2',2)],{now:NOW,count:2}).reached,true);
});
test('validateRule accepts a good rule and enforces bounds',()=>{
 assert.equal(validateRule(rule()).ok,true);
 assert.equal(validateRule(rule({source:{origin:'ai',count:3,docs:2}})).reason,'origin_not_human');
 assert.equal(validateRule(rule({scope:{company:'aqsa',doc_kind:'zzz'}})).reason,'bad_scope');
 assert.equal(validateRule(rule({replacement:'ب'.repeat(201)})).reason,'bad_text');
 assert.equal(validateRule(rule({match:'اجور العمال',replacement:'اجور'})).reason,'wage_field');
 assert.equal(validateRule(rule({kind:'price_ref'})).reason,'price_ref_needs_evidence');
});
test('format uses a whitelist only',()=>{
 const f=format=>rule({kind:'format',match:undefined,replacement:undefined,format});
 assert.equal(validateRule(f({role:'subject',size:18,bold:true})).ok,true);
 assert.equal(validateRule(f({role:'footer',size:18})).reason,'bad_format');
 assert.equal(validateRule(f({role:'body',font:'Arial'})).reason,'bad_format');
 assert.equal(validateRule(f({role:'body',size:200})).reason,'bad_format');
 assert.equal(validateRule(f({role:'body'})).reason,'bad_format');
 assert.equal(validateRule(rule({format:{role:'body',bold:true}})).reason,'bad_format');
});
test('module is pure and not imported by any runtime file',()=>{
 const here=path.dirname(fileURLToPath(import.meta.url));
 const mod=fs.readFileSync(path.join(here,'../learn-rules.mjs'),'utf8');
 assert.doesNotMatch(mod,/^\s*import\s/m);
 assert.doesNotMatch(mod,/\b(?:fetch|XMLHttpRequest|D1|prepare|process\.env|require)\s*\(/);
 const root=path.resolve(here,'../../../..'),self=path.join(here,'learn-rules.test.mjs');
 const bad=[];
 const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){
  if(['node_modules','.git'].includes(e.name))continue;
  const p=path.join(d,e.name);
  if(e.isDirectory())walk(p);
  else if(/\.(mjs|js|cjs|py)$/.test(e.name)&&p!==self&&fs.statSync(p).size<3e6&&/learn-rules/.test(fs.readFileSync(p,'utf8')))bad.push(path.relative(root,p));
 }};
 for(const d of ['bot','tests','scripts','aqsa-integration'])if(fs.existsSync(path.join(root,d)))walk(path.join(root,d));
 assert.deepEqual(bad.filter(f=>!f.endsWith('suhail-memory/learn-rules.mjs')),[]);
});
