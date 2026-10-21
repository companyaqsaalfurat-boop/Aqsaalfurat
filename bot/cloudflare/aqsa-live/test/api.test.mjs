import test from 'node:test';
import assert from 'node:assert/strict';
import {createApi,AuthRequired,ApiFailure,isLocalPreview} from '../src/api.mjs';
const makeResponse=(data,status=200,type='application/json')=>({ok:status>=200&&status<300,status,headers:{get:()=>type},json:async()=>data});
const request={request_id:'abc',conversation_id:'conv',text:'هلا',client:'aqsa-live'};
test('real adapter GET tenders contract, same-origin cookies, no cache',async()=>{
  const calls=[];
  const a=createApi({fetchImpl:async(url,opts)=>{calls.push([url,opts]);return makeResponse({items:[{id:'x',title:'مشروع'}]});}});
  const d=await a.getTenders();
  assert.equal(calls[0][0],'/api/aqsa/v1/tenders');
  assert.equal(calls[0][1].credentials,'same-origin');assert.equal(calls[0][1].cache,'no-store');
  assert.equal(d.items[0].title,'مشروع');assert.equal(a.mode,'real');
});
test('real turn uses v1 wire JSON with no browser role spoofing',async()=>{
  let observed;
  const a=createApi({fetchImpl:async(url,options)=>{observed={url,options};return makeResponse({request_id:'abc',conversation_id:'conv',status:'ok',screen:'assistant',speech_text:'هلا'});}});
  await a.turn(request);
  assert.equal(observed.url,'/api/aqsa/v1/assistant/turn');
  assert.equal(observed.options.method,'POST');
  assert.deepEqual(JSON.parse(observed.options.body),request);
  assert.equal(observed.options.headers['Content-Type'],'application/json');
});
test('job path safely URL encoded and verifies identifier',async()=>{
  let path;
  const a=createApi({fetchImpl:async(url)=>{path=url;return makeResponse({job_id:'ab/c',state:'running',title:'x'});}});
  const j=await a.job('ab/c');assert.equal(path,'/api/aqsa/v1/jobs/ab%2Fc');assert.equal(j.state,'running');
});
test('mismatched job id rejected rather than showing wrong user job',async()=>{
  const a=createApi({fetchImpl:async()=>makeResponse({job_id:'wrong',state:'completed',result:'oops'})});
  await assert.rejects(()=>a.job('right'),ApiFailure);
});
test('401 and 403 are auth blockers never mock fallbacks',async()=>{
  for(const code of [401,403]){
    const a=createApi({fetchImpl:async()=>makeResponse({},code)});
    await assert.rejects(()=>a.getTenders(),AuthRequired);
  }
});
test('server failures 500 and non-JSON are not shown as success',async()=>{
  await assert.rejects(()=>createApi({fetchImpl:async()=>makeResponse({},500)}).getTenders(),ApiFailure);
  await assert.rejects(()=>createApi({fetchImpl:async()=>makeResponse({},200,'text/html')}).getTenders(),ApiFailure);
});
test('offline fetch failure surfaces offline error; never substitutes fake results',async()=>{
  const a=createApi({fetchImpl:async()=>{throw new Error('offline');}});
  await assert.rejects(()=>a.getTenders(),/الاتصال بالخادم/);
});
test('AbortError preserved so client cancellation is silent',async()=>{
  const a=createApi({fetchImpl:async()=>{const e=new Error('abort');e.name='AbortError';throw e;}});
  await assert.rejects(()=>a.getTenders(),{name:'AbortError'});
});
test('mock only activated by explicit adapter mode and only locally by app',()=>{
  assert.equal(createApi().mode,'real');
  assert.equal(isLocalPreview({hostname:'www.production.com',protocol:'https:'}),false);
  assert.equal(isLocalPreview({hostname:'127.0.0.1',protocol:'http:'}),true);
});
test('mock tenders distinct, labeled, unverified',async()=>{
  const data=await createApi({mode:'mock'}).getTenders();
  assert.equal(data.items.length,6);assert.ok(data.items.every(x=>x.is_mock&&!x.source_verified));
});
test('mock Iraqi tender search is deterministic, not a real LLM',async()=>{
  const a=createApi({mode:'mock'});
  const r=await a.turn({...request,text:'يا أقصى شوفلي مناقصات كركوك'});
  assert.equal(r.screen,'tenders');assert.equal(r.data.kind,'tender_list');assert.equal(r.data.items.length,2);
});
test('mock clarification, approval and failed states',async()=>{
  const a=createApi({mode:'mock'});
  assert.equal(a.scenario('clarification').status,'clarification');
  const approval=a.scenario('approval');
  assert.equal(approval.job.state,'approval_required');assert.equal(approval.status,'approval_required');
  assert.equal(a.scenario('failed').job.state,'failed');
});
test('mock queued -> running -> completed requires polling, never immediately fabricated in real mode',async()=>{
  const a=createApi({mode:'mock'});
  const initial=a.scenario('queued').job;
  assert.equal(initial.state,'queued');
  assert.equal((await a.job(initial.job_id)).state,'queued');
  assert.equal((await a.job(initial.job_id)).state,'running');
  await a.job(initial.job_id);await a.job(initial.job_id);
  assert.equal((await a.job(initial.job_id)).state,'completed');
});
test('mock offline and supplier costing shapes adhere to contract',()=>{
  const a=createApi({mode:'mock'});
  assert.equal(a.scenario('offline').job.state,'offline');
  assert.equal(a.scenario('costing').job.result.kind,'costing_table');
  assert.equal(a.scenario('suppliers').job.result.kind,'supplier_comparison');
});

