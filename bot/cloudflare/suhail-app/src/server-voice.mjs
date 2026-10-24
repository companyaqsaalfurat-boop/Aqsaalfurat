// صوت سُهيل من الخادم (OpenAI): دوسة تسجّل لحد ما تسكت، والرد ينقرا بصوت واحد بكل الأجهزة.
// إذا الخادم ما مفعّل الصوت، الواجهة ترجع لصوت المتصفح. ماكو تخزين للصوت بالمتصفح.
const BASE='/api/aqsa/v1/suhail/voice';
// مقطع صامت (WAV، 0.05 ثانية) يتولّد بالكود: يفتح الصوت بالآيفون من أول دوسة.
export function silentWav(rate=8000,samples=400){
 const bytes=new Uint8Array(44+samples),v=new DataView(bytes.buffer);
 const str=(o,t)=>{for(let i=0;i<t.length;i++)bytes[o+i]=t.charCodeAt(i);};
 str(0,'RIFF');v.setUint32(4,36+samples,true);str(8,'WAVE');str(12,'fmt ');v.setUint32(16,16,true);
 v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate,true);
 v.setUint16(32,1,true);v.setUint16(34,8,true);str(36,'data');v.setUint32(40,samples,true);bytes.fill(128,44);
 return bytes;
}

export function pickMime(Recorder=globalThis.MediaRecorder){
 if(!Recorder||typeof Recorder.isTypeSupported!=='function')return '';
 for(const t of ['audio/webm;codecs=opus','audio/webm','audio/mp4','audio/ogg;codecs=opus'])
  if(Recorder.isTypeSupported(t))return t;
 return '';
}
export const baseType=t=>String(t||'').split(';')[0].trim().toLowerCase()||'audio/webm';

export function createServerVoice({fetchImpl=(...a)=>fetch(...a),AudioImpl=globalThis.Audio,
 Recorder=globalThis.MediaRecorder,media=globalThis.navigator?.mediaDevices,AudioCtx=globalThis.AudioContext||globalThis.webkitAudioContext,
 URLImpl=globalThis.URL}={}){
 let enabled=false,player=null,currentUrl='',recording=null;
 async function csrf(){
  const r=await fetchImpl('/api/aqsa/v1/session',{credentials:'same-origin',headers:{accept:'application/json'}});
  if(!r.ok)throw new Error('SESSION');const s=await r.json();return String(s?.csrf_token||'');
 }
 function audio(){if(!player&&AudioImpl){player=new AudioImpl();player.preload='auto';}return player;}
 const release=()=>{if(currentUrl&&URLImpl?.revokeObjectURL){URLImpl.revokeObjectURL(currentUrl);}currentUrl='';};
 return {
  get enabled(){return enabled;},
  canRecord(){return enabled&&!!(Recorder&&media?.getUserMedia);},
  async check(){
   try{const r=await fetchImpl(BASE+'/status',{credentials:'same-origin'});enabled=r.ok&&(await r.json())?.enabled===true;}
   catch{enabled=false;}
   return enabled;
  },
  // لازم تنصاح من دوسة المستخدم حتى الآيفون يسمح بالتشغيل بعدين
  prime(){const a=audio();if(!a||a.dataset?.primed)return;
   try{a.src=URLImpl.createObjectURL(new Blob([silentWav()],{type:'audio/wav'}));const p=a.play();if(p?.catch)p.catch(()=>{});}catch{}
   if(a.dataset)a.dataset.primed='1';},
  async speak(text,{onStart=()=>{},onEnd=()=>{}}={}){
   const token=await csrf();
   const r=await fetchImpl(BASE+'/speak',{method:'POST',credentials:'same-origin',
    headers:{'content-type':'application/json','x-aqsa-csrf':token},body:JSON.stringify({text:String(text).slice(0,1200)})});
   if(!r.ok)throw new Error((await r.json().catch(()=>({})))?.error||'VOICE_FAILED');
   const blob=await r.blob();const a=audio();if(!a)throw new Error('NO_AUDIO');
   release();currentUrl=URLImpl.createObjectURL(blob);
   a.onended=()=>{release();onEnd();};a.onerror=()=>{release();onEnd();};
   a.src=currentUrl;onStart();await a.play();
  },
  stop(){const a=player;if(a){try{a.pause();}catch{}a.onended=null;a.onerror=null;}release();},
  get recording(){return !!recording;},
  // يسجّل لحد ما تسكت ثانية ونص (أو 30 ثانية، أو دوسة ثانية) ويرجّع النص
  async listen({silenceMs=1500,maxMs=30000,onStart=()=>{}}={}){
   if(recording)throw new Error('BUSY');
   const stream=await media.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}});
   const mime=pickMime(Recorder);
   const rec=mime?new Recorder(stream,{mimeType:mime}):new Recorder(stream);
   const chunks=[];let ctx=null,timer=null,heard=false;
   const done=new Promise(resolve=>{rec.onstop=resolve;});
   rec.ondataavailable=e=>{if(e.data?.size)chunks.push(e.data);};
   const finish=()=>{if(rec.state!=='inactive')try{rec.stop();}catch{}};
   recording={finish};
   try{
    if(AudioCtx){
     ctx=new AudioCtx();const src=ctx.createMediaStreamSource(stream),an=ctx.createAnalyser();an.fftSize=1024;src.connect(an);
     const buf=new Uint8Array(an.fftSize);let quietSince=Date.now();
     timer=setInterval(()=>{an.getByteTimeDomainData(buf);let peak=0;for(const v of buf)peak=Math.max(peak,Math.abs(v-128));
      if(peak>14){heard=true;quietSince=Date.now();}else if(heard&&Date.now()-quietSince>silenceMs)finish();},120);
    }
    setTimeout(finish,maxMs);
    rec.start(250);onStart();
    await done;
   }finally{
    if(timer)clearInterval(timer);for(const t of stream.getTracks())t.stop();if(ctx)ctx.close().catch(()=>{});recording=null;
   }
   const blob=new Blob(chunks,{type:baseType(rec.mimeType||mime)});
   if(blob.size<1500)return '';                       // ماكو حچي
   const token=await csrf();
   const r=await fetchImpl(BASE+'/listen',{method:'POST',credentials:'same-origin',
    headers:{'content-type':baseType(blob.type),'x-aqsa-csrf':token},body:blob});
   if(!r.ok)throw new Error((await r.json().catch(()=>({})))?.error||'VOICE_FAILED');
   return String((await r.json())?.text||'').trim();
  },
  finish(){recording?.finish();},
  // حچي عادي لمّا ماكو أمر مفهوم: الخادم يرد كنص بس (ما ينفذ شي)
  async chat(text,history=[]){
   const token=await csrf();
   const r=await fetchImpl(BASE+'/chat',{method:'POST',credentials:'same-origin',
    headers:{'content-type':'application/json','x-aqsa-csrf':token},
    body:JSON.stringify({text:String(text).slice(0,800),history:history.slice(-6)})});
   if(!r.ok)throw new Error((await r.json().catch(()=>({})))?.error||'VOICE_FAILED');
   return String((await r.json())?.reply||'').trim();
  }
 };
}
