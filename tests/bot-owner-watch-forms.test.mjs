// بطاقة D 3.6 + 3.7 + 3.8 + 3.9: أوامر صاحب البوت والمكتب، المراقبين، الاعتذار والوصل، والنشرة الصباحية.
import test from 'node:test';
import assert from 'node:assert/strict';
import {botHarness,OWNER,MANAGER,STAFF,WATCHER} from './helpers/bot-fakes.mjs';
import {botCron} from '../bot/cloudflare/aqsa-bot/index.mjs';

test('owner commands change bot:cfg; others cannot use them',async t=>{
 const k=await botHarness();t.after(()=>k.done());
 await k.text(STAFF,'/add 555');
 assert.match(k.last(STAFF).text,/اختار من القائمة/);
 await k.text(OWNER,'/add 555');
 assert.match(k.last(OWNER).text,/انضاف الموظف <code>555<\/code>/);assert.match(k.last('555').text,/صار عندك وصول/);
 await k.text('555','/start');assert.match(k.last('555').text,/شنو تحتاج/);
 await k.text(OWNER,'/watch 555');await k.text(OWNER,'/manager 666');
 assert.match(k.last('666').text,/صرت مدير/);
 let cfg=JSON.parse(await k.kv.get('bot:cfg'));
 assert.deepEqual(cfg,{allowed:[STAFF,'555'],manager:'666',watch:[WATCHER,'555']});
 await k.text(OWNER,'/remove 555');
 cfg=JSON.parse(await k.kv.get('bot:cfg'));
 assert.deepEqual(cfg.allowed,[STAFF]);assert.deepEqual(cfg.watch,[WATCHER]);
 await k.text(OWNER,'/remove 666');assert.match(k.last(OWNER).text,/هذا المدير/);
 await k.text(OWNER,'/add '+OWNER);assert.match(k.last(OWNER).text,/معرّفك إنت/);
 await k.text(OWNER,'/add');assert.match(k.last(OWNER).text,/اكتب المعرّف/);
 await k.text(OWNER,'/say اجتماع الساعة 10');
 assert.match(k.last(STAFF).text,/📢 اجتماع الساعة 10/);assert.match(k.last(OWNER).text,/انرسلت لـ 2 شخص/);
 await k.text(OWNER,'/admin');
 assert.match(k.last(OWNER).text,/لوحة صاحب البوت/);assert.match(k.last(OWNER).text,/الطابور: فارغ/);
});

test('cfg falls back to BOT_* variables before the first /add',async t=>{
 const k=await botHarness({extra:{BOT_ALLOWED_IDS:'333, 777',BOT_MANAGER_ID:'222'}});t.after(()=>k.done());
 await k.kv.delete('bot:cfg');
 await k.text('777','/start');
 assert.match(k.last('777').text,/شنو تحتاج/);
 await k.text(MANAGER,'/start');
 assert.deepEqual(k.buttons(k.last(MANAGER)),['menu:tenders','menu:search','menu:browse']);
});

test('office is owner only; buttons become laptop jobs; confirm before shutdown; print file flow',async t=>{
 const k=await botHarness();t.after(()=>k.done());
 await k.press(STAFF,'menu:office');assert.match(k.last(STAFF).text,/المكتب لحارث بس/);
 await k.press(STAFF,'off:lock');assert.equal(k.pushes.length,0);
 await k.press(OWNER,'menu:office');
 assert.match(k.last(OWNER).text,/🟢 اللابتوب شغّال ومتصل/);
 assert.ok(k.buttons(k.last(OWNER)).includes('off:shutdown'));
 await k.press(OWNER,'off:lock');
 assert.deepEqual(k.pushes.at(-1),{cmd:'lock',chat:OWNER});assert.match(k.last(OWNER).text,/انرسل للابتوب: 🔒 اقفل الشاشة/);
 await k.press(OWNER,'off:shutdown');
 assert.deepEqual(k.buttons(k.last(OWNER)),['off:shutdown!','menu:office']);assert.equal(k.pushes.length,1);
 await k.press(OWNER,'off:shutdown!');assert.equal(k.pushes.at(-1).cmd,'shutdown');
 await k.press(OWNER,'off:text');await k.text(OWNER,'مرحبا');
 assert.deepEqual(k.pushes.at(-1),{cmd:'text',text:'مرحبا',chat:OWNER});
 await k.press(OWNER,'off:file');await k.doc(OWNER,'ورقة.pdf');
 assert.equal(k.pushes.at(-1).cmd,'printfile');assert.equal(k.pushes.at(-1).name,'ورقة.pdf');
 await k.text(OWNER,'/start');
 await k.press(OWNER,'off:tender');await k.text(OWNER,'نص');
 assert.match(k.last(OWNER).text,/دز ملف الطلب/);
 await k.doc(OWNER,'طلب.xlsx');assert.equal(k.pushes.at(-1).cmd,'tender');
 await k.press(OWNER,'off:form');
 assert.match(k.docs(OWNER).at(-1).caption,/نموذج طلب مناقصة/);
 await k.press(OWNER,'pf:a2');assert.equal(k.pushes.at(-1).name,'هوية غرفة التجارة.pdf');
 await k.press(OWNER,'pf:x1');assert.match(k.last(OWNER).text,/مو بالأرشيف/);
});

