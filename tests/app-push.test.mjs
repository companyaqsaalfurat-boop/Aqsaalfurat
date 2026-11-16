// TG-4 (Web Push tickle) + TG-3 (laptop approvals in the app). Flags off = no behaviour change.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import worker from '../bot/single/worker.js';
import {sqliteD1,MemoryKV} from './helpers/d1.mjs';
import {sendPushTickle,loadVapid,vapidAuthorization,validPushEndpoint,PUSH_MAX_PER_USER} from '../bot/cloudflare/aqsa-integration/app-push.mjs';
const ORIGIN='https://office.test';
const FCM='https://fcm.googleapis.com/fcm/send/';
const unb64u=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));

function setup(extra={}){
 const {db,adapter}=sqliteD1(),kv=new MemoryKV();
 const env={AQSA_LIVE_ENABLED:'1',AQSA_LIVE_DB:adapter,OFFICE_KV:kv,AQSA_SESSION_SECRET:'s'.repeat(48),AQSA_COMPANY_ID:'aqsa-alfurat',AQSA_LIVE_ORIGIN:ORIGIN,
  OFFICE_PIN:'owner-pin-test',MANAGER_PIN:'manager-pin-test',AQSA_APP_V3_ENABLED:'1',AQSA_DEVICE_ID:'office-laptop',
  AQSA_DEVICE_SECRET:'device-secret-for-tests-only-0123456789abcdef',AQSA_DEVICE_OPS:'device_status,printer_list,laptop_command',
  PC_KEY:'pc-key-test',TG_SECRET:'tg-secret',TG_TOKEN:'tok',OWNER_ID:'111',GAS_URL:'https://gas.test/exec',...extra};
 const realFetch=globalThis.fetch;globalThis.fetch=async()=>new Response('{"ok":true}');
 const call=(path,opts={})=>worker.fetch(new Request(ORIGIN+path,opts),env,{waitUntil(){}});
 const login=async pin=>{const r=await call('/api/aqsa/v1/session/login',{method:'POST',headers:{origin:ORIGIN,'content-type':'application/json'},body:JSON.stringify({pin})});
  assert.equal(r.status,200);return {cookie:r.headers.get('set-cookie').split(';')[0],csrf:(await r.json()).csrf_token};};
 const get=(s,p)=>call('/api/aqsa/v1/app/'+p,{headers:s?{cookie:s.cookie}:{}});
 const post=(s,p,body,{csrf=s?.csrf}={})=>call('/api/aqsa/v1/app/'+p,{method:'POST',headers:{origin:ORIGIN,...(s?{cookie:s.cookie}:{}),...(csrf?{'x-aqsa-csrf':csrf}:{}),'content-type':'application/json'},body:JSON.stringify(body)});
 const tgPress=data=>call('/',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':'tg-secret','content-type':'application/json'},
  body:JSON.stringify({update_id:1,callback_query:{id:'cb1',from:{id:111},data,message:{chat:{id:111},message_id:5,text:'طلب'}}})});
 const pc=async(op,args={})=>(await call('/pc/cmd',{method:'POST',headers:{'X-PC-Key':'pc-key-test','content-type':'application/json'},body:JSON.stringify({op,args})})).json();
 return {db,kv,env,call,login,get,post,tgPress,pc,done(){globalThis.fetch=realFetch;db.close();}};
}

test('VAPID: key generated once, private JWK never leaves the server, JWT verifies with the public key',async()=>{
 const kv=new MemoryKV(),env={OFFICE_KV:kv};
 const v=await loadVapid(env),again=await loadVapid(env);
 assert.equal(v.publicKey,again.publicKey,'generated once on first use');
 const pub=unb64u(v.publicKey);assert.equal(pub.length,65);assert.equal(pub[0],4);
 assert.ok(JSON.parse(await kv.get('push:vapid')).jwk.d,'private part is stored in KV only');
 const h=await vapidAuthorization(v,FCM+'abc',1_700_000_000_000);
 const m=/^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(h);assert.ok(m);assert.equal(m[4],v.publicKey);
 const claims=JSON.parse(new TextDecoder().decode(unb64u(m[2])));
 assert.equal(claims.aud,'https://fcm.googleapis.com');assert.equal(claims.sub.split(':')[0],'mailto');assert.ok(claims.sub.endsWith('aqsaalfurat.com'));
 assert.equal(claims.exp,1_700_000_000+12*3600);assert.deepEqual(JSON.parse(new TextDecoder().decode(unb64u(m[1]))),{typ:'JWT',alg:'ES256'});
 const pk=await crypto.subtle.importKey('raw',pub,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
 assert.equal(await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},pk,unb64u(m[3]),new TextEncoder().encode(m[1]+'.'+m[2])),true);
});

