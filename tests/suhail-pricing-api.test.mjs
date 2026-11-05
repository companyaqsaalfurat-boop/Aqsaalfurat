import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sqliteD1} from './helpers/d1.mjs';
import {createPricingApi} from '../bot/cloudflare/suhail-pricing/api.mjs';

const sample=()=>({review:{kind:'suhail_tender_compiler_evidence_review',schema_version:2,
 tender_id:'LMD17',status:'draft_requires_human_review',part_four:{rows:[{boq_id:'B1',
 description:'سلك اختبار',quantity:'10',unit:'عدد',document_page_ref:'invitation.pdf#page:37',
 source_match_status:'exact_candidate_needs_human_review'}]}},governorate:'كركوك',
 metadata_by_boq_id:{B1:{class:'electrical',scope_type:'supply'}},
 reviewed_boq_ids:['B1'],as_of:'2026-11-05'});
function setup(t,options={}){
 const {db,adapter}=sqliteD1();t.after(()=>db.close());
 db.exec(readFileSync(new URL('../bot/cloudflare/suhail-pricing/001_pricing_versions.sql',import.meta.url),'utf8'));
 const identity={verified:true,userId:'harith',role:'owner',companyId:'company-a'};
 const checks=[];
 const api=createPricingApi({db:adapter,enabled:true,...options,verifySession:async(req,{mutation})=>{
  checks.push(mutation);if(req.headers.get('x-test-auth')!=='yes')throw Object.assign(Error(),{code:'UNAUTHENTICATED',status:401});
  if(mutation&&req.headers.get('x-aqsa-csrf')!=='csrf')throw Object.assign(Error(),{code:'CSRF_VERIFICATION_REQUIRED',status:403});
  return {...identity};
 }});
 const call=(path='',method='GET',body,extra={})=>api.fetch(new Request('https://office.test/api/aqsa/v1/pricing'+path,
  {method,headers:{'x-test-auth':'yes','x-aqsa-csrf':'csrf',...(body?{'content-type':'application/json'}:{}),...extra},...(body?{body:JSON.stringify(body)}:{})}));
 return {db,api,identity,call,checks};
}
test('pricing requires canonical owner identity and CSRF; ignores client role',async t=>{
 const k=setup(t);
 assert.equal((await k.call('/status','GET',null,{'x-test-auth':''})).status,401);
 assert.equal((await k.call('/drafts','POST',{input:sample(),expected_version:null},{'x-aqsa-csrf':''})).status,403);
 k.identity.role='director';assert.equal((await k.call('/drafts','POST',{input:sample(),expected_version:null,role:'owner'})).status,403);
});
test('server computes and persists missing prices, refuses forged totals, and scopes by company',async t=>{
 const k=setup(t);let r=await k.call('/drafts','POST',{input:sample(),expected_version:null,result:{total_point_iqd:'999'}});
 assert.equal(r.status,200);const saved=await r.json();
 assert.equal(saved.result.total_point_iqd,null);assert.equal(saved.result.can_submit,false);
 assert.equal(saved.result.lines.length,1);
 const loaded=await(await k.call('/tenders/LMD17')).json();assert.equal(loaded.result.version,saved.result.version);
 k.identity.companyId='company-b';assert.equal((await k.call('/tenders/LMD17')).status,404);
 assert.deepEqual((await(await k.call('/drafts')).json()).items,[]);
});
test('stale and concurrent versions cannot overwrite evidence or review history',async t=>{
 const k=setup(t);const first=await(await k.call('/drafts','POST',{input:sample(),expected_version:null})).json();
 const body={tender_id:'LMD17',boq_id:'B1',evidence_ids:[],expected_version:first.result.version};
 const rr=await Promise.all([k.call('/tenders/LMD17/select','POST',body),k.call('/tenders/LMD17/select','POST',body)]);
 assert.deepEqual(rr.map(r=>r.status).sort(),[200,409]);
 assert.equal((await k.call('/tenders/LMD17/review','POST',{action:'return_to_draft',reason:'راجع',expected_version:first.result.version})).status,409);
 assert.equal(k.db.prepare('select count(*) n from suhail_pricing_versions').get().n,2);
});
test('unknown selected evidence and synthetic approval are blocked; versioned exports work',async t=>{
 const k=setup(t);const first=await(await k.call('/drafts','POST',{input:sample(),expected_version:null})).json();
 const version=first.result.version;
 assert.equal((await k.call('/tenders/LMD17/select','POST',{boq_id:'B1',evidence_ids:['FAKE'],expected_version:version})).status,400);
 assert.equal((await k.call('/tenders/LMD17/review','POST',{action:'approve_internal',reason:'تجربة',expected_version:version})).status,400);
 const csv=await k.call('/tenders/LMD17/export?format=csv&expected_version='+version);
 assert.equal(csv.status,200);assert.match(csv.headers.get('content-type'),/text\/csv/);
 assert.match(await csv.text(),/B1/);
 assert.equal((await k.call('/tenders/LMD17/export?format=xlsx&expected_version=old')).status,409);
});
test('disabled pricing does not access storage and reports status after authentication',async()=>{
 const api=createPricingApi({enabled:false,verifySession:async()=>({verified:true,role:'owner',companyId:'a',userId:'b'}),db:{prepare(){throw Error('must not access');}}});
 const call=p=>api.fetch(new Request('https://office.test/api/aqsa/v1/pricing'+p));
 assert.equal((await(await call('/status')).json()).enabled,false);
 assert.equal((await call('/drafts')).status,503);
});
test('server-side source search connects the agent patch and keeps unmatched candidates distinct',async t=>{
 const calls=[];
 const k=setup(t,{searchPricesFactory:()=>async item=>{
  calls.push(item.boq_id);return {kind:'suhail_price_search_result',boq_id:item.boq_id,
   tender_id:item.tender_id,sources:[{source_id:'PUBLIC',call_status:'queried'}],observations:[]};
 }});
 const created=await(await k.call('/drafts','POST',{input:sample(),expected_version:null})).json();
 const r=await k.call('/tenders/LMD17/search','POST',{expected_version:created.result.version});
 assert.equal(r.status,200,await r.clone().text());const data=await r.json();
 assert.deepEqual(calls,['B1']);assert.equal(data.result.indicative_preview.summary.coverage.total_lines,1);
 assert.equal(data.result.indicative_preview.can_submit,false);
 assert.equal(data.revision,3);
 const again=await k.call('/tenders/LMD17/search','POST',{expected_version:data.result.version});assert.equal(again.status,429);
});
test('streamed oversized JSON is rejected before storing any version',async t=>{
 const k=setup(t);
 const req=new Request('https://office.test/api/aqsa/v1/pricing/drafts',{method:'POST',duplex:'half',
  headers:{'content-type':'application/json','x-test-auth':'yes','x-aqsa-csrf':'csrf'},
  body:new ReadableStream({start(c){c.enqueue(new TextEncoder().encode(' '.repeat(131073)));c.close();}})});
 assert.equal((await k.api.fetch(req)).status,413);
 assert.equal(k.db.prepare('SELECT COUNT(*) AS n FROM suhail_pricing_versions').get().n,0);
});