test('watchers: all requests list with files button; staff cannot',async t=>{
 const k=await botHarness();t.after(()=>k.done());
 await k.press(STAFF,'menu:all');assert.match(k.last(STAFF).text,/للمدير والمراقب بس/);
 await k.press(WATCHER,'menu:all');assert.match(k.last(WATCHER).text,/ماكو طلبات/);
 await k.press(STAFF,'menu:ask');await k.text(STAFF,'كتاب');await k.doc(STAFF,'مرفق.pdf');await k.press(STAFF,'files:done');
 const id=k.rows()[0].id;
 await k.api({action:'upload',id,name:'نتيجة.pdf',mime:'application/pdf',b64:btoa('R')});
 await k.press(WATCHER,'menu:all');
 const card=k.messages(WATCHER).find(m=>m.text.startsWith('<b>'+id));
 assert.deepEqual(k.buttons(card),['rq:files:'+id]);
 const n=k.docs(WATCHER).length;
 await k.press(WATCHER,'rq:files:'+id);
 assert.deepEqual(k.docs(WATCHER).slice(n).map(d=>d.caption),[id+' · مرفقات',id+' · النتائج']);
 await k.press(STAFF,'rq:files:'+id);assert.equal(k.docs(STAFF).length,0);
});

test('apology flow: company, number, entity (other), reason, notes, confirm → request type اعتذار',async t=>{
 const k=await botHarness();t.after(()=>k.done());
 await k.press(STAFF,'menu:apology');
 assert.ok(k.buttons(k.last(STAFF)).includes('co:0'));
 await k.press(STAFF,'co:0');await k.text(STAFF,'LMD-17/2026');
 await k.press(STAFF,'ent:4');assert.match(k.last(STAFF).text,/اكتب اسم الجهة/);
 await k.text(STAFF,'نفط الوسط');
 await k.press(STAFF,'reason:1');await k.press(STAFF,'notes:none');
 const s=k.last(STAFF);
 assert.match(s.text,/ملخص طلب اعتذار/);assert.match(s.text,/الجهة: نفط الوسط/);assert.match(s.text,/ملاحظات: لا يوجد/);
 await k.press(STAFF,'confirm:send');
 const r=k.rows()[0];
 assert.equal(r.type,'اعتذار');assert.equal(r.company,'أقصى الفرات');assert.equal(r.number,'LMD-17/2026');
 assert.equal(r.entity,'نفط الوسط');assert.equal(r.reason,'عدم توفر المادة بالسوق المحلي');
});

test('receipt flow: photo, amount (Arabic digits), description → Drive receipts sheet + watchers',async t=>{
 const k=await botHarness();t.after(()=>k.done());
 await k.press(STAFF,'menu:receipt');assert.match(k.last(STAFF).text,/صوّر الوصل/);
 await k.photo(STAFF);
 await k.text(STAFF,'مية');assert.match(k.last(STAFF).text,/أرقام بس/);
 await k.text(STAFF,'٢٥٠٠٠٠');
 await k.text(STAFF,'شراء وثيقة المرمر');
 assert.equal(k.drive.receipts.length,1);
 assert.equal(k.drive.receipts[0].amount,250000);assert.equal(k.drive.receipts[0].description,'شراء وثيقة المرمر');
 assert.match(k.last(STAFF).text,/انسجل الوصل: 250,000 دينار/);
 assert.match(k.docs(WATCHER).at(-1).caption,/🧾 اسم333 — 250000 دينار/);
 assert.equal(k.rows().length,0,'receipts are not queue requests');
});

test('morning brief: once a day between 7:50 and 8:20 Baghdad, only with BOT_IN_WORKER=1',async t=>{
 const k=await botHarness();t.after(()=>k.done());
 const at=(h,m)=>{const d=new Date();d.setUTCHours(h-3,m,0,0);return d.getTime();};
 assert.equal(await botCron(k.env,k.deps,at(7,40)),null);
 assert.equal(await botCron(k.env,k.deps,at(7,52)),true);
 assert.match(k.last(MANAGER).text,/📰 <b>مناقصات/);
 assert.deepEqual(k.buttons(k.last(MANAGER)),['menu:tenders','https://office.test/office#tenders']);
 assert.equal(await botCron(k.env,k.deps,at(7,57)),null,'not twice');
 const off=await botHarness({extra:{BOT_IN_WORKER:'0'}});t.after(()=>off.done());
 assert.equal(await botCron(off.env,off.deps,at(7,52)),null);
});
