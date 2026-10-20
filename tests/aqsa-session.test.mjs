import test from 'node:test';
import assert from 'node:assert/strict';
import {createSessionAuth,IDLE_SECONDS,ABSOLUTE_SECONDS} from '../bot/cloudflare/aqsa-integration/session.mjs';
import {MemoryStore} from '../bot/cloudflare/aqsa-executor/memory-store.mjs';
import {D1Store} from '../bot/cloudflare/aqsa-executor/d1-store.mjs';
import {sqliteD1} from './helpers/d1.mjs';
const origin='https://office.test';
let pinNow='test-pin';
const base=(over={})=>({origin,secret:'x'.repeat(40),store:new MemoryStore(),companies:['company-a','company-b'],
 resolvePin:async p=>p===pinNow?{userId:'harith',role:'owner',companyId:'company-a',secretFp:'fp:'+p}:null,currentFp:async()=> 'fp:'+pinNow,...over});
const req=(path,body,extra={})=>new Request(origin+path,{method:'POST',headers:{origin,'content-type':'application/json',...extra},body:JSON.stringify(body)});
const get=(cookie,extra={})=>new Request(origin+'/s',{headers:{cookie,...extra}});
async function signIn(a){const r=await a.login(req('/login',{pin:pinNow}));assert.equal(r.status,200);return {cookie:r.headers.get('set-cookie').split(';')[0],csrf:(await r.json()).csrf_token,raw:r.headers.get('set-cookie')};}
test('verified PIN session is signed HttpOnly; CSRF and Origin required; no step-up from login',async()=>{
 pinNow='test-pin';const a=createSessionAuth(base()),{cookie,csrf,raw}=await signIn(a);
 assert.match(raw,/HttpOnly/);assert.match(raw,/Secure/);assert.match(raw,/SameSite=Strict/);
 const session=await a.verify(req('/turn',{}, {cookie,'x-aqsa-csrf':csrf}),{mutation:true});
 assert.equal(session.companyId,'company-a');assert.equal(session.stepUpVerified,false);
 await assert.rejects(()=>a.verify(req('/turn',{}, {cookie}),{mutation:true}),{code:'CSRF_VERIFICATION_REQUIRED'});
 await assert.rejects(()=>a.verify(req('/turn',{}, {cookie,'x-aqsa-csrf':csrf,origin:'https://evil.test'}),{mutation:true}),{code:'ORIGIN_REQUIRED'});
 await assert.rejects(()=>a.verify(req('/turn',{}, {cookie,'x-aqsa-csrf':csrf,'sec-fetch-site':'cross-site'}),{mutation:true}),{code:'ORIGIN_REQUIRED'});
 assert.equal((await a.login(new Request(origin+'/login',{method:'POST',headers:{origin:'https://evil.test'},body:'{"pin":"test-pin"}'}))).status,403);
});
test('invalid, tampered, idle-expired and absolute-expired sessions fail closed',async()=>{
 pinNow='test-pin';let clock=1000;const a=createSessionAuth(base({now:()=>clock}));
 assert.equal((await a.login(req('/login',{pin:'bad'}))).status,401);
 const {cookie}=await signIn(a);
 await assert.rejects(()=>a.verify(get(cookie.replace('aqsa_session=','aqsa_session=bad'))),{code:'UNAUTHENTICATED'});
 clock+=IDLE_SECONDS+1;await assert.rejects(()=>a.verify(get(cookie)),{code:'UNAUTHENTICATED'});
 // sliding refresh keeps an active session alive, but never beyond the absolute limit
 clock=5000;const s=await signIn(a);let c=s.cookie;
 for(let t=5000;t<5000+ABSOLUTE_SECONDS-IDLE_SECONDS;t+=IDLE_SECONDS-60){clock=t;const r=await a.refresh(get(c));assert.equal(r.status,200);c=r.headers.get('set-cookie').split(';')[0];}
 clock=5000+ABSOLUTE_SECONDS;await assert.rejects(()=>a.refresh(get(c)),{code:'UNAUTHENTICATED'});
});
test('logout revokes the server session even if the cookie is replayed',async()=>{
 pinNow='test-pin';const a=createSessionAuth(base()),{cookie,csrf}=await signIn(a);
 const out=await a.logout(req('/logout',{}, {cookie,'x-aqsa-csrf':csrf}));assert.equal(out.status,200);assert.match(out.headers.get('set-cookie'),/Max-Age=0/);
 await assert.rejects(()=>a.verify(get(cookie)),{code:'UNAUTHENTICATED'});
});
test('rotating the office PIN invalidates existing sessions',async()=>{
 pinNow='old-pin';const a=createSessionAuth(base()),{cookie}=await signIn(a);
 await a.verify(get(cookie));pinNow='new-pin';
 await assert.rejects(()=>a.verify(get(cookie)),{code:'UNAUTHENTICATED'});
});
test('login lockout is an atomic D1 counter per IP and global',async()=>{
 pinNow='test-pin';const {db,adapter}=sqliteD1();const a=createSessionAuth(base({store:new D1Store(adapter)}));
 const bad=ip=>a.login(req('/login',{pin:'wrong'},{'cf-connecting-ip':ip}));
 const results=await Promise.all(Array.from({length:12},()=>bad('10.0.0.1')));
 assert.ok(results.every(r=>[401,429].includes(r.status)));
 assert.equal((await a.login(req('/login',{pin:'test-pin'},{'cf-connecting-ip':'10.0.0.1'}))).status,429,'locked IP cannot log in even with the right PIN');
 assert.equal((await a.login(req('/login',{pin:'test-pin'},{'cf-connecting-ip':'10.0.0.2'}))).status,200,'other IP unaffected');
 const rows=db.prepare('SELECT bucket,failures FROM aqsa_login_attempts').all();
 assert.ok(rows.every(r=>!/10\.0\.0/.test(r.bucket)),'IP stored only as a hash');
 db.close();
});
test('company switch is limited to configured companies and audited',async()=>{
 pinNow='test-pin';const store=new MemoryStore();const a=createSessionAuth(base({store})),{cookie,csrf}=await signIn(a);
 assert.equal((await a.switchCompany(req('/company',{company_id:'company-b'},{cookie,'x-aqsa-csrf':csrf}))).status,200);
 assert.equal((await a.verify(get(cookie))).companyId,'company-b');
 await assert.rejects(()=>a.switchCompany(req('/company',{company_id:'other'},{cookie,'x-aqsa-csrf':csrf})),{code:'COMPANY_NOT_ALLOWED'});
 assert.ok(store.audit.some(x=>x.type==='session_company'));
});
test('login stops oversized untrusted streamed bodies before buffering all bytes',async()=>{
 let pulled=0,cancelled=false;
 const stream=new ReadableStream({pull(c){pulled++;if(pulled>100)c.close();else c.enqueue(new Uint8Array(1024));},cancel(){cancelled=true;}});
 const r=await createSessionAuth(base()).login(new Request(origin+'/login',{method:'POST',headers:{origin},body:stream,duplex:'half'}));
 assert.equal(r.status,413);assert.equal(cancelled,true);assert.ok(pulled<10);
});
