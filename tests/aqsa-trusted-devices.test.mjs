import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createSessionAuth,IDLE_SECONDS} from '../bot/cloudflare/aqsa-integration/session.mjs';
import {createDevicesApi} from '../bot/cloudflare/aqsa-integration/devices-api.mjs';
import {trustedDeviceConfig,deviceLabel,RESUME_GRACE_SECONDS,MAX_ACTIVE_DEVICES_PER_USER} from '../bot/cloudflare/aqsa-integration/trusted-devices.mjs';
import {can,capabilitiesFor,LEGACY_POLICY,V2_POLICY,CAPABILITIES} from '../bot/cloudflare/aqsa-integration/policy.mjs';
import {MemoryStore} from '../bot/cloudflare/aqsa-executor/memory-store.mjs';
import {D1Store} from '../bot/cloudflare/aqsa-executor/d1-store.mjs';
import {sqliteD1} from './helpers/d1.mjs';

const origin='https://office.test';
const DAY=86400;
const pins={owner:'owner-pin-1',director:'director-pin-1'};
const IPHONE='Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1';
function setup({store=new MemoryStore(),config=trustedDeviceConfig({AQSA_TRUSTED_DEVICES_ENABLED:'1'}),policyEnv={}}={}){
 const clock={t:1_800_000_000};
 const auth=createSessionAuth({origin,secret:'s'.repeat(40),store,companies:['aqsa-alfurat'],now:()=>clock.t,trustedDevices:config,policyEnv,
  resolvePin:async p=>p===pins.owner?{userId:'harith',role:'owner',companyId:'aqsa-alfurat',secretFp:'fp:o:'+p}:
   p===pins.director?{userId:'hussein',role:'director',companyId:'aqsa-alfurat',secretFp:'fp:d:'+p}:null,
  currentFp:async role=>role==='owner'?'fp:o:'+pins.owner:'fp:d:'+pins.director});
 const api=createDevicesApi({verifySession:auth.verify,store,policyEnv,enabled:auth.trustedDevicesEnabled,now:()=>clock.t});
 return {auth,api,store,clock};
}
const post=(path,body,headers={})=>new Request(origin+path,{method:'POST',headers:{origin,'content-type':'application/json','user-agent':IPHONE,...headers},
 body:body===undefined?undefined:JSON.stringify(body)});
const cookiesOf=res=>Object.fromEntries(res.headers.getSetCookie().map(c=>{const [kv]=c.split(';');const i=kv.indexOf('=');return [kv.slice(0,i),{value:kv.slice(i+1),raw:c}];}));
const jar=c=>Object.entries(c).filter(([,v])=>v).map(([k,v])=>k+'='+v).join('; ');
async function login(auth,role='owner',remember=true,ip='10.1.1.1'){
 const r=await auth.login(post('/api/aqsa/v1/session/login',{pin:pins[role],remember_device:remember},{'cf-connecting-ip':ip}));
 assert.equal(r.status,200);
 const c=cookiesOf(r),body=await r.json();
 return {session:c.aqsa_session?.value,device:c.aqsa_device?.value,deviceRaw:c.aqsa_device?.raw,csrf:body.csrf_token,body};
}
const resume=(auth,device,ip='10.1.1.1')=>auth.resume(post('/api/aqsa/v1/session/resume',undefined,{cookie:jar({aqsa_device:device}),'cf-connecting-ip':ip}));
const getReq=(path,cookies)=>new Request(origin+path,{headers:{cookie:jar(cookies)}});

test('off by default: no device cookie, resume is disabled, the UI still learns its capabilities',async()=>{
 const {auth}=setup({config:trustedDeviceConfig({})});
 const s=await login(auth);
 assert.equal(s.device,undefined);assert.equal(s.body.device_remembered,false);assert.equal(s.body.trusted_devices,false);
 assert.ok(s.body.capabilities.includes('admin.audit'));
 assert.equal((await resume(auth,'dev_'+'a'.repeat(24)+'.'+'b'.repeat(43))).status,404);
});

