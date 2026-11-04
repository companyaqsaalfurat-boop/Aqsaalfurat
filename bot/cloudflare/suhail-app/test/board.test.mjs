import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {boardStats,boardGroups,boardRows,tickerItems,stageCommand,countPhrase,searchPhrase,spokenSummary,MEMORY_GOVERNORATES,initialAutoScroll,scrollAdvance} from '../src/board.mjs';
const at=new Date('2026-10-22T09:00:00Z');
test('automatic scrolling starts by default but respects reduced motion',()=>{
 assert.equal(initialAutoScroll(false),true);
 assert.equal(initialAutoScroll(true),false);
});
test('slow scrolling accumulates subpixel increments across animation frames',()=>{
 let carry=0,total=0;
 for(let i=0;i<60;i++){const next=scrollAdvance(carry,1000/60,22);carry=next.carry;total+=next.pixels;}
 assert.ok(total>=21 && total<=22);
});
const items=[
 {id:'A',title:'تجهيز كيبل نحاس',issuer:'كهرباء كركوك',governorate:'كركوك',closing_date:'2026-10-28'},
 {id:'B',title:'صيانة شبكات',issuer:'دائرة كهرباء',governorate:'كركوك',closing_date:'2026-10-23'},
 {id:'C',title:'إنشاء مدرسة',issuer:'تربية نينوى',governorate:'نينوى',closing_date:'2026-11-30'},
 {id:'D',title:'منتهية',issuer:'أمانة بغداد',governorate:'بغداد',closing_date:'2026-10-01'},
 {id:'E',title:'بلا موعد',issuer:'أمانة بغداد',governorate:'بغداد'},
 {id:'F',title:'طرق فرعية',issuer:'أمانة بغداد',governorate:'بغداد',closing_date:'2026-10-24'},
];
test('stats count open tenders, Kirkuk, this week and the next 3 days',()=>{
 assert.deepEqual(boardStats(items,at),{open:5,kirkuk:2,week:3,urgent:2});
});
test('governorates list puts Kirkuk first, then by count',()=>{
 assert.deepEqual(boardGroups(items,at).map(g=>[g.name,g.count]),[['كركوك',2],['بغداد',2],['نينوى',1]]);
});
test('rows hide expired tenders, sort nearest deadline first and number them in screen order',()=>{
 const rows=boardRows(items,{},at);
 assert.deepEqual(rows.map(r=>[r.number,r.tender.id]),[[1,'B'],[2,'F'],[3,'A'],[4,'C'],[5,'E']]);
 assert.equal(rows[0].kirkuk,true);assert.equal(rows[0].due.label,'باقي 1 يوم');
 assert.deepEqual(boardRows(items,{governorate:'بغداد'},at).map(r=>[r.number,r.tender.id]),[[1,'F'],[2,'E']]);
 assert.deepEqual(boardRows(items,{query:'نحاس'},at).map(r=>r.tender.id),['A']);
 assert.deepEqual(boardRows(items,{query:'امانه'},at).map(r=>r.tender.id),['F','E'],'Arabic letter forms are normalised');
 assert.deepEqual(boardRows([],{},at),[]);
});
test('ticker lists dated tenders only, nearest first',()=>{
 const t=tickerItems(boardRows(items,{},at),3);
 assert.equal(t.length,3);assert.match(t[0],/^كركوك: صيانة شبكات — باقي 1 يوم$/);
 assert.ok(!t.some(x=>x.includes('بلا موعد')));
});
test('stage voice commands are local and narrow',()=>{
 assert.deepEqual(stageCommand('سهيل افحص الصوت'),{type:'sound_check'});
 assert.deepEqual(stageCommand('شنو الإشعارات'),{type:'notifications'});
 assert.equal(stageCommand('احذف الإشعارات'),null);
 assert.equal(stageCommand('جيب مناقصات كركوك'),null);
});
test('memory keys map to the Arabic governorate names on tenders',()=>{
 assert.equal(MEMORY_GOVERNORATES.Kirkuk,'كركوك');assert.equal(MEMORY_GOVERNORATES['Salah al-Din'],'صلاح الدين');
});
test('counts are spoken in correct Iraqi Arabic',()=>{
 assert.deepEqual([0,1,2,3,10,11,236].map(countPhrase),['ماكو مناقصات مفتوحة','مناقصة وحدة مفتوحة','مناقصتين مفتوحات',
  '3 مناقصات مفتوحة','10 مناقصات مفتوحة','11 مناقصة مفتوحة','236 مناقصة مفتوحة']);
});
test('search phrase is a clean slice of the title that the server reads as a plain search',async()=>{
 const fixture=JSON.parse(readFileSync(new URL('../../../aqsa-core/fixtures/synthetic-data.json',import.meta.url),'utf8'));
 const {parseIntent}=await import('../../aqsa-executor/intents.mjs');
 const {searchTenders}=await import('../../../aqsa-core/src/tenders/engine.mjs');
 const titles=['تجريبي — تجهيز كيبل نحاس 1×95 ملم² وحافظة قابلو','طباعة وتجهيز سعر قرطاسية مديرية تربية كركوك',
  'صيانة شبكات 11 كف بحي الواسطي','إنشاء مدرسة','تأهيل (المرحلة الثانية) طريق بيجي-تكريت'];
 assert.equal(searchPhrase(titles[0]),'تجهيز كيبل نحاس');
 assert.equal(searchPhrase(titles[1]),'قرطاسية مديرية تربية','command and governorate words are left out');
 assert.equal(searchPhrase('مناقصة'),'');assert.equal(searchPhrase(''),'');
 for(const title of titles){
  const phrase=searchPhrase(title);if(!phrase)continue;
  const intent=parseIntent('دور مناقصات '+phrase,{});
  assert.equal(intent.intent,'search_tenders',title);
  assert.deepEqual(intent.args,{query:phrase},title);
  const record={...structuredClone(fixture.tenders[0]),id:'X1',title,deadline:'2099-01-01'};
  const found=searchTenders([record],{query:phrase,as_of:'2026-10-22'});
  assert.ok(JSON.stringify(found).includes('X1'),'server search finds the tender: '+title);
 }
});
test('server results are turned into short spoken sentences',()=>{
 const model={title:'قراءة أولية للمناقصة — مو حكم أهلية',rows:[['الحكم','يحتاج قرار المدير'],['الغلق','2026-11-01']],
  lists:[{title:'نواقص وتنبيهات',items:['ماكو جدول كميات','السيولة','العمل المماثل','الشهادات','الضمانات','المدة']}],notes:['القراءة من الإعلان بس.','ثانية']};
 assert.equal(spokenSummary(model),'قراءة أولية للمناقصة — مو حكم أهلية. الحكم: يحتاج قرار المدير. الغلق: 2026-11-01. '+
  'نواقص وتنبيهات: ماكو جدول كميات، السيولة، العمل المماثل، الشهادات، و2 غيرها. القراءة من الإعلان بس.');
 assert.equal(spokenSummary(null),'');
 assert.equal(spokenSummary({title:'حالة اللابتوب',rows:[['الاتصال','متصل'],['فارغ','']],lists:[],notes:[]}),'حالة اللابتوب. الاتصال: متصل');
});

test('rating filter keeps only the requested color',()=>{
 const items=[{id:'g',title:'أ',governorate:'كركوك',closing_date:'2026-12-01',rating:{color:'green'}},{id:'y',title:'ب',governorate:'بغداد',closing_date:'2026-12-01',rating:{color:'yellow'}}];
 assert.deepEqual(boardRows(items,{rating:'green'},new Date('2026-11-04')).map(x=>x.tender.id),['g']);
});
