import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {usd,budgetState,tierShares,validMonth,ESTIMATE_NOTE} from '../src/costs-core.mjs';
test('usd converts micro-USD',()=>{assert.equal(usd(1_500_000),'$1.50');assert.equal(usd(-5),'$0.00');assert.equal(usd(NaN),'$0.00');});
test('budget alert level at 80% and over limit; reserved already includes spent money (no double count)',()=>{
 const b=(a,r)=>budgetState({limit_micros:5e6,estimated_actual_micros:a,reserved_micros:r});
 assert.equal(b(3e6,0).level,'ok');
 assert.equal(b(3e6,3.5e6).level,'ok','3.5 of 5 reserved = 70%, not 130%');
 assert.equal(b(2e6,4e6).level,'alert');
 assert.equal(b(3e6,3.5e6).ratio,0.7);
 assert.equal(b(5e6,0).level,'over');
 assert.equal(budgetState({}).level,'unknown');
 assert.equal(budgetState({limit_micros:5e6,near_limit:true}).level,'alert');
});
test('tier shares include cache hits and sum to ~100%',()=>{
 const r=tierShares({by_tier:{rules:{runs:5,cost_micros:0},haiku:{runs:3,cost_micros:900},sonnet:{runs:1,cost_micros:5000}}},{result_cache:{hits:1}});
 assert.equal(r.total,10);assert.equal(r.tiers.rules.pct,50);assert.equal(r.tiers.cache.pct,10);assert.equal(r.tiers.sonnet.cost_micros,5000);
 assert.equal(tierShares(null,null).total,0);
});
test('month validation',()=>{assert.ok(validMonth('2026-11'));assert.ok(!validMonth('2026-13'));assert.ok(!validMonth(null));});
test('page is read-only, uses textContent and marks every figure as an estimate',()=>{
 const js=readFileSync(new URL('../src/costs.mjs',import.meta.url),'utf8');
 assert.ok(!js.includes('innerHTML'));
 assert.ok(!/method:\s*'(POST|PUT|DELETE)'/.test(js));
 assert.ok(js.includes('ESTIMATE_NOTE')&&ESTIMATE_NOTE.includes('مو فاتورة'));
 const html=readFileSync(new URL('../costs.html',import.meta.url),'utf8');
 assert.match(html,/مو فاتورة/);
});
