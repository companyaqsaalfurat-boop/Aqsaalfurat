import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createSessionAuth,STEP_UP_SECONDS} from '../bot/cloudflare/aqsa-integration/session.mjs';
import {createDevicesApi} from '../bot/cloudflare/aqsa-integration/devices-api.mjs';
import {trustedDeviceConfig} from '../bot/cloudflare/aqsa-integration/trusted-devices.mjs';
import {requireFreshStepUp} from '../bot/cloudflare/aqsa-integration/policy.mjs';
import {requireApprovalAuthority} from '../bot/cloudflare/aqsa-executor/policy.mjs';
import {MemoryStore} from '../bot/cloudflare/aqsa-executor/memory-store.mjs';
import {D1Store} from '../bot/cloudflare/aqsa-executor/d1-store.mjs';
import {sqliteD1} from './helpers/d1.mjs';

const origin='https://office.test',pins={owner:'owner-pin-1',director:'director-pin-1'};
const ENV={AQSA_STEP_UP_ENABLED:'1'};
function setup({store=new MemoryStore(),stepUp=true,policyEnv=ENV}={}){
 const clock={t:1_800_000_000};
 const auth=createSessionAuth({origin,secret:'s'.repeat(40),store,companies:['aqsa-alfurat'],now:()=>clock.t,stepUp,policyEnv,
  trustedDevices:trustedDeviceConfig({AQSA_TRUSTED_DEVICES_ENABLED:'1'}),
  resolvePin:async p=>p===pins.owner?{userId:'harith',role:'owner',companyId:'aqsa-alfurat',secretFp:'fp:o'}:
   p===pins.director?{userId:'hussein',role:'director',companyId:'aqsa-alfurat',secretFp:'fp:d'}:null,
  currentFp:async role=>role==='owner'?'fp:o':'fp:d'});
 return {auth,store,clock,api:createDevicesApi({verifySession:auth.verify,store,policyEnv,enabled:true,now:()=>clock.t})};
}
const post=(path,body,headers={})=>new Request(origin+path,{method:'POST',headers:{origin,'content-type':'application/json',...headers},body:JSON.stringify(body)});
async function login(auth,role,remember=false){
 const r=await auth.login(post('/api/aqsa/v1/session/login',{pin:pins[role],remember_device:remember}));
 const cookies=Object.fromEntries(r.headers.getSetCookie().map(c=>c.split(';')[0].split(/=(.*)/s).slice(0,2)));
 return {cookie:Object.entries(cookies).map(([k,v])=>k+'='+v).join('; '),csrf:(await r.json()).csrf_token};
}
const stepUp=(auth,s,pin,ip='10.0.0.1')=>auth.stepUp(post('/api/aqsa/v1/session/step-up',{pin},{cookie:s.cookie,'x-aqsa-csrf':s.csrf,'cf-connecting-ip':ip}));
const who=(auth,s)=>auth.verify(new Request(origin+'/x',{headers:{cookie:s.cookie}}));

test('login and device resume never count as a fresh PIN; your own PIN on this session does, for 5 minutes',async()=>{
 const {auth,clock}=setup();
 const s=await login(auth,'owner');
 assert.equal((await who(auth,s)).stepUpVerified,false);
 const r=await stepUp(auth,s,pins.owner);
 assert.equal(r.status,200);assert.equal((await r.json()).step_up_expires_in,STEP_UP_SECONDS);
 const fresh=await who(auth,s);
 assert.equal(fresh.stepUpVerified,true);assert.equal(fresh.stepUpAt,clock.t);
 clock.t+=STEP_UP_SECONDS+1;
 assert.equal((await who(auth,s)).stepUpVerified,false,'expires after 5 minutes');
});

