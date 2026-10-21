// Browser voice support is optional; no background capture and no wake-word.
export const MIC_ERRORS=Object.freeze({
  'not-allowed':'إذن المايك مرفوض. اسمح له من إعدادات المتصفح.',
  'service-not-allowed':'خدمة التعرف الصوتي محجوبة.',
  'no-speech':'ما وصل صوت واضح. حاول مرة ثانية.',
  'audio-capture':'ما تم العثور على مايك شغّال.',
  network:'تعذرت خدمة التعرف على الصوت. جرّب الكتابة.',
  aborted:'تم إيقاف الاستماع.'
});
export const micFailure = code => MIC_ERRORS[code]||'صار خطأ بالمايك. استخدم الكتابة.';
export const voiceSupport = ({secureContext,SpeechRecognition}) => {
  if(!SpeechRecognition)return {supported:false,reason:'هالمتصفح ما يدعم التعرف الصوتي. استخدم الكتابة لحين ربط خدمة الصوت الأصلية.'};
  if(!secureContext)return {supported:false,reason:'المايك يحتاج HTTPS أو localhost.'};
  return {supported:true,reason:''};
};

const SMALL_NUMBERS=['صفر','واحد','اثنان','ثلاثة','أربعة','خمسة','ستة','سبعة','ثمانية','تسعة','عشرة','أحد عشر','اثنا عشر','ثلاثة عشر','أربعة عشر','خمسة عشر','ستة عشر','سبعة عشر','ثمانية عشر','تسعة عشر'];
const TENS=['','','عشرون','ثلاثون','أربعون','خمسون','ستون','سبعون','ثمانون','تسعون'];
function spokenNumber(value) {
  if(value<20)return SMALL_NUMBERS[value];
  return value%10 ? `${SMALL_NUMBERS[value%10]} و${TENS[Math.floor(value/10)]}` : TENS[value/10];
}
function prepareSpeech(text) {
  // Only small standalone counts: keep prices, dates, tender IDs and leading-zero codes intact.
  return text.replace(/\bAQSA[ _-]+AL[ _-]*FURAT\b/gi,'أقصى الفرات')
    .replace(/(^|\s)([0-9٠-٩۰-۹]{1,2})(?=\s|$)/g,(whole,space,digits)=>{
      const normalized=digits.replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-0x660)).replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-0x6f0));
      return normalized.length>1&&normalized[0]==='0'?whole:space+spokenNumber(Number(normalized));
    }).replace(/\s+/g,' ').trim();
}

