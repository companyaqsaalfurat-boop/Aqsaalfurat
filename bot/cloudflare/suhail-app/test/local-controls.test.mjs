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
test('Interactive screen source presents a numbered list, voice controls and no paid model for commands',async()=>{
 const {readFile}=await import('node:fs/promises');
 const app=await readFile(new URL('../src/app.mjs',import.meta.url),'utf8');
 const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
 assert.match(app,/const globalNumber=\(tenderPage-1\)\*PAGE_SIZE\+index\+1/);
 assert.match(app,/box\.dataset\.tenderId=item\.id/);
 // R5 unifies voice and typed commands through the safe office classifier.
 assert.match(app,/const local=classifyOfficeCommand\(command\);/);
 assert.doesNotMatch(app,/const local=parseScreenCommand\(command\);/);
 assert.match(app,/instance\.continuous=true/);
 assert.match(app,/SLOW_PIXELS_PER_SECOND=17/);
 assert.match(html,/id="screenMic"/);
 assert.match(html,/id="tenderViewport"/);
 assert.ok(html.indexOf('id="tenderViewport"')<html.indexOf('id="memoryGovernorate"'));
});
