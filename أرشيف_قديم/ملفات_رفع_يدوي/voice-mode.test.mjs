import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeVoiceMode,wakeCommand} from '../src/voice-mode.mjs';
test('voice modes only allow safe, known settings',()=>{
 assert.equal(normalizeVoiceMode('wake'),'wake');
 assert.equal(normalizeVoiceMode('direct'),'direct');
 assert.equal(normalizeVoiceMode('xxx'),'manual');
});
test('wake word triggers only explicit command and ignores unrelated chatter',()=>{
 assert.deepEqual(wakeCommand('يا سهيل، دور مناقصات'),{wake:true,command:'دور مناقصات'});
 assert.equal(wakeCommand('سهيل').wake,true);
 assert.equal(wakeCommand('المدير يحچي عن سهيل').command,'');
 assert.equal(wakeCommand('شوف الشغل',true).command,'شوف الشغل');
 assert.equal(wakeCommand('شوف الشغل',false).command,'');
});
