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
test('Suhail home keeps the voice stage; menus live in separate views (4 main, secondary inside), wake gating and echo filter kept, printing never claimed',async()=>{
 const {readFile}=await import('node:fs/promises');
 const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
 const app=await readFile(new URL('../src/app.mjs',import.meta.url),'utf8');
 const css=await readFile(new URL('../styles.css',import.meta.url),'utf8');
 assert.match(html,/id="suhail"/);
 assert.match(html,/id="deviceMicStatus"/);
 assert.doesNotMatch(html,/id="navigation"|class="rail/,'no legacy rail around Suhail');
 for(const v of ['home','tenders','files','more'])assert.match(html,new RegExp('data-view="'+v+'"'),'main view '+v);
 assert.equal((html.match(/class="nav-item"/g)||[]).length,4,'exactly 4 main menus in the sidebar');
 assert.match(css,/\.is-speaking \.talk/);
 assert.match(css,/\.is-listening/);
 assert.match(app,/navigator/);
 assert.match(app,/isWakeWord\(words\)/);
 assert.match(app,/shouldHandleTranscript\(words,\{wakeRequired:/);
 // A deictic command only acts on a tender already opened on screen.
 assert.match(app,/case 'open_selected':if\(selected\)/);
 assert.match(app,/instance\.lang=micLocale/);
 assert.match(app,/speechSynthesis/);
 assert.match(app,/u\.protocol==='https:'&&!u\.username&&!u\.password/);
 assert.match(app,/الطباعة ما تصير بالصوت/);
 assert.doesNotMatch(app,/\/office\/cmd|\/office\/upload|\/pc\/cmd/);
});
