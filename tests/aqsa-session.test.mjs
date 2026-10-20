import test from 'node:test';
import assert from 'node:assert/strict';
import {createSessionAuth} from '../bot/cloudflare/aqsa-integration/session.mjs';
const origin='https://office.test';
const opts={origin,secret:'x'.repeat(40),resolvePin:async p=>p==='test-pin'?{userId:'harith',role:'owner',companyId:'company-a'}:null};
const req=(path,body,extra={})=>new Request(origin+path,{method:'POST',headers:{origin,'content-type':'application/json',...extra},body:JSON.stringify(body)});
test('verified PIN session is signed HttpOnly; CSRF required; no step-up from login',async()=>{
 const a=createSessionAuth(opts),r=await a.login(req('/login',{pin:'test-pin'}));assert.equal(r.status,200);
 const cookie=r.headers.get('set-cookie');assert.match(cookie,/HttpOnly/);assert.match(cookie,/Secure/);assert.match(cookie,/SameSite=Strict/);
 const csrf=(await r.json()).csrf_token;
 const session=await a.verify(req('/turn',{}, {cookie,'x-aqsa-csrf':csrf}),{mutation:true});
 assert.equal(session.companyId,'company-a');assert.equal(session.stepUpVerified,false);
 await assert.rejects(()=>a.verify(req('/turn',{}, {cookie}),{mutation:true}),{code:'CSRF_VERIFICATION_REQUIRED'});
 await assert.rejects(()=>a.verify(req('/turn',{}, {cookie,'x-aqsa-csrf':csrf,origin:'https://evil.test'}),{mutation:true}),{code:'ORIGIN_REQUIRED'});
});
test('invalid, tampered and expired sessions fail closed',async()=>{
 let clock=1000;const a=createSessionAuth({...opts,now:()=>clock});
 assert.equal((await a.login(req('/login',{pin:'bad'}))).status,401);
 const r=await a.login(req('/login',{pin:'test-pin'}));const cookie=r.headers.get('set-cookie');
 await assert.rejects(()=>a.verify(new Request(origin,{headers:{cookie:cookie.replace('aqsa_session=','aqsa_session=bad')}})),{code:'UNAUTHENTICATED'});
 clock+=1000;await assert.rejects(()=>a.verify(new Request(origin,{headers:{cookie}})),{code:'UNAUTHENTICATED'});
});
test('login stops oversized untrusted streamed bodies before buffering all bytes',async()=>{
 let pulled=0,cancelled=false;
 const stream=new ReadableStream({pull(c){pulled++;if(pulled>100)c.close();else c.enqueue(new Uint8Array(1024));},cancel(){cancelled=true;}});
 const r=await createSessionAuth(opts).login(new Request(origin+'/login',{method:'POST',headers:{origin},body:stream,duplex:'half'}));
 assert.equal(r.status,413);assert.equal(cancelled,true);assert.ok(pulled<10);
});