test('another account\'s PIN, a wrong PIN, no CSRF, or the feature off: no step-up',async()=>{
 const {auth}=setup();
 const s=await login(auth,'owner');
 const wrong=await stepUp(auth,s,pins.director);
 assert.equal(wrong.status,403);assert.equal((await wrong.json()).error,'STEP_UP_FAILED');
 assert.equal((await stepUp(auth,s,'nope')).status,403);
 assert.equal((await who(auth,s)).stepUpVerified,false);
 const noCsrf=await auth.stepUp(post('/api/aqsa/v1/session/step-up',{pin:pins.owner},{cookie:s.cookie}));
 assert.equal(noCsrf.status,403);
 const off=setup({stepUp:false});
 const s2=await login(off.auth,'owner');
 assert.equal((await stepUp(off.auth,s2,pins.owner)).status,404);
 for(let i=0;i<10;i++)await stepUp(auth,s,'bad',  '10.7.7.7');
 assert.equal((await stepUp(auth,s,pins.owner,'10.7.7.7')).status,429,'shares the login lockout');
});

test('ending everyone\'s devices or another person\'s device needs a fresh PIN; your own device does not',async()=>{
 const {auth,api}=setup();
 const owner=await login(auth,'owner',true),director=await login(auth,'director',true);
 const call=(s,path,body)=>api.fetch(post(path,body,{cookie:s.cookie,'x-aqsa-csrf':s.csrf}));
 const all=await (await api.fetch(new Request(origin+'/api/aqsa/v1/session/devices?all=1',{headers:{cookie:owner.cookie}}))).json();
 const dirDevice=all.devices.find(d=>d.user==='hussein').device_id;
 const blocked=await call(owner,'/api/aqsa/v1/session/devices/revoke',{device_id:dirDevice});
 assert.equal(blocked.status,403);assert.equal((await blocked.json()).error,'STEP_UP_REQUIRED');
 assert.equal((await call(owner,'/api/aqsa/v1/session/devices/revoke-all',{scope:'everyone',keep_current:true})).status,403);
 const own=await (await api.fetch(new Request(origin+'/api/aqsa/v1/session/devices',{headers:{cookie:director.cookie}}))).json();
 assert.equal((await call(director,'/api/aqsa/v1/session/devices/revoke',{device_id:own.devices[0].device_id})).status,200,'own device: no step-up');
 assert.equal((await stepUp(auth,owner,pins.owner)).status,200);
 assert.equal((await call(owner,'/api/aqsa/v1/session/devices/revoke-all',{scope:'everyone',keep_current:true})).status,200);
});

test('with the flag off the helper changes nothing; the executor approval check still wants a fresh, real proof',()=>{
 assert.deepEqual(requireFreshStepUp({verified:true},{}),{verified:true});
 assert.throws(()=>requireFreshStepUp({verified:true,stepUpVerified:false},ENV),{code:'STEP_UP_REQUIRED'});
 const approval={action:'request_print',expiresAt:2000};
 assert.throws(()=>requireApprovalAuthority({verified:true,userId:'harith',role:'owner',stepUpVerified:false},approval,1000),{code:'FRESH_STEP_UP_REQUIRED'});
 requireApprovalAuthority({verified:true,userId:'harith',role:'owner',stepUpVerified:true,stepUpAt:900},approval,1000);
});

test('D1 with migrations 008 and 010: step-up is stored on the session and audited',async()=>{
 const {db,adapter}=sqliteD1();
 for(const n of ['aqsa_executor_008_trusted_devices_REVIEW_ONLY.sql','aqsa_executor_010_step_up_REVIEW_ONLY.sql'])
  db.exec(readFileSync(new URL('../bot/cloudflare/aqsa-executor/'+n,import.meta.url),'utf8'));
 const {auth}=setup({store:new D1Store(adapter)});
 const s=await login(auth,'owner');
 assert.equal((await stepUp(auth,s,pins.owner)).status,200);
 assert.equal((await who(auth,s)).stepUpVerified,true);
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM aqex_audit WHERE event_type='step_up'").get().n,1);
 db.close();
});