test('remembered device: long HttpOnly cookie scoped to the session path; the app comes back without the PIN',async()=>{
 const {auth,clock}=setup();
 const s=await login(auth);
 assert.match(s.deviceRaw,/HttpOnly/);assert.match(s.deviceRaw,/Secure/);assert.match(s.deviceRaw,/SameSite=Strict/);
 assert.match(s.deviceRaw,/Path=\/api\/aqsa\/v1\/session;/);assert.match(s.deviceRaw,new RegExp('Max-Age='+30*DAY));
 assert.equal(s.body.device_remembered,true);
 clock.t+=IDLE_SECONDS+60;                       // the 15-minute live session is gone
 await assert.rejects(()=>auth.verify(getReq('/x',{aqsa_session:s.session})),{code:'UNAUTHENTICATED'});
 const r=await resume(auth,s.device);
 assert.equal(r.status,200);
 const c=cookiesOf(r),body=await r.json();
 assert.equal(body.resumed,true);assert.equal(body.role,'owner');
 assert.notEqual(c.aqsa_device.value,s.device,'the device token rotates on every resume');
 const who=await auth.verify(getReq('/x',{aqsa_session:c.aqsa_session.value}));
 assert.equal(who.userId,'harith');assert.match(who.deviceId,/^dev_/);
 // Days later, still no PIN: sliding expiry.
 clock.t+=20*DAY;
 assert.equal((await resume(auth,c.aqsa_device.value)).status,200);
});

test('every page gets the silent resume through GET /session; cross-site requests never rotate the device',async()=>{
 const {auth,clock}=setup();
 const s=await login(auth);
 clock.t+=IDLE_SECONDS+5;
 const cross=await auth.refresh(new Request(origin+'/api/aqsa/v1/session',{headers:{cookie:jar({aqsa_session:s.session,aqsa_device:s.device}),'sec-fetch-site':'cross-site'}}))
  .catch(e=>e);
 assert.equal(cross.code,'UNAUTHENTICATED');
 const r=await auth.refresh(new Request(origin+'/api/aqsa/v1/session',{headers:{cookie:jar({aqsa_session:s.session,aqsa_device:s.device}),'sec-fetch-site':'same-origin'}}));
 assert.equal(r.status,200);
 const body=await r.json();assert.equal(body.resumed,true);assert.equal(typeof body.csrf_token,'string');
 const c=cookiesOf(r);assert.ok(c.aqsa_session.value&&c.aqsa_device.value);
 // A device that no longer works gives the usual 401 and its cookie is cleared.
 clock.t+=RESUME_GRACE_SECONDS+1;
 const dead=await auth.refresh(new Request(origin+'/api/aqsa/v1/session',{headers:{cookie:jar({aqsa_device:s.device})}}));
 assert.equal(dead.status,401);assert.equal((await dead.json()).device,'DEVICE_REVOKED');
 assert.match(dead.headers.getSetCookie().join(),/aqsa_device=; /);
});

test('a stolen old token revokes the device and every session it opened (after the grace window)',async()=>{
 const {auth,store,clock}=setup();
 const s=await login(auth);
 clock.t+=IDLE_SECONDS+1;
 const r1=await resume(auth,s.device);const fresh=cookiesOf(r1);
 const live=fresh.aqsa_session.value;
 await auth.verify(getReq('/x',{aqsa_session:live}));
 clock.t+=RESUME_GRACE_SECONDS+1;
 const theft=await resume(auth,s.device);          // the old token shows up again
 assert.equal(theft.status,401);assert.equal((await theft.json()).error,'DEVICE_REVOKED');
 assert.match(theft.headers.getSetCookie().join(),/aqsa_device=; .*Max-Age=0/);
 await assert.rejects(()=>auth.verify(getReq('/x',{aqsa_session:live})),{code:'UNAUTHENTICATED'},'sessions of the device die too');
 assert.equal((await resume(auth,fresh.aqsa_device.value)).status,401,'the thief AND the owner must log in again');
 assert.ok(store.audit.some(e=>e.type==='device_token_reuse'));
});

