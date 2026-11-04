// بطاقة D: جداول طلبات البوت (aqsa_executor_005) تنطبق فوق 001..003 بدون تعارض، والقيود تشتغل.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
const sql=n=>readFileSync(new URL('../bot/cloudflare/aqsa-executor/'+n,import.meta.url),'utf8');
test('005 applies on top of 001..003 and is idempotent',()=>{
 const db=new DatabaseSync(':memory:');
 for(const n of ['001','002','003'])db.exec(sql('aqsa_executor_'+n+'_REVIEW_ONLY.sql'));
 db.exec(sql('aqsa_executor_005_bot_requests_REVIEW_ONLY.sql'));
 db.exec(sql('aqsa_executor_005_bot_requests_REVIEW_ONLY.sql'));
 const ins=db.prepare("INSERT INTO aqsa_bot_requests(id,created,type,chat_id,status,updated,day,seq) VALUES(?,?,?,?,?,?,?,?)");
 ins.run('R261104-001','2026-11-04 09:00','طلب','111','جديد','2026-11-04 09:00','261104',1);
 assert.throws(()=>ins.run('R261104-002','x','طلب','111','جديد','x','261104',1),/UNIQUE/);
 db.prepare("INSERT INTO aqsa_bot_request_files(request_id,kind,drive_id,name,added_at) VALUES(?,?,?,?,?)").run('R261104-001','result','d1','a.pdf','x');
 assert.throws(()=>db.prepare("INSERT INTO aqsa_bot_request_files(request_id,kind,drive_id,name,added_at) VALUES(?,?,?,?,?)").run('R261104-001','other','d2','b','x'),/CHECK/);
 db.close();
});
