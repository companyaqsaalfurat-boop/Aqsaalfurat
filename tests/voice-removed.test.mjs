// V3-4: الصوت انلغى كامل بقرار حارث (2026-11-12). هذا الاختبار يمنع رجوعه بالغلط.
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';

const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');

test('ملفات الصوت محذوفة', ()=>{
  for(const p of ['bot/cloudflare/suhail-voice','bot/cloudflare/suhail-app/src/realtime-voice.mjs','bot/cloudflare/suhail-app/src/server-voice.mjs'])
    assert.equal(existsSync(new URL('../'+p,import.meta.url)),false,p);
});

test('الواجهة ما تستورد ولا تشغّل المايك أو نطق المتصفح', ()=>{
  const app=read('bot/cloudflare/suhail-app/src/app.mjs');
  for(const bad of ['voice.mjs','SpeechRecognition','speechSynthesis','getUserMedia','realtime','createServerVoice'])
    assert.equal(app.includes(bad),false,bad);
  assert.equal(read('bot/cloudflare/suhail-app/index.html').includes('deviceMicStatus'),false);
  assert.equal(read('bot/cloudflare/suhail-app/src/commands.mjs').includes('افحص الصوت'),false);
});

test('الخادم ما يربط الصوت، ومسار الصوت يرجّع 410', ()=>{
  assert.equal(read('bot/cloudflare/aqsa-integration/worker.mjs').includes('suhail-voice'),false);
  const v2=read('bot/cloudflare/aqsa-integration/suhail-v2.mjs');
  assert.match(v2,/suhail\/voice\/'\)\)return json\(\{error:'VOICE_REMOVED'\},410\)/);
  assert.equal(v2.includes('voiceApi'),false);
});

test('ماكو إعداد صوت بـ wrangler', ()=>{
  for(const p of ['wrangler.jsonc','wrangler.staging.jsonc'])
    assert.equal(/SUHAIL_(REALTIME|VOICE|TTS|STT)/.test(read(p)),false,p);
});
