import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createTenderAdapter} from '../bot/cloudflare/aqsa-live/src/tenders-adapter.mjs';
import {createApi,AuthRequired} from '../bot/cloudflare/aqsa-live/src/api.mjs';

test('repository dashboard adapter maps only authenticated tender fields',async()=>{
  const controller=new AbortController();
  let givenSignal;
  const adapter=createTenderAdapter({
    async getTenders(signal){
      givenSignal=signal;
      return {items:[
        {id:'T001',title:'مناقصة موثقة',governorate:'كركوك',closing_date:'2026-10-30',source_url:'https://example.org/t/1',sector:'الإنشاءات'},
        {id:'T002',title:'مناقصة ثانية',governorate:'نينوى',closing_date:null,sector:'طاقة'}
      ]};
    }
  });
  const res=await adapter.listTenders({signal:controller.signal});
  assert.equal(givenSignal,controller.signal);
  assert.equal(res.items.length,2);
  assert.equal(res.items[0].deadline,'2026-10-30');
  assert.equal(res.items[0].governmentEntity,'');
  assert.equal(res.items[0].sourceUrl,'https://example.org/t/1');
  assert.deepEqual(res.news,[]);
  assert.equal(res.items[0].analysis,undefined);
  assert.equal(res.items[0].costBreakdown,undefined);
  assert.equal(res.items[0].priority,false);
});
test('adapter fails closed on malformed API result',async()=>{
  const adapter=createTenderAdapter({async getTenders(){return {items:null};}});
  await assert.rejects(adapter.listTenders(),/INVALID_TENDER_DATA/);
});
test('real API never returns unauthenticated tenders',async()=>{
  const api=createApi({fetchImpl:async()=>new Response('{"error":"LOGIN_REQUIRED"}',{
    status:401,headers:{'content-type':'application/json'}
  })});
  const adapter=createTenderAdapter(api);
  await assert.rejects(adapter.listTenders(),AuthRequired);
});
test('dashboard is self-hosted and bundled under the existing preview path',async()=>{
  const base=new URL('../bot/cloudflare/aqsa-live/',import.meta.url);
  const html=await readFile(new URL('tenders.html',base),'utf8');
  const js=await readFile(new URL('src/tenders-dashboard.mjs',base),'utf8');
  const assets=JSON.parse(await readFile(new URL('../bot/cloudflare/aqsa-integration/dev-assets.json',import.meta.url),'utf8'));
  for(const path of ['/aqsa-live/tenders.html','/aqsa-live/tenders.css',
    '/aqsa-live/src/tenders-dashboard.mjs','/aqsa-live/src/tenders-adapter.mjs']){
    assert.ok(assets[path],`missing bundled asset ${path}`);
  }
  assert.match(html,/\/aqsa-live\/src\/tenders-dashboard\.mjs/);
  assert.doesNotMatch(html,/cdn\.jsdelivr|https?:\/\//i);
  assert.doesNotMatch(js,/innerHTML\s*=|eval\s*\(/);
  assert.match(js,/Asia\/Baghdad/);
  assert.match(js,/AuthRequired/);
});
