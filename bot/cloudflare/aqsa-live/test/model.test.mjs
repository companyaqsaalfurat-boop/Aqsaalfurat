import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeTender,normalizeTenderList,validIsoDate,httpsLink,deadline,readableDate,normalizeTurn,normalizeJob,renderableResult,MAX_TENDERS,JOB_STATES} from '../src/model.mjs';
test('original document links survive normalization only when supplied securely by server',()=>{
 const good=normalizeTender({id:'D1',document_url:'https://files.example.org/original.pdf'});
 assert.equal(good.document_url,'https://files.example.org/original.pdf');
 assert.equal(good.attachment_url,'');
 assert.equal(normalizeTender({id:'D2',document_url:'javascript:alert(1)',file_url:'http://invalid.test/data'}).document_url,'');
 assert.equal(normalizeTender({id:'D2',document_url:'javascript:alert(1)',file_url:'http://invalid.test/data'}).file_url,'');
});

test('tender model handles all absent fields without inventing a title/deadline/source',()=>{
  const item=normalizeTender({id:'a'});
  assert.equal(item.title,'عنوان غير متوفر');assert.equal(item.governorate,'محافظة غير محددة');
  assert.equal(item.closing_date,null);assert.equal(item.source_verified,false);
  assert.equal(item.sector,'قطاع غير محدد');
});
test('invalid tender identity rejected',()=>{
  for(const x of [null,{},[],{id:''},{title:'hello'}])assert.equal(normalizeTender(x),null);
});
test('accepts source metadata only as supplied by backend',()=>{
  const t=normalizeTender({id:'x',source:{name:'Official',verified:true,url:'https://example.com/tender'}});
  assert.equal(t.source_verified,true);assert.equal(t.source_url,'https://example.com/tender');
  assert.equal(normalizeTender({id:'y',source:{verified:'true'}}).source_verified,false);
});
test('unsafe source protocols, credentials and malformed URLs rejected',()=>{
  for(const x of ['javascript:alert(1)','data:text/html,x','http://example.com',['https', '://a:b', '@host/path'].join(''),'invalid'])
    assert.equal(httpsLink(x),'');
});
test('rejects invalid dates including impossible leap dates',()=>{
  for(const d of ['2026-02-30','2025-02-29','2026-13-01','2026-00-01','20/10/2026'])assert.equal(validIsoDate(d),false);
  assert.equal(validIsoDate('2024-02-29'),true);
});
test('date model classifies today urgent, soon, expired and unknown',()=>{
  const now=new Date('2026-10-20T14:00:00Z');
  const val=d=>deadline({closing_date:d},now);
  assert.deepEqual([val('2026-10-19').tone,val('2026-10-20').tone,val('2026-10-22').tone,val('2026-10-26').tone,val('2026-11-02').tone,val(null).tone],
    ['expired','urgent','urgent','soon','normal','unknown']);
});
test('date in Arabic can render and missing stays explicit',()=>{
  assert.notEqual(readableDate('2026-10-20'),'غير متوفر');
  assert.equal(readableDate(undefined),'غير متوفر');
});
test('list accepts API result and deduplicates IDs',()=>{
  const list=normalizeTenderList({items:[{id:'a',title:'one'},{id:'a',title:'two'},{id:'b'}]});
  assert.equal(list.length,2);assert.equal(list[0].title,'one');
});
test('list supports large feed but retains an upper memory bound',()=>{
  assert.equal(normalizeTenderList(Array.from({length:MAX_TENDERS+200},(_,i)=>({id:String(i)}))).length,MAX_TENDERS);
});
test('empty or broken tender collections are empty, not invented',()=>{
  assert.deepEqual(normalizeTenderList({items:{one:1}}),[]);
  assert.deepEqual(normalizeTenderList(null),[]);
});
test('responses reject invalid screen/status and malformed jobs',()=>{
  assert.throws(()=>normalizeTurn({status:'approved',screen:'work'}));
  assert.throws(()=>normalizeTurn({status:'ok',screen:'office'}));
  assert.throws(()=>normalizeTurn({status:'ok',screen:'work',job:42}));
});
test('turn accepts exact v1 response layout',()=>{
  const r=normalizeTurn({request_id:'uuid',conversation_id:'c',status:'approval_required',screen:'work',speech_text:'لا موافقة صوتية',
    job:{job_id:'a',state:'approval_required',title:'مسودة'},approval:{required:true}});
  assert.equal(r.status,'approval_required');assert.equal(r.job.approval_required,true);
});
test('valid job states recognized and unknown states fail to non-success state',()=>{
  for(const state of JOB_STATES){assert.equal(normalizeJob({state,job_id:'job',title:'x'}).state,state);}
  assert.equal(normalizeJob({state:'done',job_id:'job'}).state,'received');
});
test('completed state never inferred from 100% progress',()=>{
  const j=normalizeJob({state:'running',progress:100});
  assert.equal(j.progress,99);assert.equal(j.state,'running');
});
test('progress visible only when backend says running',()=>{
  assert.equal(normalizeJob({state:'queued',progress:90}).progress,null);
  assert.equal(normalizeJob({state:'running',progress:-10}).progress,0);
  assert.equal(normalizeJob({state:'running',progress:42.5}).progress,43);
});
test('document preview requires explicit authorization bit',()=>{
  assert.deepEqual(renderableResult({kind:'document_preview',text:'Secret'}),{kind:'none'});
  assert.equal(renderableResult({kind:'document_preview',authorized:true,text:'safe'}).text,'safe');
});
test('cost and supplier data allow only bounded rows and cells',()=>{
  const out=renderableResult({kind:'supplier_comparison',columns:Array(20).fill('A'),rows:Array(60).fill(Array(20).fill('123'))});
  assert.equal(out.columns.length,7);assert.equal(out.rows.length,30);assert.equal(out.rows[0].length,7);
});
test('unrecognized result types do not render raw HTML or arbitrary JSON',()=>{
  assert.equal(renderableResult({kind:'html',content:'<script>alert(1)</script>'}).kind,'none');
});

test('Baghdad date boundary is not mistaken for previous UTC day',()=>{
  const nearMidnight=new Date('2026-10-20T22:10:00Z'); // 01:10 October 21 in Baghdad
  assert.equal(deadline({closing_date:'2026-10-21'},nearMidnight).tone,'urgent');
  assert.equal(deadline({closing_date:'2026-10-21'},nearMidnight).days,0);
});
