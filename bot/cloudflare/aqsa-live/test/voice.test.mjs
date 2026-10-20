import test from 'node:test';
import assert from 'node:assert/strict';
import {voiceSupport,micFailure} from '../src/voice.mjs';
test('microphone unavailable uses text-safe fallback',()=>{
  const s=voiceSupport({secureContext:true,SpeechRecognition:null});
  assert.equal(s.supported,false);assert.match(s.reason,/الكتابة/);
});
test('insecure context blocks microphone capture',()=>{
  assert.equal(voiceSupport({secureContext:false,SpeechRecognition:class {}}).supported,false);
});
test('secure browser recognizing speech can opt in',()=>{
  assert.equal(voiceSupport({secureContext:true,SpeechRecognition:class {}}).supported,true);
});
test('microphone permissions denied message is explicit',()=>{
  assert.match(micFailure('not-allowed'),/مرفوض/);
});
test('network and capture errors handled without fake transcript',()=>{
  assert.match(micFailure('network'),/الكتابة/);
  assert.match(micFailure('audio-capture'),/مايك/);
  assert.match(micFailure('unexpected'),/خطأ/);
});
