import test from 'node:test';
import assert from 'node:assert/strict';
import {parseScreenCommand,locateTenderNumber,normalizeSpeech,selectArabicVoice} from '../src/local-controls.mjs';
test('Arabic screen commands require no AI, support Iraqi speech and Arabic digits',()=>{
 for(const phrase of ['سهيل توقف','سهيل، توقف','يا سهيل وقف','سهيل وقف الحركة'])
  assert.deepEqual(parseScreenCommand(phrase),{type:'pause'},phrase);
 for(const phrase of ['سهيل كمل','سهيل استمر','سهيل ابدأ'])
  assert.deepEqual(parseScreenCommand(phrase),{type:'resume'},phrase);
 for(const phrase of ['افتحلي مناقصة ٢','سُهيل افتحلي مناقصة رقم 2','افتح المناقصة الثانية','يا سهيل افتحلي المناقصة اثنين'])
  assert.deepEqual(parseScreenCommand(phrase),{type:'open',number:2},phrase);
 assert.equal(parseScreenCommand('ادخل مناقصة 2'),null);
 assert.equal(parseScreenCommand('اطبع مستند'),null);
 assert.equal(parseScreenCommand('افتحلي مناقصة 0'),null);
});
test('On-screen codes are global across pages while stable source ID comes from server',()=>{
 assert.deepEqual(locateTenderNumber(2,25,55),{page:1,index:1});
 assert.deepEqual(locateTenderNumber(26,25,55),{page:2,index:0});
 assert.deepEqual(locateTenderNumber(55,25,55),{page:3,index:4});
 assert.equal(locateTenderNumber(56,25,55),null);
 assert.equal(locateTenderNumber(7,25,0),null);
 assert.equal(normalizeSpeech('سُهَيل، اِفتحلي مناقصة ٢'), 'سهيل افتحلي مناقصة 2');
});
test('Use a native Arabic voice when the platform provides one, prefer Iraqi',()=>{
 assert.equal(selectArabicVoice([{lang:'en-US'}]),null);
 assert.equal(selectArabicVoice([{lang:'ar-SA',name:'SA'},{lang:'ar-IQ',name:'IQ'}]).name,'IQ');
});
test('Tenders board inside Suhail numbers rows in screen order with stable server IDs; typed commands and buttons share the free local path',async()=>{
 const {readFile}=await import('node:fs/promises');
 const app=await readFile(new URL('../src/app.mjs',import.meta.url),'utf8');
 const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
 assert.match(app,/rows=boardRows\(source,filter\)/);
 assert.match(app,/li\.dataset\.tenderId=row\.tender\.id/);
 // Typed commands and buttons both go through the safe office classifier before any server call.
 assert.match(app,/const local=classifyOfficeCommand\(command\)\|\|stageCommand\(command\);/);
 assert.doesNotMatch(app,/const local=parseScreenCommand\(command\);/);
 assert.doesNotMatch(app,/SpeechRecognition|speechSynthesis/,'voice removed 2026-11-12');
 assert.match(app,/SCROLL_PX_PER_S=22/);
 assert.match(html,/id="bViewport"/);
 assert.ok(html.indexOf('id="suhail"')<html.indexOf('id="board"'),'Suhail first; the board lives inside his page');
});