// Windows Chrome usually ships no Arabic voice, so Arabic text is spoken by an English voice (silence).
// Microsoft Edge exposes free natural Iraqi voices (Bassel, Rana), so it is the recommended browser.
export const NO_ARABIC_VOICE='ما متوفر صوت عربي بهالمتصفح، فسُهيل ما يگدر يحچي. افتحه بـ Microsoft Edge (بيه صوت عراقي مجاني) — الرد موجود بالنص.';
const isArabic=v=>/^ar(?:[-_]|$)/i.test(String(v?.lang||''));
function voiceScore(v){
  const lang=String(v.lang||''),name=String(v.name||'');
  let score=0;
  if(/^ar[-_]iq$/i.test(lang))score+=100;
  if(/natural|online|neural|premium|enhanced/i.test(name))score+=20;
  if(/bassel|باسل/i.test(name))score+=6; // Suhail is a male character.
  else if(/rana|رنا/i.test(name))score+=4;
  if(/^ar[-_](?:sa|ae|kw|jo|sy|lb)$/i.test(lang))score+=3;
  return score;
}
/** Arabic voices, best first: Iraqi, then natural/online, then the rest. Stable for equal scores. */
export function rankArabicVoices(voices=[]){
  return [...(voices||[])].filter(isArabic).map((v,i)=>({v,i,s:voiceScore(v)}))
    .sort((a,b)=>b.s-a.s||a.i-b.i).map(x=>x.v);
}
const DIALECTS={iq:'عراقي',sa:'سعودي',eg:'مصري',ae:'إماراتي',kw:'كويتي',jo:'أردني',sy:'سوري',lb:'لبناني',ma:'مغربي',dz:'جزائري',tn:'تونسي',ly:'ليبي',qa:'قطري',bh:'بحريني',om:'عُماني',ye:'يمني'};
/** Short Arabic label for a voice: "Microsoft Bassel Online (Natural) - Arabic (Iraq)" → "Bassel · عراقي". */
export function voiceLabel(v){
  const name=String(v?.name||'').replace(/^(?:Microsoft|Google|Apple)\s+/i,'').split(/\s+(?:Online|Desktop|-|\()/i)[0].trim()||'صوت';
  const region=/^ar[-_]([a-z]{2})/i.exec(String(v?.lang||''))?.[1]?.toLowerCase();
  return name+' · '+(DIALECTS[region]||'عربي');
}
/** Browser hint: Windows without Edge is the common "no sound" case. */
export function edgeAdvice(userAgent=''){
  const ua=String(userAgent);
  return /Windows/i.test(ua)&&!/Edg\//.test(ua);
}
// Long single utterances are cut off by some engines (Chrome stops around 15 seconds).
export function splitSpeech(text,max=220){
  const parts=[];
  for(const sentence of String(text).split(/(?<=[.!؟?،؛\n])\s+/u)){
    let rest=sentence.trim();
    while(rest.length>max){
      let cut=rest.lastIndexOf(' ',max);if(cut<max/2)cut=max;
      parts.push(rest.slice(0,cut).trim());rest=rest.slice(cut).trim();
    }
    if(!rest)continue;
    if(parts.length&&parts[parts.length-1].length+rest.length+1<=max)parts[parts.length-1]+=' '+rest;
    else parts.push(rest);
  }
  return parts;
}

/** Optional browser audio. A true speak result means queued, never confirmed playback.
 * timers may inject setTimeout/clearTimeout for deterministic tests.
 * preferredVoice is an optional voice name chosen by the user for this page only.
 */
export function createSpeechController({synthesis,Utterance,onState=()=>{},onError=()=>{},timers=globalThis,rate=0.95}={}) {
  let generation=0, active=null, pending=null, muted=false, volume=1, destroyed=false, watchdog=null, state=null, preferred='';
  const schedule=timers.setTimeout.bind(timers), unschedule=timers.clearTimeout.bind(timers);
  const notify=next=>{if(state!==next){state=next;onState(next);}};
  const clearWatchdog=()=>{if(watchdog!==null){unschedule(watchdog);watchdog=null;}};
  const cancel=()=>{try{synthesis?.cancel?.();}catch{/* Cancellation is best effort; stale callbacks stay invalid. */}};
  const stop=()=>{generation++;active=null;pending=null;clearWatchdog();cancel();notify('idle');};
  const fail=(id,message)=>{
    if(destroyed||id!==generation)return;
    stop();onError(message);
  };
  const arm=(id,delay,message)=>{clearWatchdog();watchdog=schedule(()=>fail(id,message),delay);};
  const voices=()=>{
    const available=synthesis.getVoices()||[],ranked=rankArabicVoices(available);
    return {available,ranked,selected:(preferred&&ranked.find(v=>v.name===preferred))||ranked[0]};
  };
  const launch=(id,text,selected)=>{
    if(destroyed||id!==generation||muted)return false;
    pending=null;clearWatchdog();
    try{
      // A paused engine (Chrome after sleep or tab switch) queues silently forever.
      try{if(synthesis.paused)synthesis.resume?.();}catch{}
      const chunks=splitSpeech(text);if(!chunks.length)return false;
      let started=false;
      chunks.forEach((part,index)=>{
        const utterance=new Utterance(part),last=index===chunks.length-1;
        if(index===0)active=utterance;
        utterance.voice=selected;utterance.lang=selected.lang;utterance.volume=volume;utterance.rate=rate;
        utterance.onstart=()=>{
          if(destroyed||id!==generation)return;
          active=utterance;
          if(!started){started=true;notify('speaking');}
          // Bound missing end/error events without truncating normal long replies.
          arm(id,Math.min(300000,Math.max(15000,part.length*180)),'الصوت ما كمل. تكدر تقرأ الرد بالنص.');
        };
        utterance.onend=()=>{
          if(destroyed||id!==generation||active!==utterance)return;
          if(last){generation++;active=null;clearWatchdog();notify('idle');}
          else arm(id,8000,'الصوت وكف بالنص. الرد موجود بالنص.');
        };
        utterance.onerror=e=>{
          const code=String(e?.error||'');
          if(code==='interrupted'||code==='canceled')return fail(id,'');
          if(code==='not-allowed')return fail(id,'المتصفح منع الصوت لأن الصفحة ما انضغط بيها بعد. اضغط أي زر وجرّب مرة ثانية. الرد موجود بالنص.');
          fail(id,'تعذر تشغيل الصوت. الرد موجود بالنص، وتكدر تستخدم الكتابة.');
        };
        synthesis.speak(utterance);
      });
      if(!started)arm(id,8000,'الصوت ما اشتغل. شيك سماعات الجهاز ومستوى الصوت، أو جرّب Microsoft Edge. الرد موجود بالنص.');
      return id===generation;
    }catch{fail(id,'تعذر تشغيل الصوت. الرد موجود بالنص، وتكدر تستخدم الكتابة.');return false;}
  };
  const onVoicesChanged=()=>{
    if(!pending||destroyed)return;
    const {id,text}=pending;
    try{
      const {selected,available}=voices();
      if(selected)launch(id,text,selected);
      else if(available.length)fail(id,NO_ARABIC_VOICE);
    }catch{fail(id,'تعذر تحميل الصوت العربي. الرد موجود بالنص.');}
  };
  // addEventListener avoids replacing another component's voiceschanged handler.
  synthesis?.addEventListener?.('voiceschanged',onVoicesChanged);
  const speak=text=>{
    if(destroyed||muted)return false;
    stop();
    if(typeof text!=='string'||!text.trim())return false;
    const id=generation, prepared=prepareSpeech(text);
    if(!synthesis||typeof synthesis.speak!=='function'||typeof synthesis.getVoices!=='function'||typeof Utterance!=='function'){
      fail(id,'هالمتصفح ما يدعم قراءة الرد. تكدر تستخدم النص والكتابة.');return false;
    }
    try{
      const {selected,available}=voices();
      if(selected)return launch(id,prepared,selected);
      if(available.length){fail(id,NO_ARABIC_VOICE);return false;}
      pending={id,text:prepared};
      arm(id,8000,'الصوت العربي ما تحمّل. الرد موجود بالنص.');return true;
    }catch{fail(id,'تعذر تحميل الصوت العربي. الرد موجود بالنص.');return false;}
  };
  return Object.freeze({
    speak,stop,
    setMuted(value){muted=Boolean(value);if(muted)stop();},
    setVolume(value){if(typeof value==='number'&&Number.isFinite(value)){volume=Math.max(0,Math.min(1,value));if(active)active.volume=volume;}},
    /** Choose a specific Arabic voice by name for this page; empty restores automatic choice. */
    setVoice(name){preferred=typeof name==='string'?name.slice(0,200):'';},
    /** What the device offers, for an on-screen sound check. Never claims audible playback. */
    diagnose(){
      if(!synthesis||typeof synthesis.getVoices!=='function'||typeof Utterance!=='function')
        return {supported:false,total:0,arabic:[],selected:null};
      try{const {available,ranked,selected}=voices();
        return {supported:true,total:available.length,arabic:ranked.map(v=>({name:String(v.name||''),lang:String(v.lang||'')})),selected:selected?{name:String(selected.name||''),lang:String(selected.lang||'')}:null};}
      catch{return {supported:true,total:0,arabic:[],selected:null};}
    },
    /** Call from a click: wakes a paused engine and starts loading voices (needed on some browsers). */
    prime(){try{synthesis?.getVoices?.();if(synthesis?.paused)synthesis.resume?.();}catch{}},
    destroy(){if(destroyed)return;stop();destroyed=true;synthesis?.removeEventListener?.('voiceschanged',onVoicesChanged);}
  });
}

/** A short tone through WebAudio: proves the speakers work independently of any speech voice. */
export function playTestTone(AudioCtx=globalThis.AudioContext||globalThis.webkitAudioContext){
  if(typeof AudioCtx!=='function')return false;
  try{
    const ctx=new AudioCtx(),osc=ctx.createOscillator(),gain=ctx.createGain(),t=ctx.currentTime;
    osc.type='sine';osc.frequency.setValueAtTime(660,t);osc.frequency.setValueAtTime(880,t+0.18);
    gain.gain.setValueAtTime(0.0001,t);gain.gain.exponentialRampToValueAtTime(0.25,t+0.03);gain.gain.exponentialRampToValueAtTime(0.0001,t+0.45);
    osc.connect(gain).connect(ctx.destination);
    void ctx.resume?.();osc.start(t);osc.stop(t+0.5);
    osc.onended=()=>{try{ctx.close();}catch{}};
    return true;
  }catch{return false;}
}
