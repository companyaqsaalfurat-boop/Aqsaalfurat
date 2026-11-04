// بطاقة D 8: نسخة D1 الأسبوعية (الجمعة 3 الصبح بغداد) تروح للدرايف مرة وحدة، بدون جداول الجلسات والمفاتيح.
import test from 'node:test';
import assert from 'node:assert/strict';
import {botHarness,STAFF,OWNER} from './helpers/bot-fakes.mjs';
import {botCron} from '../bot/cloudflare/aqsa-bot/index.mjs';
import {BACKUP_TABLES} from '../bot/cloudflare/aqsa-bot/backup.mjs';

function friday3(){const d=new Date();d.setUTCHours(0,10,0,0);while(d.getUTCDay()!==5)d.setUTCDate(d.getUTCDate()+1);return d.getTime();}

test('weekly backup: Friday 3:10 Baghdad, once, to 99_قديم_ومكرر/نسخ D1',async t=>{
 const k=await botHarness();t.after(()=>k.done());
 await k.text(STAFF,'طلب');await k.press(STAFF,'loose:ask');await k.press(STAFF,'files:done');
 const r=await botCron(k.env,k.deps,friday3());
 assert.equal(r.backup.rows,1);
 assert.ok(r.backup.missing.includes('aqsa_outgoing_log'),'tables from other cards are skipped if absent');
 const file=[...k.drive.files.values()].find(f=>f.parent==='backup');
 assert.match(file.name,/^نسخة D1 \d{4}-\d{2}-\d{2}\.json$/);
 const data=JSON.parse(decodeURIComponent(escape(atob(file.b64))));
 assert.equal(data.tables.aqsa_bot_requests[0].notes,'طلب');
 assert.deepEqual(await botCron(k.env,k.deps,friday3()+600000),{backup:null},'once a week');assert.equal([...k.drive.files.values()].filter(f=>f.parent==='backup').length,1);
});

test('backup list never includes sessions, nonces, devices or login attempts',()=>{
 for(const bad of ['aqex_sessions','aqex_nonces','aqex_devices','aqsa_live_sessions','aqsa_login_attempts','aqex_approvals'])assert.ok(!BACKUP_TABLES.includes(bad));
});

test('backup failure tells the owner',async t=>{
 const k=await botHarness({extra:{GAS_URL:'',DRIVE_GATE_URL:''}});t.after(()=>k.done());
 assert.equal(await botCron(k.env,k.deps,friday3()),null);
 assert.match(k.last(OWNER).text,/نسخة D1 الأسبوعية فشلت/);
});

test('temp cleanup: once a day at 4am Baghdad through the gate',async t=>{
 const k=await botHarness();t.after(()=>k.done());
 const d=new Date();d.setUTCHours(1,5,0,0);if(d.getUTCDay()===5)d.setUTCDate(d.getUTCDate()+1);
 k.drive.handle=(orig=>x=>x.action==='clean_temp'?{ok:true,trashed:2}:orig(x))(k.drive.handle);
 assert.deepEqual(await botCron(k.env,k.deps,d.getTime()),{clean:{ok:true,trashed:2}});
 assert.equal(await botCron(k.env,k.deps,d.getTime()+600000),null);
});
