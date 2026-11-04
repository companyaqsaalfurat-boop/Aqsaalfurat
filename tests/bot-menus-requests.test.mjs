// بطاقة D 3.1 + 3.2: القوائم، الطلب الحر، البحث والتصفح، وطلباتي — بالوسيط بتحديثات تلغرام وهمية.
import test from 'node:test';
import assert from 'node:assert/strict';
import {botHarness,OWNER,MANAGER,STAFF,WATCHER,STRANGER,ARCHIVE} from './helpers/bot-fakes.mjs';

test('stranger is refused with their id; /myid works for anyone',async t=>{
 const k=await botHarness();t.after(()=>k.done());
 await k.text(STRANGER,'/start');
 assert.match(k.last(STRANGER).text,/خاص بشركة أقصى الفرات/);assert.match(k.last(STRANGER).text,new RegExp(STRANGER));
 await k.text(STRANGER,'/myid');
 assert.match(k.last(STRANGER).text,/معرّفك بالتلغرام: <code>999<\/code>/);
});

test('menus: staff, owner extras, watcher sees all',async t=>{
 const k=await botHarness();t.after(()=>k.done());
 await k.text(STAFF,'/start');
 const staff=k.buttons(k.last(STAFF));
 assert.deepEqual(staff,['menu:ask','menu:search','menu:browse','menu:tenders','menu:apology','menu:receipt','menu:mine']);
 assert.equal(k.last(STAFF).parse_mode,'HTML');
 await k.text(OWNER,'/menu');
 const owner=k.buttons(k.last(OWNER));
 assert.equal(owner[0],'menu:office');assert.deepEqual(owner.slice(-2),['menu:all','menu:admin']);
 await k.text(WATCHER,'القائمة');
 assert.equal(k.buttons(k.last(WATCHER)).at(-1),'menu:all');
});

test('free text → «طلب لو بحث؟» → request with a file → D1 row, Drive folders, manager + watchers told',async t=>{
 const k=await botHarness();t.after(()=>k.done());
 await k.text(STAFF,'اريد كتاب تمديد كفالة 18478');
 assert.deepEqual(k.buttons(k.last(STAFF)),['loose:ask','loose:search']);
 await k.press(STAFF,'loose:ask');
 assert.match(k.last(STAFF).text,/ارفعها وحدة وحدة/);
 await k.doc(STAFF,'كفالة.pdf');
 assert.match(k.last(STAFF).text,/استلمت: كفالة\.pdf/);
 await k.press(STAFF,'files:done');
 const rows=k.rows();
 assert.equal(rows.length,1);
 const r=rows[0];
 assert.match(r.id,/^R\d{6}-001$/);assert.equal(r.type,'طلب');assert.equal(r.status,'جديد');assert.equal(r.chat_id,STAFF);
 assert.equal(r.notes,'اريد كتاب تمديد كفالة 18478');assert.equal(r.results_folder_id,'req:'+r.id+':res');
 const files=k.db.prepare('SELECT * FROM aqsa_bot_request_files').all();
 assert.equal(files.length,1);assert.equal(files[0].kind,'attachment');assert.equal(files[0].name,'كفالة.pdf');
 assert.match(k.last(STAFF).text,new RegExp('انرسل الطلب <b>'+r.id));
 assert.match(k.last(MANAGER).text,/📥 طلب جديد/);
 assert.match(k.last(WATCHER).text,/📥 طلب جديد/);
 assert.equal(k.docs(WATCHER).length,1,'watcher gets the attachment');
 assert.match(k.last(OWNER).text,/📥 طلب جديد/,'owner is always a watcher');
 assert.equal(await k.kv.get('bot:state:'+STAFF),null,'state cleared');
});

test('request ids keep the old global counter (never reset per day)',async t=>{
 const k=await botHarness();t.after(()=>k.done());
 for(const s of ['طلب واحد','طلب ثاني']){await k.text(STAFF,s);await k.press(STAFF,'loose:ask');await k.press(STAFF,'files:done');}
 assert.deepEqual(k.rows().map(r=>r.seq),[1,2]);
 assert.match(k.rows()[1].id,/-002$/);
});

