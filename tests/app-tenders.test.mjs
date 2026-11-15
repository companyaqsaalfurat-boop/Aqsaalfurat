import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {toListItem,toListItems,isNew,openOnly,view,counts,closingStats,sortItems,detailRows,docLinks,itpUrl,daysTo,costNumber,groupOf} from '../bot/cloudflare/app/src/tender-model.mjs';

const NOW=Date.parse('2026-11-15T09:00:00Z');
const raw=(o={})=>({id:'1',title:'صيانة كهرباء',issuer:'وزارة',governorate:'Kirkuk',closing_date:'2026-11-20',number:'5/2026',estimated_cost:'1,500,000,000',currency:'IQD',
 publish_date:'2026-11-14',rating:{color:'green',reasons:['ضمن الدرجة']},sector:'كهرباء',pdf_url:'https://itp.iq/a.pdf',...o});

test('نموذج العنصر يحفظ حقول الشاشة القديمة',()=>{
 const t=toListItem(raw());
 assert.equal(t.group,'كركوك');assert.equal(t.cost,1500000000);assert.equal(t.number,'5/2026');assert.equal(t.pdf,'https://itp.iq/a.pdf');assert.equal(t.rating.color,'green');
 assert.equal(toListItem({title:'بلا معرّف'}),null);
 assert.equal(toListItem(raw({pdf_url:'http://x'})).pdf,'');
 assert.equal(toListItems([raw(),raw(),raw({id:'2'})]).length,2);
});
test('المحافظة الغريبة تروح «المتبقي»',()=>{assert.equal(groupOf('البصرة'),'المتبقي');assert.equal(groupOf('بغداد'),'بغداد');});
test('«جديد» خلال يومين من النشر بس',()=>{
 assert.equal(isNew(toListItem(raw({publish_date:'2026-11-14'})),NOW),true);
 assert.equal(isNew(toListItem(raw({publish_date:'2026-11-12'})),NOW),false);
 assert.equal(isNew(toListItem(raw({publish_date:''})),NOW),false);
});
test('المنتهية تنشال والعدادات والتصفية والفرز',()=>{
 const items=toListItems([raw({id:'a',closing_date:'2026-11-14'}),raw({id:'b',closing_date:'2026-11-30',governorate:'Baghdad',rating:{color:'red',reasons:[]}}),
  raw({id:'c',closing_date:'2026-11-17'}),raw({id:'d',closing_date:'',title:'مناقصة مفتوحة'})]);
 const open=openOnly(items,NOW);
 assert.deepEqual(open.map(t=>t.id),['b','c','d']);
 const c=counts(open);assert.equal(c.all,3);assert.equal(c.by['كركوك'],2);assert.equal(c.by['بغداد'],1);
 assert.deepEqual(closingStats(open,NOW),{week:1,urgent:1});
 assert.deepEqual(view(open,{greenOnly:true}).map(t=>t.id),['c','d']);
 assert.deepEqual(view(open,{group:'بغداد'}).map(t=>t.id),['b']);
 assert.deepEqual(view(open,{query:'مفتوحة'}).map(t=>t.id),['d']);
 assert.deepEqual(sortItems(open,'soon').map(t=>t.id),['c','b','d']);
 assert.deepEqual(sortItems(open,'kirkuk').map(t=>t.id),['c','d','b']);
 assert.equal(sortItems(open,'server'),open);
});
test('صفوف التفاصيل: الموجود بس، العملة، ورابط المنصة والوثائق',()=>{
 const t=toListItem(raw({currency:'USD',document_price:'250000',place:'بغداد',subject:'صيانة محولات',publish_date:'2026-11-14'}));
 const rows=Object.fromEntries(detailRows(t,{money:n=>'M'+n,now:NOW}));
 assert.equal(rows['الرقم'],'5/2026');assert.match(rows['الكلفة التخمينية'],/USD/);assert.equal(rows['سعر الوثيقة'],'M250000');
 assert.match(rows['الغلق'],/2026-11-20 — باقي 5 يوم/);assert.equal(rows['النشر'],'2026-11-14');
 assert.ok(!('مكان شراء الوثائق' in Object.fromEntries(detailRows(toListItem(raw()),{now:NOW}))));
 assert.equal(itpUrl('123'),'https://itp.iq/BUSINESS/tenders/123');assert.equal(itpUrl('a/b'),'');
 assert.deepEqual(docLinks(t).map(d=>d.url),['https://itp.iq/a.pdf']);
 assert.equal(daysTo('x'),null);assert.equal(costNumber('abc'),null);
});
test('الشاشة الجديدة ما توجّه للقديمة للمناقصات',()=>{
 const dir=new URL('../bot/cloudflare/app/src/',import.meta.url);
 const all=readdirSync(dir).filter(f=>f.endsWith('.mjs')).map(f=>readFileSync(new URL(f,dir),'utf8')).join('\n');
 assert.ok(!all.includes('/suhail-app/tenders.html'));
 assert.ok(!/href:'\/suhail-app\/'\s*[,}]/.test(all));
 const t=readFileSync(new URL('tender.mjs',dir),'utf8');
 assert.ok(t.includes('op.tenders.batch')&&t.includes('/suhail/batch/queue')&&t.includes('batchOff=true'));
 assert.ok(!/innerHTML|style:/.test(readFileSync(new URL('tenders.mjs',dir),'utf8')+t));
});