test('two tabs resuming at once: the slower one is told to retry, nobody is logged out',async()=>{
 const {auth,clock}=setup();
 const s=await login(auth);
 clock.t+=IDLE_SECONDS+1;
 const a=await resume(auth,s.device);assert.equal(a.status,200);
 const b=await resume(auth,s.device);
 assert.equal(b.status,409);assert.equal((await b.json()).error,'RESUME_RETRY');
 assert.equal(b.headers.getSetCookie().length,0,'no cookie is cleared on a retry');
 assert.equal((await resume(auth,cookiesOf(a).aqsa_device.value)).status,200);
});

test('a PIN change, the absolute lifetime and idle expiry all end a remembered device',async()=>{
 {const {auth,store}=setup();const s=await login(auth);
  pins.owner='owner-pin-2';
  try{assert.equal((await resume(auth,s.device)).status,401);
   assert.equal((await store.listTrustedDevices({userId:'harith'}))[0].revokedReason,'pin_changed');}
  finally{pins.owner='owner-pin-1';}}
 {const {auth,clock}=setup();let dev=(await login(auth)).device;
  for(let i=0;i<3;i++){clock.t+=25*DAY;const r=await resume(auth,dev);assert.equal(r.status,200);dev=cookiesOf(r).aqsa_device.value;}
  clock.t+=25*DAY;                                  // 100 days after enrolment > 90-day cap, although used every 25 days
  assert.equal((await (await resume(auth,dev)).json()).error,'DEVICE_EXPIRED');}
 {const {auth,clock}=setup();const s=await login(auth);
  clock.t+=31*DAY;assert.equal((await (await resume(auth,s.device)).json()).error,'DEVICE_EXPIRED');}
});

test('guessing device tokens shares the login lockout; resume needs the site origin',async()=>{
 const {auth}=setup();
 const s=await login(auth,'owner',true,'10.9.9.9');
 const [id]=s.device.split('.');
 for(let i=0;i<10;i++)assert.equal((await resume(auth,id+'.'+'x'.repeat(42)+String(i%10),'10.9.9.9')).status,401);
 assert.equal((await resume(auth,s.device,'10.9.9.9')).status,429,'locked IP');
 assert.equal((await resume(auth,s.device,'10.9.9.8')).status,200,'other IP unaffected');
 const cross=await auth.resume(new Request(origin+'/api/aqsa/v1/session/resume',{method:'POST',headers:{origin:'https://evil.test',cookie:jar({aqsa_device:s.device})}}));
 assert.equal(cross.status,403);
});

test('logout on a remembered device forgets it',async()=>{
 const {auth}=setup();
 const s=await login(auth);
 const out=await auth.logout(post('/api/aqsa/v1/session/logout',{}, {cookie:jar({aqsa_session:s.session,aqsa_device:s.device}),'x-aqsa-csrf':s.csrf}));
 assert.equal((await out.json()).device_forgotten,true);
 assert.equal((await resume(auth,s.device)).status,401);
});

