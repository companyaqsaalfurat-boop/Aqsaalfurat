import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const file=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('bundled build has no unreplaced HTML markers',()=>{
  const generated=file('bot/single/worker.js');
  assert.doesNotMatch(generated,/'\/\*(OFFICE|NEXUS|HQ)_HTML\*\/'/);
  assert.doesNotMatch(generated,/from ['"]\.\/live-jobs\.js['"]/);
  assert.match(generated,/مركز قيادة واحد/);
});
test('existing laptop and Apps Script source retained',()=>{
  assert.match(file('bot/laptop/agent.ps1'),/function Laptop-Status/);
  assert.match(file('bot/apps-script/Api.gs'),/function handleApi_/);
  assert.match(file('bot/cloudflare/office.html'),/<title>مكتب أقصى الفرات<\/title>/);
});
test('wrangler deployment identity remains untouched',()=>{
  assert.match(file('wrangler.jsonc'),/"name": "aqsa-bot"/);
  assert.match(file('wrangler.jsonc'),/"main": "bot\/single\/worker.js"/);
});
