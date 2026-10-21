import test from 'node:test';
import assert from 'node:assert/strict';
import {filterFeed,feedSummary,presentationForTurn,sourceLabel,paginateFeed,TENDERS_PAGE_SIZE} from '../src/screen.mjs';
const rows=[
 {id:'T001',title:'خدمات كهربائية',governorate:'Kirkuk',closing_date:'2026-10-22',sector:'الكهرباء',source_url:'https://trusted.example/1',source_verified:true},
 {id:'T002',title:'تجهيز مواد',governorate:'Baghdad',closing_date:'2026-10-29',sector:'مواد'},
 {id:'T003',title:'مستلزمات',governorate:'Kirkuk',closing_date:'2026-02-31',sector:'كهرباء',source_url:'javascript:alert(1)',is_mock:true}
];
test('Screen filters without AI, rejects invalid deadlines and unsafe links',()=>{
 assert.deepEqual(filterFeed(rows,{governorate:'كركوك'}).map(t=>t.id),['T001','T003']);
 assert.deepEqual(filterFeed(rows,{query:'كهربائية'}).map(t=>t.id),['T001']);
 const summary=feedSummary(rows,new Date('2026-10-21T12:00:00Z'));
 assert.equal(summary.total,3);
 assert.equal(summary.urgent,1);
 const tender=filterFeed(rows,{query:'T003'})[0];
 assert.equal(tender.closing_date,null);
 assert.equal(tender.source_url,'');
 assert.equal(sourceLabel(tender),'بيانات تجريبية');
});
test('Screen displays only typed real server turn data with review warning',()=>{
 const result=presentationForTurn({data:{kind:'analyze_tender',tender_id:'T001',details:{risk:'unknown'},evidence:[{id:'ref'}],requires_human_review:true}});
 assert.deepEqual({kind:result.kind,tenderId:result.tenderId,needsReview:result.needsReview},
  {kind:'analyze_tender',tenderId:'T001',needsReview:true});
 assert.equal(presentationForTurn({data:{kind:'idle'}}).kind,'idle');
 assert.equal(presentationForTurn({data:{kind:'unsupported'}}).kind,'none');
});

test('Screen pagination shows all 235 loaded tenders without a hidden 20 or 80-card cap',()=>{
 const items=Array.from({length:235},(_,i)=>({id:'T'+String(i+1).padStart(3,'0'),title:'مناقصة رقم '+(i+1),governorate:i%2?'Kirkuk':'Baghdad'}));
 const filtered=filterFeed(items);
 const seen=[];
 for(let page=1;page<=10;page++) {
  const subset=paginateFeed(filtered,{page});
  seen.push(...subset.items.map(x=>x.id));
  assert.equal(subset.total,235);
  assert.equal(subset.pages,10);
  assert.ok(subset.items.length<=TENDERS_PAGE_SIZE);
 }
 assert.deepEqual(seen,filtered.map(x=>x.id));
 assert.deepEqual({from:paginateFeed(filtered,{page:10}).from,to:paginateFeed(filtered,{page:10}).to},{from:226,to:235});
 assert.equal(paginateFeed(filtered,{page:999}).page,10);
 assert.equal(paginateFeed(filtered,{page:0}).page,1);
 assert.deepEqual(paginateFeed([],{page:5}).items,[]);
 const kirkuk=filterFeed(items,{governorate:'كركوك'});
 assert.equal(kirkuk.length,117);
 assert.equal(paginateFeed(kirkuk,{page:5}).items.length,17);
});


test('server-side pagination and rotating broadcast preserve authenticated inbox',async()=>{
 const {readFileSync}=await import('node:fs');
 const {fileURLToPath}=await import('node:url');
 const app=readFileSync(new URL('../src/app.mjs',import.meta.url),'utf8');
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
 const css=readFileSync(new URL('../styles.css',import.meta.url),'utf8');
 assert.match(app,/api\.getTenderPage\(\{/);
 assert.match(app,/renderTenderPagination\(page\)/);
 assert.match(app,/broadcastPage=data\.next_page===null\?0:data\.next_page/);
 assert.match(app,/searchTendersDebounced/);
 assert.doesNotMatch(app,/\.slice\(0,80\)/);
 assert.match(html,/id='tenderPagination'|id="tenderPagination"/);
 assert.match(html,/id='notificationItems'|id="notificationItems"/);
 assert.match(app,/async function loadNotifications\(\)/);
 assert.match(css,/\.tender-pagination/);
 assert.match(css,/\.notification-panel/);
});