test('cancel trashes staged files; menu:ask + photo first then text',async t=>{
 const k=await botHarness();t.after(()=>k.done());
 await k.press(STAFF,'menu:ask');
 assert.match(k.last(STAFF).text,/شنو تريد/);
 await k.photo(STAFF);
 const staged=[...k.drive.files.values()].find(f=>f.parent==='temp');
 assert.ok(staged);
 await k.press(STAFF,'files:done');
 assert.match(k.last(STAFF).text,/اكتب شنو تريد/);
 await k.press(STAFF,'confirm:cancel');
 assert.ok(staged.trashed);assert.equal(k.rows().length,0);
});

test('search: results, folder match, file send (archive only), browse hides 99_',async t=>{
 const k=await botHarness();t.after(()=>k.done());
 await k.text(STAFF,'دزلي دعوة 16');
 await k.press(STAFF,'loose:search');
 const res=k.last(STAFF);
 assert.match(res.text,/لكيت 1 ملف/);
 assert.ok(k.buttons(res).includes('sf:a1'));
 assert.match(k.last(WATCHER).text,/🔍 بحث: دزلي دعوة 16/);
 await k.press(STAFF,'sf:a1');
 assert.equal(k.docs(STAFF).at(-1).caption,'LMD-16 دعوة 16 - عرض تجاري (228) - أقصى الفرات.pdf');
 assert.equal(k.docs(STAFF).at(-1).reply_markup,undefined,'print button is owner only');
 await k.press(STAFF,'sf:x1');
 assert.match(k.last(STAFF).text,/مو بالأرشيف/);
 await k.press(OWNER,'sf:a1');
 assert.match(k.docs(OWNER).at(-1).reply_markup,/pf:a1/);
 await k.press(STAFF,'menu:browse');
 const b=k.buttons(k.last(STAFF));
 assert.ok(b.includes('fd:fA'));assert.ok(!b.includes('fd:fH'),'99_ hidden');
 await k.press(STAFF,'fd:fA');
 assert.ok(k.buttons(k.last(STAFF)).includes('fd:'+ARCHIVE),'back button');
 await k.text(STAFF,'ملف ما موجود ابداً');
 await k.press(STAFF,'loose:search');
 assert.match(k.last(STAFF).text,/ما لكيت شي/);
});

test('duplicate update_id is ignored',async t=>{
 const k=await botHarness();t.after(()=>k.done());
 await k.update({update_id:77,message:{message_id:1,from:{id:Number(STAFF)},chat:{id:Number(STAFF)},text:'/start'}});
 const n=k.messages(STAFF).length;
 await k.update({update_id:77,message:{message_id:1,from:{id:Number(STAFF)},chat:{id:Number(STAFF)},text:'/start'}});
 assert.equal(k.messages(STAFF).length,n);
});

test('طلباتي shows my last 5 newest first',async t=>{
 const k=await botHarness();t.after(()=>k.done());
 await k.press(STAFF,'menu:mine');
 assert.match(k.last(STAFF).text,/ما عندك طلبات بعد/);
 for(let i=1;i<=6;i++){await k.text(STAFF,'طلب '+i);await k.press(STAFF,'loose:ask');await k.press(STAFF,'files:done');}
 await k.text(OWNER,'طلب حارث');await k.press(OWNER,'loose:ask');await k.press(OWNER,'files:done');
 await k.press(STAFF,'menu:mine');
 const txt=k.last(STAFF).text;
 assert.equal((txt.match(/• <b>R/g)||[]).length,5);
 assert.ok(txt.indexOf('طلب 6')<txt.indexOf('طلب 2'));assert.ok(!/طلب حارث/.test(txt));
});

test('errors are reported to the user, not swallowed',async t=>{
 const k=await botHarness({extra:{DRIVE_GATE_URL:'',GAS_URL:''}});t.after(()=>k.done());
 await k.press(STAFF,'menu:browse');
 assert.match(k.last(STAFF).text,/⚠️ صار خطأ: باب الدرايف مو مضبوط/);
});
