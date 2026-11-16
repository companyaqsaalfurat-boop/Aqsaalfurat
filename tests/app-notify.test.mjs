// TG-0/1/2/5: notifyEvent (in-app + the unchanged Telegram send), the bell API, and the print core shared by Telegram and the app.
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../bot/single/worker.js';
import {notifyEvent,recordEvent,addNotifySink,NOTIFY_KINDS} from '../bot/cloudflare/aqsa-integration/app-notify.mjs';
import {sqliteD1,MemoryKV} from './helpers/d1.mjs';
import {memoryDecisionGate} from './helpers/gate.mjs';
const ORIGIN='https://office.test',OWNER_ID='111',REQ_CHAT='222';

function setup({notify='1',extra={}}={}){
 const {db,adapter}=sqliteD1();
 const kv=new MemoryKV({});
 const env={AQSA_LIVE_ENABLED:'1',AQSA_LIVE_DB:adapter,OFFICE_KV:kv,AQSA_SESSION_SECRET:'s'.repeat(48),AQSA_COMPANY_ID:'aqsa-alfurat',
  AQSA_LIVE_ORIGIN:ORIGIN,OFFICE_PIN:'owner-pin-test',MANAGER_PIN:'manager-pin-test',AQSA_APP_V3_ENABLED:'1',
  TG_TOKEN:'tok',TG_SECRET:'sec',OWNER_ID,LEGACY_KV_QUEUE_ENABLED:'true',...(notify?{AQSA_APP_NOTIFY:notify}:{}),...extra};
 env.AQSA_DECISION_GATE=memoryDecisionGate(env);
 const sent=[],answers=[];
 const realFetch=globalThis.fetch;
 globalThis.fetch=async(url,init)=>{
  if(String(url).startsWith('https://api.telegram.org/')){
   const method=String(url).split('/').pop(),body=JSON.parse(init.body);
   (method==='answerCallbackQuery'?answers:sent).push({method,...body});
   return new Response('{"ok":true}',{status:200});
  }
  return realFetch(url,init);
 };
 const ctx={waitUntil(){}};
 const call=(path,opts={})=>worker.fetch(new Request(ORIGIN+path,opts),env,ctx);
 const login=async pin=>{const r=await call('/api/aqsa/v1/session/login',{method:'POST',headers:{origin:ORIGIN,'content-type':'application/json'},body:JSON.stringify({pin})});
  assert.equal(r.status,200);return {cookie:r.headers.get('set-cookie').split(';')[0],csrf:(await r.json()).csrf_token};};
 const get=(s,path)=>call(path,{headers:s?{cookie:s.cookie}:{}});
 const post=(s,path,body={},{csrf=s?.csrf,origin=ORIGIN}={})=>call(path,{method:'POST',headers:{...(origin?{origin}:{}),...(s?{cookie:s.cookie}:{}),...(csrf?{'x-aqsa-csrf':csrf}:{}),'content-type':'application/json'},body:JSON.stringify(body)});
 // The laptop finished building a package (same call the laptop agent makes).
 const done=async(print='G:\\أرشيف\\حزمة\\عطاء.pdf',chat=REQ_CHAT)=>{
  const r=await call('/office/done',{method:'POST',headers:{'X-Office-Pin':'owner-pin-test','content-type':'application/json'},body:JSON.stringify({text:'تم بناء الحزمة',print,chat})});
  assert.equal(r.status,200);
  const tk=JSON.parse(sent.at(-1).reply_markup.inline_keyboard[0][0].callback_data.slice(5)===''?'null':'"'+sent.at(-1).reply_markup.inline_keyboard[0][0].callback_data.slice(5)+'"');
  return tk;
 };
 const tgPress=async(tk,from=OWNER_ID)=>{
  const r=await call('/',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':'sec'},body:JSON.stringify({update_id:1,callback_query:{id:'cb'+Math.random(),data:'pcpr:'+tk,from:{id:Number(from)}}})});
  assert.equal(r.status,200);return answers.at(-1).text;
 };
 const queue=async()=>JSON.parse((await kv.get('queue'))||'[]');
 return {db,kv,env,sent,answers,login,get,post,done,tgPress,queue,call,done_(){globalThis.fetch=realFetch;db.close();}};
}

test('notifyEvent: records in-app AND still runs the Telegram thunk; dedupes by key',async()=>{
 const env={AQSA_APP_NOTIFY:'1',OFFICE_KV:new MemoryKV({}),AQSA_COMPANY_ID:'c1'};
 let tg=0;
 const ev={kind:'tender_new',audience:'both',key:'itp:T1:1',title:'مناقصة جديدة',body:'تفاصيل',link:'#/tender/T1'};
 const a=await notifyEvent(env,ev,{telegram:async()=>{tg++;return true;}});
 assert.equal(a.telegram,true);assert.equal(tg,1);assert.equal(a.item.link,'#/tender/T1');
 const b=await notifyEvent(env,ev,{telegram:async()=>{tg++;return true;}});
 assert.equal(b.item,null);assert.equal(tg,2); // Telegram unchanged (still sent), in-app not duplicated
 assert.equal(JSON.parse(await env.OFFICE_KV.get('appn:v1:owner:c1')).length,1);
});
test('notifyEvent: flag off records nothing but Telegram runs exactly as before',async()=>{
 const env={OFFICE_KV:new MemoryKV({})};let tg=0;
 const r=await notifyEvent(env,{kind:'tender_new',audience:'both',title:'x'},{telegram:async()=>{tg++;return 'r';}});
 assert.equal(r.telegram,'r');assert.equal(tg,1);assert.equal(r.item,null);assert.deepEqual([...env.OFFICE_KV.map.keys()],[]);
});
test('audience: admin kinds and owner audience never reach the manager list; manager|both reach both',async()=>{
 const env={AQSA_APP_NOTIFY:'1',OFFICE_KV:new MemoryKV({}),AQSA_COMPANY_ID:'c1'};
 await recordEvent(env,{kind:'laptop_offline',audience:'both',title:'انقطع'}); // admin kind: coerced to owner
 await recordEvent(env,{kind:'decision_made',audience:'owner',title:'قرار'});
 await recordEvent(env,{kind:'study_ready',audience:'manager',title:'دراسة'});
 await recordEvent(env,{kind:'daily_brief',audience:'both',title:'نشرة'});
 const own=JSON.parse(await env.OFFICE_KV.get('appn:v1:owner:c1')).map(x=>x.kind).sort();
 const mgr=JSON.parse(await env.OFFICE_KV.get('appn:v1:manager:c1')).map(x=>x.kind).sort();
 assert.deepEqual(own,['daily_brief','decision_made','laptop_offline','study_ready']);
 assert.deepEqual(mgr,['daily_brief','study_ready']);
 assert.equal(await recordEvent(env,{kind:'made_up',title:'x'}),null);
 assert.ok(Object.entries(NOTIFY_KINDS).filter(([,v])=>v.admin).length>=5);
});
test('company scoped lists + sink hook receives stored items',async()=>{
 const env={AQSA_APP_NOTIFY:'1',OFFICE_KV:new MemoryKV({}),AQSA_COMPANY_ID:'c1'};
 const seen=[];const off=addNotifySink((e,item,{scopes})=>{seen.push([item.kind,scopes.join()]);});
 addNotifySink(()=>{throw new Error('boom');}); // a broken sink never breaks notifyEvent
 await recordEvent(env,{kind:'tender_new',audience:'both',title:'a',company:'c2'});
 off();
 assert.ok(env.OFFICE_KV.map.has('appn:v1:owner:c2'));assert.ok(!env.OFFICE_KV.map.has('appn:v1:owner:c1'));
 assert.deepEqual(seen,[['tender_new','owner,manager']]);
});

test('flag off: bell + print routes 404, laptop record unchanged, home stays telegram_only, Telegram unchanged',async t=>{
 const k=setup({notify:''});t.after(()=>k.done_());
 const s=await k.login('manager-pin-test');
 assert.equal((await k.get(s,'/api/aqsa/v1/app/notifications')).status,404);
 assert.equal((await k.get(s,'/api/aqsa/v1/app/print-ready')).status,404);
 const tk=await k.done();
 assert.deepEqual(JSON.parse(await k.kv.get('pp:'+tk)),{path:'G:\\أرشيف\\حزمة\\عطاء.pdf',chats:[OWNER_ID,REQ_CHAT]});
 assert.equal(k.sent.length,2);assert.match(k.sent[0].text,/^💻 تم بناء/);assert.match(k.sent[1].text,/^💻 اللابتوب\nتم بناء/);
 assert.equal([...k.kv.map.keys()].filter(x=>x.startsWith('appn:')||x==='pp:idx').length,0);
 const home=await (await k.get(s,'/api/aqsa/v1/app/home')).json();
 assert.equal(home.sections.print_waiting.reason,'telegram_only');
 // Telegram button keeps the old behaviour: every press re-sends
 assert.equal(await k.tgPress(tk),'🖨️ انرسل للطابعة');assert.equal(await k.tgPress(tk),'🖨️ انرسل للطابعة');
 assert.equal((await k.queue()).length,2);
});

test('flag on: office/done writes the bell event (print_ready) and still sends both Telegram messages',async t=>{
 const k=setup();t.after(()=>k.done_());
 const tk=await k.done();
 assert.equal(k.sent.length,2);assert.ok(k.sent.every(m=>m.reply_markup.inline_keyboard[0][0].callback_data==='pcpr:'+tk));
 const m=await k.login('manager-pin-test'),o=await k.login('owner-pin-test');
 const ml=await (await k.get(m,'/api/aqsa/v1/app/notifications')).json();
 assert.equal(ml.unread,1);assert.equal(ml.items[0].kind,'print_ready');assert.equal(ml.items[0].link,'#/');
 assert.equal((await (await k.get(o,'/api/aqsa/v1/app/notifications')).json()).unread,1);
});

test('bell API: unread count, mark read per user, mark all, CSRF/Origin/session required',async t=>{
 const k=setup();t.after(()=>k.done_());
 await k.done();await k.done('G:\\b.pdf');
 const m=await k.login('manager-pin-test'),o=await k.login('owner-pin-test');
 const list=await (await k.get(m,'/api/aqsa/v1/app/notifications')).json();
 assert.equal(list.unread,2);
 assert.equal((await (await k.get(m,'/api/aqsa/v1/app/notifications?summary=1')).json()).unread,2);
 assert.equal((await k.get(null,'/api/aqsa/v1/app/notifications')).status,401);
 const R='/api/aqsa/v1/app/notifications/read';
 assert.equal((await k.post(null,R,{all:true})).status,401);
 assert.equal((await k.post(m,R,{all:true},{csrf:null})).status,403);
 assert.equal((await k.post(m,R,{all:true},{csrf:'bad'})).status,403);
 assert.equal((await k.post(m,R,{all:true},{origin:'https://evil.test'})).status,403);
 const one=await (await k.post(m,R,{ids:[list.items[0].id]})).json();assert.equal(one.unread,1);
 assert.equal((await (await k.get(o,'/api/aqsa/v1/app/notifications?summary=1')).json()).unread,2); // per user
 assert.equal((await (await k.post(m,R,{all:true})).json()).unread,0);
 assert.equal((await k.post(m,R,{})).status,400);
});

test('print: the app press and the Telegram press are ONE core (same queue effect, second gets already-handled)',async t=>{
 const k=setup();t.after(()=>k.done_());
 const o=await k.login('owner-pin-test');
 // A) app first
 const a=await k.done('G:\\a.pdf',OWNER_ID);
 const home=await (await k.get(o,'/api/aqsa/v1/app/home')).json();
 assert.equal(home.sections.print_waiting.available,true);assert.equal(home.sections.print_waiting.items[0].token,a);assert.equal(home.sections.print_waiting.items[0].title,'a.pdf');
 const r=await k.post(o,'/api/aqsa/v1/app/print-ready/'+a+'/print');
 assert.equal(r.status,200);const rj=await r.json();assert.match(rj.message,/ويندوز/); // never claims it printed
 const q1=await k.queue();assert.equal(q1.length,1);assert.equal(q1[0].cmd,'printpath');assert.equal(q1[0].path,'G:\\a.pdf');
 assert.equal(await k.tgPress(a),'انعالجت قبل');assert.equal((await k.queue()).length,1);
 assert.equal((await k.post(o,'/api/aqsa/v1/app/print-ready/'+a+'/print')).status,409);
 // B) Telegram first, same payload shape in the queue
 const b=await k.done('G:\\a.pdf',OWNER_ID);
 assert.equal(await k.tgPress(b),'🖨️ انرسل للطابعة');
 const q2=await k.queue();assert.equal(q2.length,2);assert.deepEqual({...q2[1],id:0},{...q1[0],id:0});
 assert.equal((await k.post(o,'/api/aqsa/v1/app/print-ready/'+b+'/print')).status,409);assert.equal((await k.queue()).length,2);
 const left=await (await k.get(o,'/api/aqsa/v1/app/print-ready')).json();assert.deepEqual(left.items,[]);
});

test('print: return for rework tells the owner, blocks printing from both channels',async t=>{
 const k=setup();t.after(()=>k.done_());
 const o=await k.login('owner-pin-test');const tk=await k.done('G:\\r.pdf',OWNER_ID);
 const before=k.sent.length;
 const r=await k.post(o,'/api/aqsa/v1/app/print-ready/'+tk+'/return',{note:'غيّر التاريخ'});
 assert.equal(r.status,200);
 assert.match(k.sent.at(-1).text,/رجّع حزمة للتعديل: r\.pdf\nالملاحظة: غيّر التاريخ/);assert.equal(k.sent.length,before+1);
 assert.equal(await k.tgPress(tk),'انعالجت قبل');assert.equal((await k.queue()).length,0);
 assert.equal((await k.post(o,'/api/aqsa/v1/app/print-ready/'+tk+'/print')).status,409);
 const ol=await (await k.get(o,'/api/aqsa/v1/app/notifications')).json();assert.ok(ol.items.some(i=>i.kind==='print_returned'));
});

test('print permissions: director sees/acts only with full-operator flag; CSRF required; bad token 404',async t=>{
 const k=setup();t.after(()=>k.done_());
 const m=await k.login('manager-pin-test');const tk=await k.done('G:\\m.pdf',REQ_CHAT);
 assert.deepEqual((await (await k.get(m,'/api/aqsa/v1/app/print-ready')).json()).items,[]);
 assert.equal((await k.post(m,'/api/aqsa/v1/app/print-ready/'+tk+'/print')).status,403);
 assert.equal((await k.queue()).length,0);
 const k2=setup({extra:{SUHAIL_DIRECTOR_FULL:'1'}});t.after(()=>k2.done_());
 const m2=await k2.login('manager-pin-test');const tk2=await k2.done('G:\\m.pdf',REQ_CHAT);
 assert.equal((await (await k2.get(m2,'/api/aqsa/v1/app/print-ready')).json()).items.length,1);
 assert.equal((await k2.post(m2,'/api/aqsa/v1/app/print-ready/'+tk2+'/print',{},{csrf:null})).status,403);
 assert.equal((await k2.post(m2,'/api/aqsa/v1/app/print-ready/'+tk2+'/print')).status,200);
 assert.equal((await k2.post(m2,'/api/aqsa/v1/app/print-ready/nosuchtoken1/print')).status,404);
 assert.equal((await k2.queue()).length,1);
});

test('print: a failed send leaves the package waiting (nothing claimed)',async t=>{
 const k=setup({extra:{LEGACY_KV_QUEUE_ENABLED:'',AQSA_LIVE_ENABLED:'1'}});t.after(()=>k.done_());
 const o=await k.login('owner-pin-test');const tk=await k.done('G:\\f.pdf',OWNER_ID);
 const r=await k.post(o,'/api/aqsa/v1/app/print-ready/'+tk+'/print');
 assert.equal(r.status,502);
 assert.equal(JSON.parse(await k.kv.get('pp:'+tk)).status,'waiting');
});

import {makeStudyPersister} from '../bot/cloudflare/aqsa-integration/app-v3.mjs';
test('TG-5: new tenders → bell + the same Telegram alert; first sync only baselines; brief dedupes',async t=>{
 const k=setup({extra:{ITP_ALERTS_MANAGER:'0'}});t.after(()=>k.done_());
 let rows=[];
 const prev=globalThis.fetch;
 globalThis.fetch=async(u,i)=>String(u).includes('api.itp.iq')?new Response(JSON.stringify({data:rows}),{status:200}):prev(u,i);
 t.after(()=>{globalThis.fetch=prev;});
 const T=(id,title)=>({tenderId:id,title,status:'Published',closeDate:'2099-12-01T10:00:00Z',publishDate:'2026-11-10T10:00:00Z',organization:{name:'جهة'},estimatedCost:'1000'});
 const cron=async()=>{await k.kv.put('itp:at','0');const ps=[];await worker.scheduled({},k.env,{waitUntil:p=>ps.push(p)});await Promise.all(ps);};
 rows=[T('A1','مشروع كركوك الأول')];await cron();
 const m=await k.login('manager-pin-test');
 assert.equal((await (await k.get(m,'/api/aqsa/v1/app/notifications?summary=1')).json()).unread,0); // baseline: nothing new
 rows=[T('A1','مشروع كركوك الأول'),T('B2','مشروع كركوك الثاني')];await cron();
 const l=await (await k.get(m,'/api/aqsa/v1/app/notifications')).json();
 const n=l.items.find(i=>i.kind==='tender_new');
 assert.ok(n);assert.equal(n.link,'#/tender/B2');assert.match(n.body,/الثاني/);
 assert.ok(k.sent.some(x=>/مناقصات جديدة بالمنصة \(1\)/.test(x.text))); // Telegram unchanged
 await cron(); // same tenders again: no duplicate bell item
 assert.equal((await (await k.get(m,'/api/aqsa/v1/app/notifications')).json()).items.filter(i=>i.kind==='tender_new').length,1);
});
test('manager decision → owner bell event + the same Telegram message',async t=>{
 const k=setup();t.after(()=>k.done_());
 await k.kv.put('itp',JSON.stringify({at:Date.now(),items:[{id:'T100',title:'مناقصة',entity:'جهة',gov:'كركوك',close:'2099-03-01 12:00'}]}));
 const m=await k.login('manager-pin-test'),o=await k.login('owner-pin-test');
 const r=await k.post(m,'/api/aqsa/v1/app/decision',{tender_id:'T100',decision:'skip',title:'مناقصة',note:'بعيدة'});
 assert.equal(r.status,200);
 assert.ok(k.sent.some(x=>/المدير قرر: .*\nمناقصة\nبعيدة/.test(x.text)));
 const ol=await (await k.get(o,'/api/aqsa/v1/app/notifications')).json();
 assert.ok(ol.items.some(i=>i.kind==='decision_made'&&i.link==='#/tender/T100'));
 assert.ok(!(await (await k.get(m,'/api/aqsa/v1/app/notifications')).json()).items.some(i=>i.kind==='decision_made')); // owner-only
});
test('study ready: persister hands the notifier a stable key + tender id',async()=>{
 const kv=new MemoryKV({});let args=null;const list=[];
 const p=makeStudyPersister({kv,jobs:{get:async()=>list,save:async l=>{list.splice(0,list.length,...l);}},notifyManager:async(text,ev)=>{args=[text,ev];}});
 const r=await p({requestId:'req-1',tenderId:'T9',companyId:'c1',study:{study_text:'x'.repeat(40),tender:{title:'عنوان'}}});
 assert.equal(r.persisted,true);assert.equal(args[1].tenderId,'T9');assert.equal(args[1].key,'study:c1:T9:req-1');assert.equal(args[1].title,'عنوان');
});
