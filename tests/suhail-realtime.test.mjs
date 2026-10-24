import test from 'node:test';
import assert from 'node:assert/strict';
import {createRealtimeApi,REALTIME_MODEL} from '../bot/cloudflare/suhail-voice/realtime-api.mjs';
import {ApiError} from '../bot/cloudflare/aqsa-executor/validation.mjs';
const BASE='https://test/api/aqsa/v1/suhail/voice/realtime';
function setup({role='owner',env={},kv=true,fail=false,providerFailure=false}={}){
 const calls=[],data=new Map();
 const api=createRealtimeApi({env:{OPENAI_API_KEY:'sk-test-'+ 'x'.repeat(30),SUHAIL_REALTIME:'1',...env},
 kv:kv?{get:async k=>data.get(k),put:async(k,v)=>data.set(k,v),delete:async k=>data.delete(k)}:null,
 verifySession:async(req,{mutation})=>{if(fail)throw new ApiError('UNAUTHENTICATED',401);if(mutation&&req.headers.get('x-aqsa-csrf')!=='ok')throw new ApiError('CSRF_VERIFICATION_REQUIRED',403);return {role,sidHash:'session-1',userId:'u1'};},
 fetchImpl:async(url,opts)=>{calls.push({url,opts});return providerFailure?new Response('SECRET-provider-body',{status:400}):url.endsWith('/hangup')?new Response(null,{status:200}):new Response('v=0\r\nanswer',{headers:{location:'https://api.openai.com/v1/realtime/calls/rtc_test'}});},now:()=>Date.parse('2026-10-24T12:00:00Z')});return {api,calls,data};
}
const post=(path,body='v=0\r\noffer',csrf='ok',type='application/sdp')=>new Request(BASE+path,{method:'POST',body,headers:{'x-aqsa-csrf':csrf,'content-type':type}});
test('authenticated offer pins Mini, disables automatic answers, never exposes key',async()=>{
 const {api,calls}=setup();const r=await api.fetch(post('/call'));assert.equal(r.status,200);assert.equal(await r.text(),'v=0\r\nanswer');assert.ok(r.headers.get('x-aqsa-call-id'));
 const config=JSON.parse(calls[0].opts.body.get('session'));assert.equal(config.model,REALTIME_MODEL);assert.equal(config.audio.input.turn_detection.create_response,false);assert.equal(config.audio.input.transcription.language,'ar');assert.equal(config.max_output_tokens,2048);assert.equal(config.tools.length,0);
 assert.ok(!JSON.stringify([...r.headers]).includes('sk-test'));assert.equal(calls.length,1);
});
test('auth, CSRF, role, feature flag, storage and SDP limits fail before provider',async()=>{
 for(const [opts,req,status] of [[{fail:true},post('/call'),401],[{},post('/call','v=0\r\nx','no'),403],[{role:'guest'},post('/call'),403],[{env:{SUHAIL_REALTIME:'off'}},post('/call'),503],[{kv:false},post('/call'),503],[{},post('/call','x'),400],[{},post('/call','v=0\r\n'+'x'.repeat(65000)),413],[{},post('/call','v=0\r\nx','ok','application/json'),415]]){
 const {api,calls}=setup(opts);assert.equal((await api.fetch(req)).status,status,JSON.stringify(opts));assert.equal(calls.length,0);
 }
});
test('voice has no daily session cap, including a previously exhausted counter',async()=>{
 const {api,calls,data}=setup();data.set('voice:rtc-starts:2026-10-24:u1','999');
 for(let i=0;i<5;i++)assert.equal((await api.fetch(post('/call'))).status,200);
 assert.equal(calls.length,5);assert.equal(data.get('voice:rtc-starts:2026-10-24:u1'),'999');
 const r=await api.fetch(new Request(BASE+'/status'));assert.equal('max_seconds' in await r.json(),false);
});
test('hangup is bound to the originating login session; no arbitrary provider calls',async()=>{
 const {api,calls}=setup();const r=await api.fetch(post('/call'));const id=r.headers.get('x-aqsa-call-id');
 assert.equal((await api.fetch(post('/end',JSON.stringify({call_id:'rtc_other'}),'ok','application/json'))).status,404);
 assert.equal((await api.fetch(post('/end',JSON.stringify({call_id:id}),'ok','application/json'))).status,200);
 assert.match(calls[1].url,/rtc_test\/hangup$/);assert.equal((await api.fetch(post('/end',JSON.stringify({call_id:id}),'ok','application/json'))).status,404);
});
test('upstream errors are redacted, never fall back to an expensive model',async()=>{
 const {api,calls}=setup({providerFailure:true});const r=await api.fetch(post('/call'));assert.equal(r.status,502);assert.ok(!(await r.text()).includes('SECRET'));assert.equal(calls.length,1);
});
