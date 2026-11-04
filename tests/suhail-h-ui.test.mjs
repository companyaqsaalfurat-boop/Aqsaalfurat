import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const html=readFileSync(new URL('../bot/cloudflare/suhail-app/study.html',import.meta.url),'utf8');
const ui=readFileSync(new URL('../bot/cloudflare/suhail-app/src/tender-study.mjs',import.meta.url),'utf8');

test('Card H study page exposes local condensation and a separate paid consent step',()=>{
 for(const id of ['condenseGo','sendCondensedGo','studyGo','officePin','pdfFile']){
  assert.match(html,new RegExp(`id="${id}"`));
 }
 assert.match(ui,/op==='tender_condense'/);
 assert.match(ui,/window\.confirm/);
 assert.match(ui,/I_APPROVE_PAID_AI_REQUEST/);
 assert.match(ui,/!currentCondensed/);
 assert.match(ui,/sendCondensedGo'\)\.hidden=!currentCondensed/);
 assert.match(html,/hidden>حلّل الملخص/);
});
