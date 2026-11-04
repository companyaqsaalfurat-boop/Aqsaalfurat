// بطاقة D 3.3 + 3.4 + 3.5: قائمة المدير المختصرة، «دزلي مناقصات كركوك»، أزرار المناقصات، و«✅ اطبعه / ↩️ رجّعه».
import test from 'node:test';
import assert from 'node:assert/strict';
import {botHarness,OWNER,MANAGER,STAFF,WATCHER} from './helpers/bot-fakes.mjs';
import {tenderQuery} from '../bot/cloudflare/aqsa-bot/tenders.mjs';

test('tenderQuery: same rules as Apps Script',()=>{
 assert.deepEqual(tenderQuery('دزلي مناقصات كركوك'),{govs:['كركوك'],words:[],fresh:false});
 assert.deepEqual(tenderQuery('شنو مناقصات غاز الشمال'),{govs:[],words:['غاز','الشمال'],fresh:false});
 assert.equal(tenderQuery('دزلي ملف مناقصة 16'),null);
 assert.equal(tenderQuery('مناقصة'),null);
 assert.equal(tenderQuery('المناقصات الجديدة').fresh,true);
});

test('plain manager: short menu, free text is an archive search',async t=>{
 const k=await botHarness();t.after(()=>k.done());
 await k.text(MANAGER,'/start');
 assert.deepEqual(k.buttons(k.last(MANAGER)),['menu:tenders','menu:search','menu:browse']);
 assert.match(k.last(MANAGER).text,/دزلي مناقصات كركوك/);
 await k.text(MANAGER,'دزلي ملف مناقصة 16');
 assert.match(k.messages(MANAGER).at(-1).text,/لكيت 1 ملف/);
 assert.match(k.last(WATCHER).text,/🔍 بحث: دزلي ملف مناقصة 16/);
});

test('«دزلي مناقصات كركوك» answers from the platform data, with eval/skip (prep for owner only)',async t=>{
 const k=await botHarness();t.after(()=>k.done());
 await k.text(MANAGER,'دزلي مناقصات كركوك');
 const cards=k.messages(MANAGER).filter(m=>/تجهيز محولات/.test(m.text));
 assert.equal(cards.length,1);
 assert.deepEqual(k.buttons(cards[0]),['ti:eval:t1','ti:skip:t1']);
 assert.match(cards[0].text,/500 مليون/);assert.match(cards[0].text,/itp\.iq\/BUSINESS\/tenders\/t1/);
 assert.ok(!k.messages(MANAGER).some(m=>/صيانة طرق/.test(m.text)),'only Kirkuk');
 await k.text(OWNER,'دزلي مناقصات كركوك');
 assert.deepEqual(k.buttons(k.messages(OWNER).find(m=>/تجهيز محولات/.test(m.text))),['ti:eval:t1','ti:prep:t1','ti:skip:t1']);
});

test('📊 مناقصات اليوم: brief + cards (Kirkuk first, other governorates excluded), skip hides, eval makes one request',async t=>{
 const k=await botHarness();t.after(()=>k.done());
 await k.press(STAFF,'menu:tenders');
 const msgs=k.messages(STAFF);
 assert.match(msgs[0].text,/📰 <b>مناقصات/);assert.match(msgs[0].text,/مفتوحة بالمحافظات الخمس: 2/);
 assert.match(msgs[1].text,/📍 <b>تجهيز محولات/);assert.match(msgs[2].text,/صيانة طرق/);
 assert.ok(!msgs.some(m=>/مناقصة البصرة/.test(m.text)));
 await k.press(STAFF,'ti:skip:t2',88);
 assert.equal(k.sent.filter(m=>m.method==='editMessageText').at(-1).message_id,88);
 assert.deepEqual(JSON.parse(await k.kv.get('bot:itp_skip')),['t2']);
 await k.press(STAFF,'ti:eval:t1');
 const r=k.rows();
 assert.equal(r.length,1);assert.match(r[0].notes,/^🔎 تقييم مناقصة \(ندخل لو لا\): تجهيز محولات/);assert.match(r[0].notes,/لا تبني الحزمة/);
 await k.press(STAFF,'ti:eval:t1');
 assert.equal(k.rows().length,1);assert.match(k.last(STAFF).text,/انطلب تقييمها قبل/);
 await k.press(STAFF,'ti:prep:t1');
 assert.match(k.last(STAFF).text,/لحارث بس/);
 await k.press(OWNER,'ti:prep:t1');
 assert.match(k.last(OWNER).text,/📑 جهّز حزمة مناقصة: تجهيز محولات/);
});

