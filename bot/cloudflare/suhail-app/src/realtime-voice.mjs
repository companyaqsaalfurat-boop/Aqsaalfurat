// WebRTC audio only. Office commands still go through the canonical application API.
const BASE='/api/aqsa/v1/suhail/voice/realtime';
export function createRealtimeVoice({fetchImpl=fetch,media=globalThis.navigator?.mediaDevices,
 Peer=globalThis.RTCPeerConnection,AudioImpl=globalThis.Audio,setTimer=setTimeout,clearTimer=clearTimeout,
 onCommand=async()=>'',onState=()=>{},onText=()=>{},onError=()=>{}}={}){
 let enabled=false,current=null,generation=0;
 const supported=()=>!!(Peer&&media?.getUserMedia&&AudioImpl);
 async function csrf(){const r=await fetchImpl('/api/aqsa/v1/session',{credentials:'same-origin',cache:'no-store'});if(!r.ok)throw Error('AUTH_REQUIRED');const s=await r.json();if(!s.csrf_token)throw Error('AUTH_REQUIRED');return s.csrf_token;}
 const live=s=>current===s&&!s.closed;
 function send(s,event){if(live(s)&&s.dc?.readyState==='open'){s.dc.send(JSON.stringify(event));return true;}return false;}
 function interrupt(){const s=current;if(!s)return;s.revision++;if(s.responseId)send(s,{type:'response.cancel',response_id:s.responseId});s.responseId=null;send(s,{type:'output_audio_buffer.clear'});s.responding=false;}
 function idle(s){clearTimer(s.idle);s.idle=setTimer(()=>{if(live(s))stop();},60000);}
 async function hangup(s){if(!s.callId||s.ending)return;s.ending=true;try{const r=await fetchImpl(BASE+'/end',{method:'POST',credentials:'same-origin',keepalive:true,headers:{'content-type':'application/json','x-aqsa-csrf':s.csrf},body:JSON.stringify({call_id:s.callId})});if(!r.ok)onError('REALTIME_END_UNCONFIRMED');}catch{onError('REALTIME_END_UNCONFIRMED');}}
 function stop(){
  generation++;const s=current;current=null;if(!s)return;
  s.closed=true;clearTimer(s.idle);clearTimer(s.max);clearTimer(s.setup);
  for(const t of s.stream?.getTracks()||[])t.stop();
  try{s.dc?.close();s.pc?.close();s.audio?.pause();if(s.audio)s.audio.srcObject=null;}catch{}
  void hangup(s);onState('idle');
 }
 function speak(text){
  const s=current;if(!s||!s.connected)return false;
  const output=String(text||'').trim().slice(0,1200);if(!output)return false;
  interrupt();idle(s);s.responding=true;
  return send(s,{type:'response.create',response:{conversation:'none',metadata:{aqsa_revision:String(s.revision)},output_modalities:['audio'],
   input:[{type:'message',role:'user',content:[{type:'input_text',text:'اقرأ النص التالي حرفياً دون إضافة أو تفسير:\n'+output}]}]}});
 }
 async function event(s,raw){
  if(!live(s))return;let e;try{e=JSON.parse(raw);}catch{return;}
  if(e.type==='response.created'){
   if(e.response?.metadata?.aqsa_revision!==String(s.revision)){
    if(e.response?.id)send(s,{type:'response.cancel',response_id:e.response.id});send(s,{type:'output_audio_buffer.clear'});return;
   }
   s.responseId=e.response?.id;return;
  }
  if(e.type==='response.done'){if(s.responseId===e.response?.id)s.responseId=null;return;}
  if(e.type==='input_audio_buffer.speech_started'){interrupt();s.turnRevision++;if(s.turns.size>=256)s.turns.clear();if(e.item_id)s.turns.set(e.item_id,s.turnRevision);idle(s);onState('listening');return;}
  if(e.type==='input_audio_buffer.speech_stopped'){idle(s);onState('thinking');return;}
  if(e.type==='conversation.item.input_audio_transcription.completed'){
   const text=String(e.transcript||'').trim().slice(0,1200);if(!text)return;
   if(s.seen.has(e.item_id))return;if(s.seen.size>=256)s.seen.clear();s.seen.add(e.item_id);
   const revision=s.turns.get(e.item_id)??++s.turnRevision;s.turns.delete(e.item_id);
   if(revision!==s.turnRevision)return;
   onText(text,false);
   s.queue=s.queue.then(async()=>{
    if(!live(s)||revision!==s.turnRevision)return;
    const reply=await onCommand(text);
    if(live(s)&&revision===s.turnRevision&&reply)speak(reply);
   }).catch(()=>{if(live(s))onError('REALTIME_COMMAND_FAILED');});
   return;
  }
  if(e.type==='response.output_audio_transcript.delta'){idle(s);return;}
  if(e.type==='response.output_audio_transcript.done'){onText(String(e.transcript||'').slice(0,2000),true);return;}
  if(e.type==='output_audio_buffer.started'){idle(s);onState('speaking');return;}
  if(e.type==='output_audio_buffer.stopped'){s.responding=false;idle(s);onState('listening');return;}
  if(e.type==='error'||e.type==='conversation.item.input_audio_transcription.failed'){
   if(e.error?.code==='response_cancel_not_active')return;
   stop();onError('REALTIME_FAILED');
  }
 }
 return {
  get enabled(){return enabled&&supported();},get active(){return !!current;},get connected(){return !!current?.connected;},
  async check(){try{const r=await fetchImpl(BASE+'/status',{credentials:'same-origin',cache:'no-store'});enabled=r.ok&&(await r.json()).enabled===true;}catch{enabled=false;}return enabled&&supported();},
  stop,interrupt,speak,
  async start(){
   if(current)return;if(!enabled||!supported())throw Error('REALTIME_UNAVAILABLE');
   const mine=++generation,s={closed:false,connected:false,revision:0,turnRevision:0,turns:new Map(),seen:new Set(),queue:Promise.resolve()};current=s;onState('connecting');
   s.setup=setTimer(()=>{if(live(s)){stop();onError('REALTIME_CONNECT_TIMEOUT');}},30000);
   try{
    // Request the microphone directly in the user gesture, before network awaits.
    s.stream=await media.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
    if(!live(s)||mine!==generation){for(const t of s.stream.getTracks())t.stop();return;}
    s.audio=new AudioImpl();s.audio.autoplay=true;s.audio.playsInline=true;
    s.pc=new Peer();s.pc.ontrack=e=>{if(!live(s))return;s.audio.srcObject=e.streams[0];Promise.resolve(s.audio.play()).catch(()=>{stop();onError('AUDIO_PLAYBACK_BLOCKED');});};
    s.pc.onconnectionstatechange=()=>{if(live(s)&&['failed','disconnected','closed'].includes(s.pc.connectionState)){stop();onError('REALTIME_DISCONNECTED');}};
    for(const t of s.stream.getAudioTracks())s.pc.addTrack(t,s.stream);
    s.dc=s.pc.createDataChannel('oai-events');s.dc.onmessage=e=>{void event(s,e.data);};
    s.dc.onopen=()=>{if(!live(s))return;s.connected=true;clearTimer(s.setup);idle(s);s.max=setTimer(stop,600000);onState('listening');speak('هلا بيك، آني سهيل، سامعك. شتريد نسوي؟');};
    const offer=await s.pc.createOffer();if(!live(s))return;await s.pc.setLocalDescription(offer);
    s.csrf=await csrf();if(!live(s))return;
    const r=await fetchImpl(BASE+'/call',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/sdp','x-aqsa-csrf':s.csrf},body:offer.sdp});
    if(!r.ok)throw Error((await r.json().catch(()=>({}))).error||'REALTIME_FAILED');
    s.callId=r.headers.get('x-aqsa-call-id');
    if(!live(s)){await hangup(s);return;}
    await s.pc.setRemoteDescription({type:'answer',sdp:await r.text()});
   }catch(e){if(live(s)){stop();throw e;}}
  }
 };
}