test('endpoint validation: https + known push services only',()=>{
 for(const ok of [FCM+'x','https://updates.push.services.mozilla.com/wpush/v2/x','https://web.push.apple.com/x','https://wns2-par02p.notify.windows.com/?token=1'])assert.ok(validPushEndpoint(ok),ok);
 const withUser=new URL('https://fcm.googleapis.com/x');withUser.username='u';withUser.password='p';
 for(const bad of ['http://fcm.googleapis.com/x','https://evil.example/x','https://fcm.googleapis.com.evil.example/x','https://notify.windows.com.evil.io/x',withUser.toString(),'https://fcm.googleapis.com:8443/x','javascript:alert(1)',42,null,'https://fcm.googleapis.com/'+'a'.repeat(2100)])
  assert.equal(validPushEndpoint(bad),null,String(bad).slice(0,40));
});

test('tickle: empty signed POST with TTL/Urgency/Authorization; 410 and 404 drop the subscription; flag off sends nothing',async()=>{
 const kv=new MemoryKV(),env={OFFICE_KV:kv,AQSA_APP_PUSH:'1'};
 await kv.put('push:subs:owner',JSON.stringify([{uid:'u1',endpoint:FCM+'ok',at:1},{uid:'u1',endpoint:FCM+'gone',at:2},{uid:'u2',endpoint:FCM+'nf',at:3}]));
 await kv.put('push:subs:director',JSON.stringify([{uid:'m1',endpoint:'https://web.push.apple.com/m',at:1}]));
 const calls=[];
 const fetchImpl=async(u,o)=>{calls.push({u,o});return new Response(null,{status:u.endsWith('gone')?410:u.endsWith('nf')?404:201});};
 const r=await sendPushTickle(env,{audience:'owner',latest:{title:'أقصى الفرات',body:'موافقة جديدة',link:'#/tools'}},{fetchImpl});
 assert.deepEqual(r,{sent:1,removed:2,failed:0});
 assert.equal(calls.length,3);assert.ok(!calls.some(c=>c.u.includes('apple')),'owner audience never touches the manager devices');
 const c=calls.find(x=>x.u.endsWith('ok'));
 assert.equal(c.o.method,'POST');assert.equal(c.o.body,undefined,'data-less');assert.equal(c.o.headers.TTL,'3600');assert.equal(c.o.headers.Urgency,'high');
 assert.match(c.o.headers.Authorization,/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]{80,}$/);
 assert.deepEqual(JSON.parse(await kv.get('push:subs:owner')).map(s=>s.endpoint),[FCM+'ok']);
 assert.equal(JSON.parse(await kv.get('push:latest:owner')).body,'موافقة جديدة');
 const n=calls.length;
 assert.equal((await sendPushTickle({OFFICE_KV:kv},{audience:'both'},{fetchImpl})).skipped,true);assert.equal(calls.length,n);
 await sendPushTickle(env,{audience:'both',userIds:['m1']},{fetchImpl});assert.equal(calls.length,n+1,'userIds narrows the audience');
 assert.deepEqual(await sendPushTickle(env,{audience:'x'},{fetchImpl}),{sent:0,removed:0,failed:0,skipped:true});
});

