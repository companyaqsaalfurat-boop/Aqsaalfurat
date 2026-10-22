import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {closingSeconds} from '../bot/cloudflare/aqsa-integration/decisions.mjs';

test('Baghdad closing dates reject normalization and trailing input',()=>{
 for(const x of ['2026-02-31','2025-02-29','2026-00-10','2026-13-10','2026-11-31',
                 '2026-10-21 24:00','2026-10-21 20:60','2026-10-21 trailing',
                 '2026-10-21 10:30 garbage']){
  assert.equal(closingSeconds(x),null,x);
 }
 assert.equal(closingSeconds('2024-02-29 00:30'),Date.UTC(2024,1,29,0,30)/1000-3*3600);
 assert.equal(closingSeconds('2026-10-21'),Date.UTC(2026,9,21,23,59)/1000-3*3600);
});

test('Unified worker source retains optional V2 bridge AND R3 strong per-tender ACK',()=>{
 const worker=readFileSync(new URL('../bot/cloudflare/aqsa-integration/worker.mjs',import.meta.url),'utf8');
 const gate=readFileSync(new URL('../bot/cloudflare/aqsa-integration/decision-gate.mjs',import.meta.url),'utf8');
 assert.match(worker,/ackDraftViaGate\s*:/);
 assert.match(worker,/createSuhailV2Routes/);
 assert.match(worker,/SuhailV2Routes/);
 assert.match(worker,/SUHAIL_BRAIN_V2_ENABLED/);
 assert.match(gate,/AUTHORIZATION_REVOKED_BEFORE_ACK/);
});

test('Unified tender button shows actual server fields rather than unknown natural language command',()=>{
 const ui=readFileSync(new URL('../bot/cloudflare/suhail-app/src/app.mjs',import.meta.url),'utf8');
 assert.doesNotMatch(ui,/submit\('احچيلي عن المناقصة رقم/);
 assert.match(ui,/\['الرقم',item\.id\]/);
 const page=readFileSync(new URL('../bot/cloudflare/suhail-app/index.html',import.meta.url),'utf8');
 assert.match(page,/بيانات قائمة المناقصات من الخادم، مو دراسة ولا موافقة رسمية/);
});