test('tender feed loads every page rather than stopping at 20 or 80',async()=>{
 const calls=[];
 const rows=Array.from({length:215},(_,i)=>({id:'t'+i,title:'Tender '+i}));
 const a=createApi({fetchImpl:async(url)=>{
   calls.push(url);
   const page=Number(new URL(url,'https://test.invalid').searchParams.get('page')||0);
   return makeResponse({items:rows.slice(page*100,(page+1)*100),page,total:215,next_page:page<2?page+1:null});
 }});
 const data=await a.getTenders();
 assert.equal(data.items.length,215);
 assert.equal(data.total,215);
 assert.deepEqual(calls,['/api/aqsa/v1/tenders','/api/aqsa/v1/tenders?page=1','/api/aqsa/v1/tenders?page=2']);
});
test('tender feed fails visibly on missing page or repeated next_page',async()=>{
 const a=createApi({fetchImpl:async()=>makeResponse({items:[{id:'one'}],total:200,page:0,next_page:1})});
 await assert.rejects(()=>a.getTenders(),ApiFailure);
});

test('Suhail page API fetches 25 of 2405 from server without preloading the entire source',async()=>{
 const calls=[];
 const a=createApi({fetchImpl:async(url)=>{
  calls.push(url);
  const u=new URL(url,'https://test.invalid');
  const page=Number(u.searchParams.get('page'));
  assert.equal(u.searchParams.get('page_size'),'25');
  assert.equal(u.searchParams.get('governorate'),'Kirkuk');
  assert.equal(u.searchParams.get('query'),'كهرباء');
  return makeResponse({items:Array.from({length:25},(_,i)=>({id:'t'+(page*25+i)})),
    total:2405,page,page_size:25,next_page:page+1,governorates:['Kirkuk']});
 }});
 const result=await a.getTenderPage({page:80,query:'كهرباء',governorate:'Kirkuk'});
 assert.equal(result.items[0].id,'t2000');
 assert.equal(result.items.length,25);
 assert.equal(result.total,2405);
 assert.equal(calls.length,1);
});
test('pagination API rejects inconsistent page contract instead of claiming missing results loaded',async()=>{
 const a=createApi({fetchImpl:async()=>makeResponse({items:[{id:'X'}],page:4,page_size:25,total:300,next_page:5})});
 await assert.rejects(()=>a.getTenderPage({page:3}),ApiFailure);
});

test('localhost mock preview retains paged tender feed without real company data',async()=>{
 const a=createApi({mode:'mock'});
 const first=await a.getTenderPage({page:0,pageSize:2});
 assert.equal(first.mode,'mock');
 assert.equal(first.items.length,2);
 assert.equal(first.total,6);
 assert.equal(first.next_page,1);
 const second=await a.getTenderPage({page:1,pageSize:2,governorate:'كركوك'});
 assert.equal(second.total,2);
 assert.equal(second.items.length,0);
 assert.equal(second.next_page,null);
 const filtered=await a.getTenderPage({page:0,query:'الطاقة'});
 assert.equal(filtered.total,1);
 assert.equal(filtered.items[0].id,'demo-02');
 await assert.rejects(()=>a.getTenderPage({page:-1}),ApiFailure);
});
