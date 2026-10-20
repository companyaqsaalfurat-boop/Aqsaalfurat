import test from 'node:test';
import assert from 'node:assert/strict';
import { estimatePilot, pilotScenarios, budgetDecision } from '../src/budget-policy.mjs';
const assumed = {
  averageUserSpeechSeconds:12,averageReplySpeechSeconds:10,
  modelCallShare:0.3,averageInputTokens:250,averageOutputTokens:80,
  pricing:{
    sttUSDPerMinute:0.01,ttsUSDPerMinute:0.02,
    inputUSDPerMillionTokens:0.3,outputUSDPerMillionTokens:1,
    complexInputUSDPerMillionTokens:1,complexOutputUSDPerMillionTokens:4,
  }
};
test('no provider pricing: estimator refuses to give fake dollar total', () => {
  const r=estimatePilot({...assumed,commandCount:500,pricing:null});
  assert.equal(r.estimatedUSD,null);
  assert.equal(r.status,'pricing_unverified');
});
test('incomplete pricing is refused', () => {
  assert.equal(estimatePilot({...assumed,commandCount:500,
    pricing:{sttUSDPerMinute:0.01}}).status,'pricing_unverified');
});
test('three scenarios scale with supplied assumptions only', () => {
  const r=pilotScenarios(assumed);
  assert.deepEqual(r.map(x=>x.commandCount),[500,2000,5000]);
  assert.ok(r[0].estimatedUSD<r[1].estimatedUSD);
  assert.ok(r[1].estimatedUSD<r[2].estimatedUSD);
  assert.equal(r[0].status,'assumption_only_not_provider_invoice');
});
test('output includes speech minutes and model calls', () => {
  const r=estimatePilot({...assumed,commandCount:500});
  assert.equal(r.modelCalls,150);
  assert.equal(r.inputMinutes,100);
  assert.ok(r.estimatedUSD>0);
});
test('budget denies unknown provider costs', () => {
  assert.deepEqual(budgetDecision({pricingVerified:false}),
    {allow:false,reason:'pricing_unverified'});
});
test('budget cutoff accounts for unbilled reservations and buffer', () => {
  const base={pricingVerified:true,budgetUSD:40,safetyBufferUSD:5,
    confirmedSpendUSD:25,pendingUnbilledUSD:8};
  assert.equal(budgetDecision({...base,predictedCallUSD:2}).allow,true);
  assert.equal(budgetDecision({...base,predictedCallUSD:2.01}).allow,false);
});
test('budget rejects invalid negative inputs', () => {
  assert.throws(()=>budgetDecision({pricingVerified:true,budgetUSD:-1,
    safetyBufferUSD:0,confirmedSpendUSD:0,pendingUnbilledUSD:0,
    predictedCallUSD:0}));
});
test('simulation does not silently estimate unknown complex model rate', () => {
  const pricing={...assumed.pricing};
  delete pricing.complexOutputUSDPerMillionTokens;
  assert.equal(estimatePilot({...assumed,commandCount:500,pricing}).estimatedUSD,null);
});
