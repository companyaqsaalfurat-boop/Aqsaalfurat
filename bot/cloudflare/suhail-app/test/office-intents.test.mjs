import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyOfficeCommand,isWakeWord,shouldHandleTranscript} from '../src/office-intents.mjs';
test('Iraqi-Arabic office intents are deterministic and free of model calls',()=>{
 const cases=[
  ['سهيل افتحلي شاشة المناقصات',{type:'show_tenders'}],
  ['سهيل اعرض مناقصات كركوك',{type:'filter_governorate',governorate:'Kirkuk'}],
  ['سهيل توقف',{type:'stop'}],
  ['سهيل كمل',{type:'resume'}],
  ['افتحلي مناقصة ٢',{type:'open',number:2}],
  ['افتح هاي المناقصة',{type:'open_selected'}],
  ['اقرالي تفاصيل المناقصة',{type:'read_selected'}],
  ['شكد باقي على غلقها',{type:'deadline_selected'}],
  ['نزل ملف المناقصة',{type:'download_selected'}],
  ['اطبع الملف',{type:'print_selected'}],
  ['سهيل رجعني لسهيل',{type:'show_home'}],
  ['سهيل وضع المكتب',{type:'fullscreen'}]
 ];
 for(const [input,expected] of cases)assert.deepEqual(classifyOfficeCommand(input),expected,input);
});
test('Wake gating rejects background talk, STT echo and unsafe mutations',()=>{
 assert.equal(isWakeWord('يا سهيل افتحلي شاشة المناقصات'),true);
 assert.equal(isWakeWord('حديث سهيل في الغرفة'),true);
 assert.equal(isWakeWord('تعال احمد'),false);
 assert.equal(classifyOfficeCommand('سهيل ادخل المناقصة'),null);
 assert.equal(classifyOfficeCommand('سهيل ارسل كتاب رسمي'),null);
 assert.equal(classifyOfficeCommand('سهيل افتحلي شاشة المناقصات',{wakeRequired:true}).type,'show_tenders');
 assert.equal(classifyOfficeCommand('افتحلي شاشة المناقصات',{wakeRequired:true}),null);
 assert.equal(shouldHandleTranscript('افتحلي شاشة المناقصات',{wakeRequired:true}),false);
 assert.equal(shouldHandleTranscript('سهيل توقف',{wakeRequired:true}),true);
 assert.equal(shouldHandleTranscript('آني سهيل حاضر وياك',{speaking:true,spokenText:'آني سهيل حاضر وياك',wakeRequired:true}),false);
});
test('Office UI is a dedicated home, supports security-aware voice, and never claims automatic printing',async()=>{
 const {readFile}=await import('node:fs/promises');
 const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
 const app=await readFile(new URL('../src/app.mjs',import.meta.url),'utf8');
 const css=await readFile(new URL('../styles.css',import.meta.url),'utf8');
 assert.match(html,/id="homeView"/);
 assert.match(html,/id="suhailAvatar"/);
 assert.match(html,/id="activateOffice"/);
 assert.match(html,/id="officeStop"/);
 assert.match(html,/id="deviceMicStatus"/);
 assert.match(css,/\.suhail-avatar\.is-speaking/);
 assert.match(app,/navigator/);
 assert.match(app,/isWakeWord\(words\)/);
 assert.match(app,/if\(command\.type==='open_selected'\)/);
 assert.match(app,/if\(!selectedTenderId\|\|!chosenTender\(\)\)/);
 // Commands typed in the UI must take the same no-token path as recognized speech.
 assert.match(app,/const local=classifyOfficeCommand\(command\);/);
 assert.doesNotMatch(app,/const local=parseScreenCommand\(command\);/);
 assert.match(app,/instance\.lang=micLocale/);
 assert.match(app,/speechSynthesis/);
 assert.match(app,/safelyLinkedDocument/);
 assert.match(app,/setView\('home'\)/);
});