test('devices API: each user manages their own; only the owner sees and ends everyone, and reads the audit log',async()=>{
 const {auth,api}=setup();
 const owner=await login(auth,'owner'),director=await login(auth,'director');
 const ownerJar={aqsa_session:owner.session,aqsa_device:owner.device},dirJar={aqsa_session:director.session,aqsa_device:director.device};
 const mine=await (await api.fetch(getReq('/api/aqsa/v1/session/devices',dirJar))).json();
 assert.equal(mine.devices.length,1);assert.equal(mine.devices[0].user,'hussein');assert.equal(mine.devices[0].current,true);
 assert.equal(mine.devices[0].label,'iPhone · Safari');
 assert.equal(JSON.stringify(mine).includes('hash'),false);
 assert.equal((await api.fetch(getReq('/api/aqsa/v1/session/devices?all=1',dirJar))).status,403);
 const all=await (await api.fetch(getReq('/api/aqsa/v1/session/devices?all=1',ownerJar))).json();
 assert.equal(all.devices.length,2);
 const ownerDevice=all.devices.find(d=>d.user==='harith').device_id,dirDevice=all.devices.find(d=>d.user==='hussein').device_id;
 const revoke=(cookies,csrf,body,path='/api/aqsa/v1/session/devices/revoke')=>api.fetch(post(path,body,{cookie:jar(cookies),'x-aqsa-csrf':csrf}));
 assert.equal((await revoke(dirJar,director.csrf,{device_id:ownerDevice})).status,404,'the director cannot end the owner\'s device');
 assert.equal((await revoke(dirJar,director.csrf,{device_id:dirDevice},'/api/aqsa/v1/session/devices/revoke-all')).status,400);
 assert.equal((await revoke(dirJar,director.csrf,{scope:'everyone'},'/api/aqsa/v1/session/devices/revoke-all')).status,403);
 const lost=await (await revoke(ownerJar,owner.csrf,{device_id:dirDevice})).json();
 assert.equal(lost.revoked,true);
 await assert.rejects(()=>auth.verify(getReq('/x',dirJar)),{code:'UNAUTHENTICATED'},'the lost phone is out at once');
 assert.equal((await revoke(ownerJar,owner.csrf,{device_id:dirDevice})).status,200);
 // Audit: owner only, codes and ids only.
 assert.equal((await api.fetch(getReq('/api/aqsa/v1/admin/audit',dirJar))).status,401);
 const d2=await login(auth,'director',false);
 assert.equal((await api.fetch(getReq('/api/aqsa/v1/admin/audit',{aqsa_session:d2.session}))).status,403);
 const audit=await (await api.fetch(getReq('/api/aqsa/v1/admin/audit?limit=50',ownerJar))).json();
 const types=audit.events.map(e=>e.type);
 for(const t of ['session_login','device_enrolled','device_revoked'])assert.ok(types.includes(t),t);
 const text=JSON.stringify(audit);
 for(const secret of [pins.owner,pins.director,owner.device.split('.')[1],'fp:'])assert.equal(text.includes(secret),false,'no secret in the audit view');
 // Log out everywhere but here.
 const everyone=await (await revoke(ownerJar,owner.csrf,{scope:'everyone',keep_current:true},'/api/aqsa/v1/session/devices/revoke-all')).json();
 assert.equal(everyone.kept_current,true);assert.ok(everyone.sessions_ended>=1);
 await auth.verify(getReq('/x',ownerJar));
 await assert.rejects(()=>auth.verify(getReq('/x',{aqsa_session:d2.session})),{code:'UNAUTHENTICATED'});
});

test('an eleventh device makes room by ending the least recently used one',async()=>{
 const {auth,store,clock}=setup();
 for(let i=0;i<MAX_ACTIVE_DEVICES_PER_USER+1;i++){clock.t+=10;await login(auth);}
 const list=await store.listTrustedDevices({userId:'harith'});
 assert.equal(list.filter(d=>!d.revokedAt).length,MAX_ACTIVE_DEVICES_PER_USER);
 assert.equal(list.filter(d=>d.revokedReason==='limit').length,1);
});

test('D1 store with the real migrations: enrol, rotate (compare-and-swap), reuse revoke, audit rows',async()=>{
 const {db,adapter}=sqliteD1();
 db.exec(readFileSync(new URL('../bot/cloudflare/aqsa-executor/aqsa_executor_008_trusted_devices_REVIEW_ONLY.sql',import.meta.url),'utf8'));
 const store=new D1Store(adapter);
 const {auth,clock}=setup({store});
 const s=await login(auth);
 clock.t+=IDLE_SECONDS+1;
 const r=await resume(auth,s.device);assert.equal(r.status,200);
 const row=db.prepare('SELECT * FROM aqsa_trusted_devices').get();
 assert.equal(row.token_hash.length,64);assert.ok(row.prev_token_hash);
 assert.equal(JSON.stringify(row).includes(s.device.split('.')[1]),false,'only hashes are stored');
 assert.equal(await store.rotateTrustedDevice({deviceId:row.device_id,oldHash:row.prev_token_hash,newHash:'f'.repeat(64),now:clock.t,expiresAt:clock.t+9}),false);
 const live=cookiesOf(r).aqsa_session.value;
 clock.t+=RESUME_GRACE_SECONDS+1;
 assert.equal((await resume(auth,s.device)).status,401);
 await assert.rejects(()=>auth.verify(getReq('/x',{aqsa_session:live})),{code:'UNAUTHENTICATED'});
 const events=db.prepare("SELECT event_type FROM aqex_audit WHERE event_type LIKE 'device_%'").all().map(e=>e.event_type);
 assert.deepEqual(events,['device_enrolled','device_resume','device_token_reuse']);
 const audit=await store.readAudit({limit:2});
 assert.equal(audit.length,2);assert.ok(audit[0].eventId>audit[1].eventId);
 db.close();
});

