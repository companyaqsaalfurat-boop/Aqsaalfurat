import test from 'node:test';
import assert from 'node:assert/strict';
const preference=await import('../bot/cloudflare/suhail-app/src/ai-preference.mjs').catch(()=>null);
const storage=()=>{const values=new Map();return {getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};};
test('one approved provider preference survives navigation without storing prompts or credentials',()=>{
 assert.ok(preference?.saveAiPreference);const s=storage();
 assert.equal(preference.saveAiPreference('claude',s),true);
 assert.equal(preference.loadAiPreference(['claude','openai'],s),'claude');
 assert.equal(preference.saveAiPreference('openai',s),true);
 assert.equal(preference.loadAiPreference(['claude','openai'],s),'openai');
});
test('unavailable providers and comparison cannot become a persistent automatic choice',()=>{
 assert.ok(preference?.saveAiPreference);const s=storage();
 preference.saveAiPreference('gemini',s);assert.equal(preference.loadAiPreference(['claude','openai'],s),null);
 assert.equal(preference.saveAiPreference('all',s),false);
 assert.equal(preference.saveAiPreference({provider:'claude',api_key:'SYNTHETIC'},s),false);
});
test('blocked browser storage does not break deterministic office commands',()=>{
 assert.ok(preference?.loadAiPreference);const s={getItem(){throw Error('blocked');},setItem(){throw Error('blocked');}};
 assert.equal(preference.loadAiPreference(['claude'],s),null);assert.equal(preference.saveAiPreference('claude',s),false);
});
test('a wording-only selection cannot overwrite the routine command preference',()=>{
 assert.equal(typeof preference?.saveAiPreferenceForLanes,'function');const s=storage();
 preference.saveAiPreferenceForLanes('openai',{available:['openai'],wording_available:['claude','openai']},s);
 assert.deepEqual(preference.saveAiPreferenceForLanes('claude',{available:['openai'],wording_available:['claude','openai']},s),['wording']);
 assert.equal(preference.loadAiPreference(['openai'],s),'openai');
 assert.equal(preference.loadAiPreference(['claude','openai'],s,'wording'),'claude');
 assert.deepEqual(preference.saveAiPreferenceForLanes('gemini',{available:['openai'],wording_available:['claude']},s),[]);
});
