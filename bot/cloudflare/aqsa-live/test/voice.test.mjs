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

// Speech synthesis is injected because a browser audio device is unavailable in Node.
import * as voice from '../src/voice.mjs';
function speechHarness(voices=[{lang:'ar-SA',name:'Arabic'},{lang:'ar-IQ',name:'Iraqi'}]) {
  let next=0; const jobs=new Map(), events=new Map(), states=[], errors=[], spoken=[];
  const synthesis={getVoices:()=>voices,speak:u=>spoken.push(u),cancel(){this.cancelled=(this.cancelled||0)+1;},
    addEventListener:(name,fn)=>events.set(name,fn),removeEventListener:(name,fn)=>{if(events.get(name)===fn)events.delete(name);}};
  const timers={setTimeout:fn=>{jobs.set(++next,fn);return next;},clearTimeout:id=>jobs.delete(id)};
  const controller=voice.createSpeechController({synthesis,Utterance:class {constructor(text){this.text=text;}},onState:s=>states.push(s),onError:e=>errors.push(e),timers});
  return {controller,synthesis,states,errors,spoken,jobs,events,setVoices:value=>{voices=value;events.get('voiceschanged')?.();},tick:()=>{const callbacks=[...jobs.values()];jobs.clear();callbacks.forEach(fn=>fn());}};
}
test('speech waits for onstart and chooses Iraqi Arabic before other voices',()=>{
  const h=speechHarness();h.controller.speak('مرحبا');
  assert.equal(h.spoken[0].lang,'ar-IQ');assert.equal(h.spoken[0].voice.name,'Iraqi');
  assert.equal(h.states.includes('speaking'),false);h.spoken[0].onstart();assert.equal(h.states.at(-1),'speaking');
  h.spoken[0].onend();assert.equal(h.states.at(-1),'idle');assert.equal(h.jobs.size,0);
  assert.equal(Object.isFrozen(h.controller),true);
});
test('late voice discovery starts queued speech with an Arabic fallback',()=>{
  const h=speechHarness([]);h.controller.speak('مرحبا');assert.equal(h.spoken.length,0);
  h.setVoices([{lang:'en-US'},{lang:'ar-EG',name:'Arabic'}]);assert.equal(h.spoken.length,1);assert.equal(h.spoken[0].lang,'ar-EG');
  h.controller.destroy();assert.equal(h.events.size,0);assert.equal(h.jobs.size,0);
});
test('unsupported or non-Arabic synthesis reports text-safe failure',()=>{
  const errors=[];const c=voice.createSpeechController({onError:e=>errors.push(e)});assert.equal(c.speak('مرحبا'),false);assert.match(errors[0],/النص|الكتابة/);
  const h=speechHarness([{lang:'en-US'}]);assert.equal(h.controller.speak('مرحبا'),false);assert.equal(h.spoken.length,0);assert.match(h.errors[0],/عربي/);
});
test('start and completion watchdogs fail visibly without pretending success',()=>{
  for(const started of [false,true]){const h=speechHarness();h.controller.speak('مرحبا');if(started)h.spoken[0].onstart();h.tick();assert.equal(h.errors.length,1);assert.equal(h.states.at(-1),'idle');assert.ok(h.synthesis.cancelled);assert.equal(h.jobs.size,0);}
  const h=speechHarness([]);h.controller.speak('مرحبا');h.tick();assert.equal(h.errors.length,1);h.setVoices([{lang:'ar-IQ'}]);assert.equal(h.spoken.length,0);
});
test('stop, replacement and mute ignore stale utterance callbacks',()=>{
  const h=speechHarness();h.controller.speak('أول');const old=h.spoken[0];h.controller.speak('ثاني');old.onstart();old.onerror({error:'network'});assert.equal(h.errors.length,0);assert.equal(h.states.includes('speaking'),false);
  h.spoken[1].onstart();h.controller.stop();h.spoken[1].onstart();assert.equal(h.states.at(-1),'idle');
  h.controller.setMuted(true);assert.equal(h.controller.speak('صامت'),false);assert.equal(h.spoken.length,2);
  h.controller.setMuted(false);h.controller.speak('رجع');assert.equal(h.spoken.length,3);h.controller.destroy();assert.equal(h.controller.speak('انتهى'),false);
});
test('volume is bounded and applied to current and future speech',()=>{
  const h=speechHarness();h.controller.setVolume(.4);h.controller.speak('مرحبا');assert.equal(h.spoken[0].volume,.4);
  h.controller.setVolume(9);assert.equal(h.spoken[0].volume,1);h.controller.setVolume(-1);assert.equal(h.spoken[0].volume,0);
  h.controller.setVolume(NaN);h.controller.speak('ثاني');assert.equal(h.spoken[1].volume,0);h.controller.destroy();
});
test('speech errors and synchronous browser failures leave text available',()=>{
  const h=speechHarness();h.controller.speak('مرحبا');h.spoken[0].onstart();h.spoken[0].onerror({error:'not-allowed'});assert.match(h.errors[0],/النص|الكتابة/);assert.equal(h.states.at(-1),'idle');assert.equal(h.jobs.size,0);
  h.synthesis.speak=()=>{throw new Error('device unavailable');};assert.equal(h.controller.speak('ثاني'),false);assert.equal(h.errors.length,2);
});
test('speech prepares known company names and simple Arabic numbers without changing identifiers',()=>{
  const h=speechHarness();h.controller.speak('AQSA AL FURAT لديها ١٢ طلب و LMD-12/2026 بسعر 1,320.50');
  assert.match(h.spoken[0].text,/أقصى الفرات/);assert.match(h.spoken[0].text,/اثنا عشر/);assert.match(h.spoken[0].text,/LMD-12\/2026/);assert.match(h.spoken[0].text,/1,320\.50/);h.controller.destroy();
});
