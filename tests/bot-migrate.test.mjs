// بطاقة D 7: سكربت النقل يطلّع SQL وKV صالحين من الجدول القديم، والطلبات المنقولة تشتغل بالبوت، والعداد يكمّل.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {execFile} from 'node:child_process';
import {mkdtempSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {botHarness,STAFF} from './helpers/bot-fakes.mjs';

const sheet=[
 {id:'R261020-086',created:'2026-10-20 09:00',type:'طلب',chat_id:'333',requester:"علي 'أبو حسن'",company:'',number:'',entity:'',closing:'',price:'',reason:'',notes:'كتاب تمديد',
  folder_id:'F1',results_folder_id:'F1R',status:'مطبوع',status_note:'',updated:'2026-10-21 10:00',files:[{kind:'result',id:'d9',name:'كتاب.pdf',mime:'application/pdf',size:3,url:'u'}]},
 {id:'R261103-087',created:'2026-11-03 11:00',type:'اعتذار',chat_id:'333',requester:'علي',company:'أقصى الفرات',number:'12/2026',entity:'غاز الشمال',closing:'',price:'',reason:'سبب',notes:'',
  folder_id:'F2',results_folder_id:'F2R',status:'قيد العمل',status_note:'',updated:'2026-11-03 11:00',files:[]},
 {id:'bad',status:'جديد'}
];
const settings={ALLOWED_IDS:'333, 555',MANAGER_ID:'222',WATCH_IDS:'',ITP_SKIP:'["t9"]',ITP_EVAL:'{"t8":"R261103-087"}',LAST_BRIEF:'',REQ_COUNTER:'87',tenders:[{key:'k1',title:'قديمة',status:'جديدة'}]};

test('export → SQL + KV; applied rows keep their ids, open ones stay usable, next id continues the counter',async t=>{
 const server=http.createServer(async(req,res)=>{let b='';for await(const c of req)b+=c;const d=JSON.parse(b);
  res.end(JSON.stringify(d.api_key!=='api-key-test'?{ok:false,error:'unauthorized'}:d.action==='sheet_requests'?{ok:true,requests:sheet}:d.action==='bot_settings'?{ok:true,...settings}:{ok:false,error:'x'}));});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>server.close());
 const dir=mkdtempSync(join(tmpdir(),'mig-'));
 const run=await new Promise(r=>execFile(process.platform==='win32'?'python':'python3',['bot/bot_migrate_to_d1.py','export',dir],
  {env:{...process.env,BOT_URL:'http://127.0.0.1:'+server.address().port+'/exec',BOT_KEY:'api-key-test'}},(e,o,s)=>r({e,o,s})));
 assert.equal(run.e,null,run.s);
 assert.match(run.o,/المفتوحة \(1\): R261103-087/);assert.match(run.o,/انتركت.*bad/);
 const k=await botHarness();t.after(()=>k.done());
 const sql=readFileSync(join(dir,'requests.sql'),'utf8');
 k.db.exec(sql);k.db.exec(sql);
 const rows=k.rows();
 assert.deepEqual(rows.map(r=>[r.id,r.seq,r.source]),[['R261020-086',86,'sheet'],['R261103-087',87,'sheet']]);
 assert.equal(rows[0].requester,"علي 'أبو حسن'");
 for(const {key,value} of JSON.parse(readFileSync(join(dir,'kv.json'),'utf8')))await k.kv.put(key,value);
 assert.deepEqual(JSON.parse(await k.kv.get('bot:cfg')),{allowed:['333','555'],manager:'222',watch:[]});
 assert.equal((await k.api({action:'list',status:'قيد العمل'})).requests[0].id,'R261103-087');
 assert.equal((await k.api({action:'files',id:'R261103-087'})).files.length,0);
 await k.press(STAFF,'menu:mine');assert.match(k.last(STAFF).text,/R261103-087[\s\S]*R261020-086/);
 await k.text(STAFF,'طلب جديد');await k.press(STAFF,'loose:ask');await k.press(STAFF,'files:done');
 assert.match(k.rows().at(-1).id,/-088$/);
 await k.press(STAFF,'ti:eval:t8');
});