test('permission policy: legacy mirrors today, v2 gives the director every daily operation, admin stays with the owner',()=>{
 const owner={verified:true,role:'owner'},director={verified:true,role:'director'};
 const v2={SUHAIL_RBAC_V2:'1'};
 assert.equal(can(director,'op.package.build'),false);
 assert.equal(can(director,'op.package.build',v2),true);
 assert.equal(can(director,'op.tenders.study',v2),true);
 for(const cap of Object.keys(CAPABILITIES).filter(c=>c.startsWith('admin.'))){
  assert.equal(can(director,cap),false,cap);assert.equal(can(director,cap,v2),false,cap);
  assert.equal(can(owner,cap),true);assert.equal(can(owner,cap,v2),true);
 }
 assert.equal(can({role:'owner'},'admin.audit'),false,'unverified identity');
 assert.equal(can({verified:true,role:'staff'},'op.tenders.read',v2),false,'unknown role');
 assert.equal(can(owner,'admin.everything'),false,'unknown capability');
 assert.deepEqual(capabilitiesFor('director',v2),[...V2_POLICY.director].sort());
 assert.ok([...LEGACY_POLICY.director].every(c=>V2_POLICY.director.has(c)),'v2 never removes a director capability');
 assert.equal(deviceLabel('Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile'),'Android · Chrome');
 assert.equal(trustedDeviceConfig({AQSA_TRUSTED_DEVICES_ENABLED:'1',AQSA_DEVICE_IDLE_DAYS:'999'}).idleSeconds,30*DAY,'bad values fall back');
});

test('flag on before migration 008: the PIN still logs in, and GET /session still answers 401 (no crash)',async()=>{
 const {db,adapter}=sqliteD1();                    // device table missing on purpose
 const {auth,clock}=setup({store:new D1Store(adapter)});
 const r=await auth.login(post('/api/aqsa/v1/session/login',{pin:pins.owner,remember_device:true}));
 assert.equal(r.status,200);assert.equal((await r.json()).device_remembered,false);
 clock.t+=IDLE_SECONDS+1;
 await assert.rejects(()=>auth.refresh(new Request(origin+'/api/aqsa/v1/session',{headers:{cookie:jar({aqsa_device:'dev_'+'a'.repeat(24)+'.'+'b'.repeat(43)})}})),
  {code:'UNAUTHENTICATED'});
 db.close();
});

test('the service tells the login page whether «remember this device» is on (no misleading checkbox)',async()=>{
 const {createLiveService}=await import('../bot/cloudflare/aqsa-integration/service.mjs');
 const common={store:new MemoryStore(),businessPorts:{},secret:'s'.repeat(40),origin,resolvePin:async()=>null,currentFp:async()=>null,companies:['aqsa-alfurat']};
 for(const [cfg,expected] of [[null,false],[trustedDeviceConfig({AQSA_TRUSTED_DEVICES_ENABLED:'1'}),true]]){
  const r=await createLiveService({...common,trustedDevices:cfg}).fetch(new Request(origin+'/api/aqsa/v1/session'));
  assert.equal(r.status,401);
  assert.deepEqual(await r.json(),{error:'UNAUTHENTICATED',trusted_devices:expected});
 }
});
