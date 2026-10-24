import test from 'node:test';
import assert from 'node:assert/strict';
import {createRealtimeVoice} from '../bot/cloudflare/suhail-app/src/realtime-voice.mjs';
const tick=()=>new Promise(r=>setImmediate(r));
function setup({mediaPromise,callPromise,onCommand=async text=>'جواب '+text}={}){
 const calls=[],tracks=[{stopped:false,stop(){this.stopped=true;}}],timers=new Map();let timerId=0,peer;
 const stream={getTracks:()=>tracks,getAudioTracks:()=>tracks};
 class Peer {
  constructor(){peer=this;this.connectionState='new';this.sent=[];}
  addTrack(){}
  createDataChannel(){this.dc={readyState:'open',send:x=>this.sent.push(JSON.parse(x)),close(){this.readyState='closed';}};return this.dc;}
  async createOffer(){return {type:'offer',sdp:'v=0\r\noffer'};}
  async setLocalDescription(){}
  async setRemoteDescription(){this.dc.onopen();}
  close(){this.closed=true;}
 }
 const fetchImpl=async(url,opts)=>{
  calls.push({url,opts});
  if(url.endsWith('/status'))return Response.json({enabled:true});
  if(url.endsWith('/session'))return Response.json({csrf_token:'csrf'});
  if(url.endsWith('/call'))return callPromise||new Response('v=0\r\nanswer',{headers:{'x-aqsa-call-id':'12345678-1234-1234-1234-123456789012'}});
  return Response.json({ended:true});
 };
 class Audio {play(){return Promise.resolve();}pause(){this.paused=true;}}
 const errors=[];
 const rtc=createRealtimeVoice({fetchImpl,media:{getUserMedia:()=>mediaPromise||Promise.resolve(stream)},Peer,AudioImpl:Audio,
 setTimer:(fn,ms)=>{const id=++timerId;timers.set(id,{fn,ms});return id;},clearTimer:id=>timers.delete(id),onCommand,onError:x=>errors.push(x)});
 return {rtc,calls,tracks,stream,timers,errors,get peer(){return peer;},async event(e){peer.dc.onmessage({data:JSON.stringify(e)});await tick();}};
}
test('connect sends only SDP and CSRF to same-origin; stop releases microphone, peer and remote call',async()=>{
 const s=setup();assert.equal(await s.rtc.check(),true);await s.rtc.start();assert.equal(s.rtc.connected,true);
 const request=s.calls.find(x=>x.url.endsWith('/call'));assert.equal(request.opts.body,'v=0\r\noffer');assert.equal(request.opts.headers['x-aqsa-csrf'],'csrf');
 s.rtc.stop();await tick();assert.equal(s.tracks[0].stopped,true);assert.equal(s.peer.closed,true);assert.equal(s.rtc.active,false);assert.ok(s.calls.some(x=>x.url.endsWith('/end')));assert.equal(s.timers.size,0);
});
test('stop during getUserMedia stops a late microphone track without starting a provider call',async()=>{
 let resolve;const mediaPromise=new Promise(r=>resolve=r);const s=setup({mediaPromise});await s.rtc.check();const p=s.rtc.start();s.rtc.stop();resolve(s.stream);await p;assert.ok(s.tracks[0].stopped);assert.ok(!s.calls.some(x=>x.url.endsWith('/call')));
});
test('stop while offer is in flight closes a late-created remote call',async()=>{
 let resolve;const callPromise=new Promise(r=>resolve=r);const s=setup({callPromise});await s.rtc.check();const p=s.rtc.start();await tick();s.rtc.stop();resolve(new Response('v=0\r\nanswer',{headers:{'x-aqsa-call-id':'12345678-1234-1234-1234-123456789012'}}));await p;assert.ok(s.tracks[0].stopped);assert.ok(s.calls.some(x=>x.url.endsWith('/end')));assert.equal(s.rtc.connected,false);
});
test('transcript uses canonical handler exactly once; model speaks its result',async()=>{
 const received=[];const s=setup({onCommand:async t=>{received.push(t);return 'عندك ثلاث مناقصات';}});await s.rtc.check();await s.rtc.start();
 const e={type:'conversation.item.input_audio_transcription.completed',item_id:'i1',transcript:'اعرض المناقصات'};
 await s.event(e);await s.event(e);assert.deepEqual(received,['اعرض المناقصات']);
 const spoken=s.peer.sent.filter(x=>x.type==='response.create').at(-1);assert.equal(spoken.response.conversation,'none');assert.match(spoken.response.input[0].content[0].text,/عندك ثلاث مناقصات/);
});
test('interruption discards stale answers and cancels current audio',async()=>{
 let done;const s=setup({onCommand:()=>new Promise(r=>done=r)});await s.rtc.check();await s.rtc.start();
 await s.event({type:'response.created',response:{id:'r1',metadata:s.peer.sent.find(x=>x.type==='response.create').response.metadata}});
 await s.event({type:'conversation.item.input_audio_transcription.completed',item_id:'i1',transcript:'قديم'});
 const before=s.peer.sent.filter(x=>x.type==='response.create').length;
 await s.event({type:'input_audio_buffer.speech_started'});done('جواب قديم');await tick();
 assert.equal(s.peer.sent.filter(x=>x.type==='response.create').length,before);assert.ok(s.peer.sent.some(x=>x.type==='response.cancel'&&x.response_id==='r1'));
 await s.event({type:'response.created',response:{id:'late',metadata:{aqsa_revision:'0'}}});assert.ok(s.peer.sent.some(x=>x.type==='response.cancel'&&x.response_id==='late'));
 s.rtc.stop();
});
test('idle stops the microphone but there is no ten-minute call cutoff',async()=>{
 const s=setup();await s.rtc.check();await s.rtc.start();
 assert.ok(![...s.timers.values()].some(x=>x.ms===600000));
 const idle=[...s.timers.values()].find(x=>x.ms===60000);assert.ok(idle);idle.fn();await tick();
 assert.ok(s.tracks[0].stopped);assert.equal(s.rtc.active,false);
});
test('out-of-order delayed transcripts never execute an obsolete office command or drop the latest',async()=>{
 const commands=[];const s=setup({onCommand:async text=>{commands.push(text);return 'جواب '+text;}});
 await s.rtc.check();await s.rtc.start();
 await s.event({type:'input_audio_buffer.speech_started',item_id:'first'});
 await s.event({type:'input_audio_buffer.speech_stopped',item_id:'first'});
 await s.event({type:'input_audio_buffer.speech_started',item_id:'second'});
 await s.event({type:'input_audio_buffer.speech_stopped',item_id:'second'});
 await s.event({type:'conversation.item.input_audio_transcription.completed',item_id:'first',transcript:'قديم'});
 await s.event({type:'conversation.item.input_audio_transcription.completed',item_id:'second',transcript:'الجديد'});
 assert.deepEqual(commands,['الجديد']);assert.match(s.peer.sent.filter(e=>e.type==='response.create').at(-1).response.input[0].content[0].text,/الجديد/);
 s.rtc.stop();
});