test('service worker: push shows the fetched text (generic on failure) and click opens /app/ at the link',()=>{
 const sw=readFileSync(new URL('../bot/cloudflare/app/sw.mjs',import.meta.url),'utf8');
 assert.match(sw,/addEventListener\('push'/);assert.match(sw,/\/api\/aqsa\/v1\/app\/push\/latest/);assert.match(sw,/credentials:'same-origin'/);
 assert.match(sw,/عندك إشعار جديد/);assert.match(sw,/showNotification/);assert.match(sw,/addEventListener\('notificationclick'/);
 assert.match(sw,/openWindow/);assert.match(sw,/\/app\/'\+link/);
 assert.doesNotMatch(readFileSync(new URL('../bot/cloudflare/app/src/push.mjs',import.meta.url),'utf8'),/innerHTML|style=/);
});

test('push API: key (public only), subscribe validation, cap of 5 per user, unsubscribe, owner-only test, CSRF',async t=>{
 const k=setup({AQSA_APP_PUSH:'1'});t.after(()=>k.done());
 const o=await k.login('owner-pin-test'),m=await k.login('manager-pin-test');
 assert.equal((await k.get(null,'push/key')).status,401);
 const key=await (await k.get(o,'push/key')).json();assert.equal(key.ok,true);assert.equal(Object.keys(key).sort().join(),'key,ok');
 assert.equal(unb64u(key.key).length,65);assert.ok(!JSON.stringify(key).includes('"d"'));
 assert.equal((await k.post(o,'push/subscribe',{endpoint:FCM+'1'},{csrf:'bad'})).status,403);
 assert.equal((await k.post(o,'push/subscribe',{endpoint:'https://evil.example/x'})).status,400);
 for(let i=1;i<=7;i++)assert.equal((await k.post(o,'push/subscribe',{endpoint:FCM+i})).status,200);
 const owner=JSON.parse(await k.kv.get('push:subs:owner'));
 assert.equal(owner.length,PUSH_MAX_PER_USER);assert.deepEqual(owner.map(s=>s.endpoint).sort(),[3,4,5,6,7].map(i=>FCM+i));
 assert.equal((await k.post(m,'push/subscribe',{endpoint:FCM+'m'})).status,200);
 assert.equal(JSON.parse(await k.kv.get('push:subs:director')).length,1);assert.equal(JSON.parse(await k.kv.get('push:subs:owner')).length,5);
 assert.equal((await k.post(o,'push/unsubscribe',{endpoint:FCM+'7'})).status,200);assert.equal(JSON.parse(await k.kv.get('push:subs:owner')).length,4);
 const latest=await (await k.get(m,'push/latest')).json();assert.equal(latest.body,'عندك إشعار جديد');
 assert.equal((await k.post(m,'push/test',{})).status,403,'test button is owner only');
 const sent=[];globalThis.fetch=async(u,op)=>{sent.push({u:String(u),op});return new Response(null,{status:201});};
 const tr=await (await k.post(o,'push/test',{})).json();assert.equal(tr.sent,4);assert.ok(sent.every(x=>x.u.startsWith(FCM)),'only the owner devices');
 assert.equal((await (await k.get(o,'push/latest')).json()).body,'تجربة الإشعار: شغّال');
 assert.equal((await (await k.get(m,'push/latest')).json()).body,'عندك إشعار جديد','manager text is separate from the owner');
});

test('flags off: push and approvals routes are 404 and nothing is stored',async t=>{
 const k=setup();t.after(()=>k.done());
 const o=await k.login('owner-pin-test');
 for(const p of ['push/key','push/latest','approvals'])assert.equal((await k.get(o,p)).status,404,p);
 assert.equal((await k.post(o,'push/subscribe',{endpoint:FCM+'1'})).status,404);
 assert.equal((await k.post(o,'approvals/decide',{id:'apr-x',decision:'approve'})).status,404);
 assert.equal(await k.kv.get('push:vapid'),null);assert.equal(await k.kv.get('push:subs:owner'),null);
});

const sensitive=async k=>{
 const sent=await k.pc('screenshot');assert.equal(sent.awaiting_approval,true);
 const [a]=JSON.parse(await k.kv.get('ap:list'));return a;
};
test('TG-3: owner lists and approves from the app with the same core as Telegram; manager rejected; no replay',async t=>{
 const k=setup({AQSA_APP_LAPTOP_APPROVALS:'1'});t.after(()=>k.done());
 const o=await k.login('owner-pin-test'),m=await k.login('manager-pin-test');
 const a=await sensitive(k);
 assert.equal((await k.get(m,'approvals')).status,403);
 assert.equal((await k.post(m,'approvals/decide',{id:a.id,decision:'approve'})).status,403);
 const list=await (await k.get(o,'approvals')).json();
 assert.equal(list.approvals[0].id,a.id);assert.equal(list.approvals[0].op,'screenshot');assert.equal(list.step_up_required,false);
 assert.equal((await k.post(o,'approvals/decide',{id:a.id,decision:'approve'},{csrf:'bad'})).status,403);
 assert.equal((await k.post(o,'approvals/decide',{id:'nope',decision:'approve'})).status,400);
 const r=await k.post(o,'approvals/decide',{id:a.id,decision:'approve'});
 assert.equal(r.status,200);const rj=await r.json();assert.equal(rj.state,'queued');assert.equal(rj.sent,true);
 assert.deepEqual(JSON.parse(await k.kv.get('ap:list')),[],'dropped from the pending list exactly like the Telegram flow');
 assert.match(JSON.parse(await k.kv.get('feed'))[0].x,/^✅ وافقت/);
 assert.equal((await k.post(o,'approvals/decide',{id:a.id,decision:'approve'})).status,409,'already handled: no second run');
 const tg=await k.tgPress('lvok:'+a.id);assert.equal(tg.status,200); // Telegram on an approval already decided in the app: same core, no second run
});
test('TG-3: reject goes through the same core; Telegram then sees APPROVAL_REPLAY (409 in the app)',async t=>{
 const k=setup({AQSA_APP_LAPTOP_APPROVALS:'1'});t.after(()=>k.done());
 const o=await k.login('owner-pin-test');
 const a=await sensitive(k);
 await k.tgPress('lvno:'+a.id);
 const again=await k.post(o,'approvals/decide',{id:a.id,decision:'approve'});
 assert.equal(again.status,409);assert.equal((await again.json()).error,'APPROVAL_REPLAY');
 const b=await sensitive(k);
 const r=await k.post(o,'approvals/decide',{id:b.id,decision:'reject'});
 assert.equal(r.status,200);assert.equal((await r.json()).sent,false);assert.match(JSON.parse(await k.kv.get('feed'))[0].x,/^❌ رفضت/);
});
test('TG-3: with AQSA_STEP_UP_ENABLED the owner needs a fresh PIN; the command stays pending',async t=>{
 const k=setup({AQSA_APP_LAPTOP_APPROVALS:'1',AQSA_STEP_UP_ENABLED:'1'});t.after(()=>k.done());
 const o=await k.login('owner-pin-test');
 const a=await sensitive(k);
 assert.equal((await (await k.get(o,'approvals')).json()).step_up_required,true);
 const r=await k.post(o,'approvals/decide',{id:a.id,decision:'approve'});
 assert.equal(r.status,403);assert.equal((await r.json()).error,'STEP_UP_REQUIRED');
 assert.equal(JSON.parse(await k.kv.get('ap:list')).length,1,'nothing executed');
});
