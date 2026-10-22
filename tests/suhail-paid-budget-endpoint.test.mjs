import test from 'node:test';
import assert from 'node:assert/strict';
import {createSuhailV2Routes} from '../bot/cloudflare/aqsa-integration/suhail-v2.mjs';

const known=()=>({monthTotal:async month=>({
 month,limitMicros:10000000,reservedMicros:1200000,estimatedActualMicros:950000,
 apiCalls:4,providerErrors:0,warning:false
})});
const url='https://example.test/api/aqsa/v1/suhail/ai/budget';
function route(role='owner',store=known()){
 return createSuhailV2Routes({verifySession:async()=>({role,userId:'who',companyId:'CO_1'}),
 store,enabledBrain:false,now:()=>1792670400});
}
test('monthly API cost is authenticated owner-only and no secrets in output',async()=>{
 const response=await route().fetch(new Request(url));
 assert.equal(response.status,200);
 const body=await response.json();
 assert.equal(body.month,'2026-10');
 assert.equal(body.estimated_actual_micros,950000);
 assert.equal(body.api_calls,4);
 assert.equal(response.headers.get('cache-control'),'private, no-store');
 assert.equal(JSON.stringify(body).includes('api_key'),false);
 const other=await route('director').fetch(new Request(url));
 assert.equal(other.status,403);
 assert.deepEqual(await other.json(),{error:'OWNER_ONLY'});
});
test('usage endpoint is read-only and fails closed without D1 budget storage',async()=>{
 const badMethod=await route().fetch(new Request(url,{method:'POST'}));
 assert.equal(badMethod.status,405);
 const noStore=await route('owner',{}).fetch(new Request(url));
 assert.equal(noStore.status,503);
});
