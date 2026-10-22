import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {startDevelopmentServer} from '../scripts/aqsa-live-dev.mjs';

test('Suhail unified PWA assets exist and are served from the same origin',async()=>{
 const server=await startDevelopmentServer({port:0,mockLaptop:false});
 try {
   for(const [path,type,text] of [
     ['/suhail-app/','text/html','احچي ويا سُهيل'],
     ['/suhail-app/login.html','text/html','حسابين فقط'],
     ['/suhail-app/manifest.webmanifest','application/manifest+json','standalone'],
     ['/suhail-app/icon.svg','image/svg+xml','<svg'],
     ['/suhail-app/src/app.mjs','text/javascript','createApi'],
   ]){
     const response=await fetch(server.origin+path);
     assert.equal(response.status,200,path);
     assert.match(response.headers.get('content-type')||'',new RegExp(type.replace('+','\\+')));
     assert.ok((await response.text()).includes(text));
     assert.equal(response.headers.get('cache-control'),'no-store');
   }
 } finally {await server.close();}
});
test('Backend has two authenticated accounts and blocks anonymous access',async()=>{
 const server=await startDevelopmentServer({port:0,mockLaptop:false});
 try{
  const anonymous=await fetch(server.origin+'/api/aqsa/v1/session');
  assert.equal(anonymous.status,401);
  for(const [pin,role] of [['DEV-ONLY','owner'],['DEV-DIRECTOR','director']]){
    const login=await fetch(server.origin+'/api/aqsa/v1/session/login',{
      method:'POST',headers:{'Origin':server.origin,'Content-Type':'application/json'},body:JSON.stringify({pin})
    });
    assert.equal(login.status,200,role);
    const cookie=login.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie?.startsWith('aqsa_session='),role);
    const session=await fetch(server.origin+'/api/aqsa/v1/session',{headers:{Cookie:cookie}});
    assert.equal(session.status,200,role);
    assert.equal((await session.json()).role,role);
    const forbidden=await fetch(server.origin+'/api/aqsa/v1/approvals/not-real/decision',{
      method:'POST',headers:{'Origin':server.origin,'Content-Type':'application/json','Cookie':cookie},body:JSON.stringify({decision:'approve'})
    });
    assert.equal(forbidden.status,403,'Browser cannot bypass canonical approval channel');
  }
 } finally {await server.close();}
});
test('Unified app does not claim upload or printing and does not store credentials in browser',async()=>{
 const src=await readFile(new URL('../bot/cloudflare/suhail-app/src/app.mjs',import.meta.url),'utf8');
 assert.match(src,/الطباعة ما تصير بالصوت/);
 assert.doesNotMatch(src,/localStorage|sessionStorage|\/office\/cmd|\/office\/upload/);
 assert.doesNotMatch(src,/\.innerHTML\s*=|outerHTML\s*=|insertAdjacentHTML/);
 assert.match(src,/createApi\(\{useSessionCsrf:true\}\)/);
});