test('platform not synced → old curated list (tenders_sync) with td: buttons',async t=>{
 const k=await botHarness();t.after(()=>k.done());
 await k.kv.delete('itp');
 k.deps.itp=async()=>null;
 const far=new Date(Date.now()+9*86400000).toISOString().slice(0,10);
 assert.deepEqual(await k.api({action:'tenders_sync',tenders:[{key:'k1',title:'مناقصة منتقاة',gov:'كركوك',closing:far,cost:2e9}],brief:{date:'اليوم',body:'نص'}}),{ok:true,added:1,updated:0});
 await k.press(STAFF,'menu:tenders');
 assert.match(k.messages(STAFF)[0].text,/📰 <b>نشرة اليوم/);
 const card=k.messages(STAFF).find(m=>/مناقصة منتقاة/.test(m.text));
 assert.deepEqual(k.buttons(card),['td:prep:k1','td:skip:k1']);assert.match(card.text,/2 مليار/);
 await k.press(STAFF,'td:skip:k1');
 assert.equal((await k.api({action:'tenders_list'})).tenders[0].status,'ما تهمنا');
 assert.equal((await k.api({action:'tenders_sync',tenders:[{key:'k1',title:'x',status:'جديدة'}]})).updated,1);
 assert.equal((await k.api({action:'tenders_list'})).tenders[0].status,'ما تهمنا','staff status is kept');
});

async function delivered(k){
 await k.text(STAFF,'سويلي حزمة');await k.press(STAFF,'loose:ask');await k.press(STAFF,'files:done');
 const id=k.rows()[0].id;
 const up=await k.api({action:'upload',id,name:'حزمة.pdf',mime:'application/pdf',b64:btoa('PDF')});
 assert.ok(up.ok&&up.file_id);
 await k.api({action:'upload',id,name:'حزمة.docx',mime:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',b64:btoa('DOCX')});
 const d=await k.api({action:'deliver',id,message:'جاهزة',to_manager:true});
 assert.deepEqual(d,{ok:true,sent:2});
 return id;
}

test('deliver → requester, manager and owner get files; manager/owner get ✅/↩️ buttons',async t=>{
 const k=await botHarness();t.after(()=>k.done());
 const id=await delivered(k);
 assert.equal(k.docs(STAFF).length,2);assert.equal(k.docs(MANAGER).length,2);assert.equal(k.docs(OWNER).length,2);
 assert.deepEqual(k.buttons(k.last(MANAGER)),['mgr:ok:'+id,'mgr:no:'+id]);
 assert.deepEqual(k.buttons(k.last(OWNER)),['mgr:ok:'+id,'mgr:no:'+id]);
 assert.equal(k.rows()[0].status,'بانتظار موافقة المدير');
});

test('✅ اطبعه: PDFs only go to the laptop as signed jobs, one summary message, status مطبوع',async t=>{
 const k=await botHarness();t.after(()=>k.done());
 const id=await delivered(k);
 await k.press(STAFF,'mgr:ok:'+id);
 assert.match(k.last(STAFF).text,/الموافقة للمدير بس/);
 const before=k.messages(MANAGER).length;
 await k.press(MANAGER,'mgr:ok:'+id,61);
 assert.deepEqual(k.pushes.map(p=>[p.cmd,p.name]),[['printfile','حزمة.pdf']]);
 assert.equal(atob(k.pushes[0].b64),'PDF');
 const mine=k.messages(MANAGER).slice(before);
 assert.equal(mine.length,1);assert.match(mine[0].text,/انرسل 1 ملف للطابعة/);
 assert.match(k.last(STAFF).text,/المدير وافق على .* وانرسل للطباعة/);
 assert.equal(k.rows()[0].status,'مطبوع');assert.equal(k.rows()[0].status_note,'1 ملف انرسل للطابعة');
});

test('✅ اطبعه when the laptop queue refuses → «موافق عليه» with the reason',async t=>{
 const k=await botHarness();t.after(()=>k.done());
 const id=await delivered(k);
 k.deps.laptopPush=async()=>({ok:false,error:'AQSA LIVE مطفي بالوسيط'});
 await k.press(OWNER,'mgr:ok:'+id);
 assert.equal(k.rows()[0].status,'موافق عليه');assert.equal(k.rows()[0].status_note,'AQSA LIVE مطفي بالوسيط');
 assert.match(k.last(STAFF).text,/المدير وافق/);
});

test('↩️ رجّعه: note goes to requester and the row',async t=>{
 const k=await botHarness();t.after(()=>k.done());
 const id=await delivered(k);
 await k.press(MANAGER,'mgr:no:'+id);
 assert.match(k.last(MANAGER).text,/شنو الملاحظة/);
 await k.text(MANAGER,'غيّر السعر');
 assert.equal(k.rows()[0].status,'مرجّع للتعديل');assert.equal(k.rows()[0].status_note,'غيّر السعر');
 assert.match(k.last(STAFF).text,/رجّع .* للتعديل:\nغيّر السعر/);
});
