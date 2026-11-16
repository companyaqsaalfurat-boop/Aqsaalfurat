// الجرس + الموبايل: كل حدث بـ notifyEvent يوصل للموبايل بـ sendPushTickle (إذا AQSA_APP_PUSH=1)، والإداري لحارث بس.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src=readFileSync(new URL('../bot/cloudflare/aqsa-integration/worker.mjs',import.meta.url),'utf8');
test('worker.mjs يربط الجرس بالموبايل مرة وحدة، والإداري للمالك بس',()=>{
 assert.equal((src.match(/addPushSink\(/g)||[]).length,1);
 assert.match(src,/sendPushTickle\(env,\{audience:scopes\.length===1\?'owner'/);
});
test('البناء الواحد بيه نسخة وحدة من app-notify (نفس قائمة المستمعين)',()=>{
 const bundle=readFileSync(new URL('../bot/single/worker.js',import.meta.url),'utf8');
 assert.equal((bundle.match(/NOTIFY_SINK_REQUIRED/g)||[]).length,1);
});
