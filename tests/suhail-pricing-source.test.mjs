import test from 'node:test';
import assert from 'node:assert/strict';
import {createIraqiCatalogueSearch} from '../bot/cloudflare/suhail-pricing/sources.mjs';
const clock=()=>new Date('2026-11-05T11:00:00.000Z');
const item={tender_id:'LMD17',boq_id:'LMD-7',original_description:'ثمبل نهاية نحاسي 95 ملم²',
 spec:'ثمبل نهاية نحاسي 95 ملم²',class:'electrical',scope_type:'supply',quantity:'179750',unit:'piece',governorate:'كركوك'};
test('public catalogue connector preserves vendor spec, price, unit and source without asserting a match',async()=>{
 const calls=[];const search=createIraqiCatalogueSearch({clock,fetchImpl:async url=>{
  calls.push(String(url));return Response.json([{id:21093,sku:'021093',name:'تيرمنل عادي 95 ملم',
   permalink:'https://almadarelectric.com/shop/021093/',short_description:'<p>يباع بالقطعة</p>',
   prices:{currency_code:'IQD',currency_minor_unit:0,price:'1500'},is_in_stock:true}]);
 }});
 const r=await search(item);assert.equal(r.observations.length,1);
 assert.equal(r.observations[0].amount,'1500');assert.equal(r.observations[0].source_spec,'تيرمنل عادي 95 ملم');
 assert.equal(r.observations[0].specification_match,'mismatch');assert.equal(r.real_market_verified,false);
 assert.match(calls[0],/^https:\/\/almadarelectric.com\/wp-json\/wc\/store\/v1\/products\?/);
});
test('unsupported items trigger no requests and unsafe product URLs cannot leak through',async()=>{
 let calls=0;const search=createIraqiCatalogueSearch({clock,fetchImpl:async()=>{calls++;return Response.json([
  {id:21093,sku:'021093',name:'تيرمنل',permalink:'https://evil.example/item',short_description:'يباع بالقطعة',prices:{currency_code:'IQD',currency_minor_unit:0,price:'1500'}}]);}});
 const no=await search({...item,boq_id:'B2',original_description:'المنت فيوز 40 أمبير',spec:'المنت فيوز 40 أمبير'});
 assert.equal(no.observations.length,0);assert.equal(calls,0);
 assert.equal(no.live_network_connectors_queried,0);assert.equal(no.sources[0].call_status,'not_supported');
 const bad=await search(item);assert.equal(bad.observations.length,0);assert.equal(calls,1);
});
test('missing currency scale or selling unit is not guessed',async()=>{
 const search=createIraqiCatalogueSearch({clock,fetchImpl:async()=>Response.json([
  {id:21093,sku:'021093',name:'تيرمنل',permalink:'https://almadarelectric.com/shop/021093/',short_description:'',prices:{currency_code:'IQD',price:'1500'}}])});
 assert.equal((await search(item)).observations.length,0);
});
