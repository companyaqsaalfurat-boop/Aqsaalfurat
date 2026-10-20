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
