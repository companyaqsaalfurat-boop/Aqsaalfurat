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

/** Optional browser audio. A true speak result means queued, never confirmed playback.
 * timers may inject setTimeout/clearTimeout for deterministic tests.
 */
export function createSpeechController({synthesis,Utterance,onState=()=>{},onError=()=>{},timers=globalThis}={}) {
  let generation=0, active=null, pending=null, muted=false, volume=1, destroyed=false, watchdog=null, state=null;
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
    const available=synthesis.getVoices()||[];
    return {available,selected:available.find(v=>/^ar[-_]iq$/i.test(v.lang))||available.find(v=>/^ar(?:[-_]|$)/i.test(v.lang))};
  };
  const launch=(id,text,selected)=>{
    if(destroyed||id!==generation||muted)return false;
    pending=null;clearWatchdog();
    try{
      const utterance=new Utterance(text);active=utterance;
      utterance.voice=selected;utterance.lang=selected.lang;utterance.volume=volume;
      utterance.onstart=()=>{
        if(destroyed||id!==generation||active!==utterance)return;
        notify('speaking');
        // Bound missing end/error events without truncating normal long replies.
        arm(id,Math.min(300000,Math.max(15000,text.length*180)), 'الصوت ما كمل. تكدر تقرأ الرد بالنص.');
      };
      utterance.onend=()=>{if(!destroyed&&id===generation&&active===utterance){generation++;active=null;clearWatchdog();notify('idle');}};
      utterance.onerror=()=>fail(id,'تعذر تشغيل الصوت. الرد موجود بالنص، وتكدر تستخدم الكتابة.');
      arm(id,8000,'الصوت ما اشتغل. الرد موجود بالنص، وتكدر تستخدم الكتابة.');
      synthesis.speak(utterance);
      return id===generation;
    }catch{fail(id,'تعذر تشغيل الصوت. الرد موجود بالنص، وتكدر تستخدم الكتابة.');return false;}
  };
  const onVoicesChanged=()=>{
    if(!pending||destroyed)return;
    const {id,text}=pending;
    try{
      const {selected,available}=voices();
      if(selected)launch(id,text,selected);
      else if(available.length)fail(id,'ما متوفر صوت عربي بهالمتصفح. الرد موجود بالنص.');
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
      if(available.length){fail(id,'ما متوفر صوت عربي بهالمتصفح. الرد موجود بالنص.');return false;}
      pending={id,text:prepared};
      arm(id,8000,'الصوت العربي ما تحمّل. الرد موجود بالنص.');return true;
    }catch{fail(id,'تعذر تحميل الصوت العربي. الرد موجود بالنص.');return false;}
  };
  return Object.freeze({
    speak,stop,
    setMuted(value){muted=Boolean(value);if(muted)stop();},
    setVolume(value){if(typeof value==='number'&&Number.isFinite(value)){volume=Math.max(0,Math.min(1,value));if(active)active.volume=volume;}},
    destroy(){if(destroyed)return;stop();destroyed=true;synthesis?.removeEventListener?.('voiceschanged',onVoicesChanged);}
  });
}
