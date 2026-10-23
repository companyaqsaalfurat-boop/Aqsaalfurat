// SUHAIL Office V1: deterministic, read-only and display-only commands; no LLM cost.
// Sensitive actions are NEVER authorized by these intents.
import {normalizeSpeech,parseScreenCommand} from './local-controls.mjs';
const governorates=[
 ['كركوك','Kirkuk'],['بغداد','Baghdad'],['البصرة','Basra'],
 ['نينوى','Nineveh'],['الموصل','Nineveh'],['صلاح الدين','Salah al-Din']
];
export function isWakeWord(text){
 return /(?:^|\s)سهيل(?:\s|$)/u.test(normalizeSpeech(text));
}
export function classifyOfficeCommand(text,{wakeRequired=false}={}){
 const s=normalizeSpeech(text);
 if(!s)return null;
 if(wakeRequired&&!isWakeWord(s))return null;
 const clean=s.replace(/^(?:يا\s+)?سهيل(?:\s+|$)/u,'').trim();
 // Stops are always local, including speech playback (never cancel server work by assumption).
 if(/^(?:توقف|وقف|اسكت|كافي|خلص|اقطع الكلام|وقف الكلام)$/u.test(clean))
  return {type:'stop'};
 const screen=parseScreenCommand(text);
 if(screen)return screen;
 if(/^(?:افتح(?:لي| لي)?|عرض(?:لي| لي)?|جيب(?:لي| لي)?|وريني|اعرض(?:لي| لي)?)\s*(?:شاشه|شاشة|قائمه|قائمة)?\s*المناقصات$/u.test(clean)
   || /^(?:مناقصات|شاشه المناقصات|شاشة المناقصات)$/u.test(clean))
  return {type:'show_tenders'};
 if(/^(?:ارجع|ارجعلي|رجعني|ارجع لسهيل|رجعني لسهيل|الصفحه الرئيسيه|الصفحة الرئيسية|اغلق المناقصات|سكر المناقصات|افتح سهيل)$/u.test(clean))
  return {type:'show_home'};
 // A deictic command is safe only if a stable ID has already been selected on screen.
 if(/^(?:افتح(?:لي| لي)?|وريني|اعرض(?:لي| لي)?)\s+(?:هاي|هذه|هذي)\s+المناقص[هة]$/u.test(clean))
  return {type:'open_selected'};
 if(/^(?:اقرالي|اقرا|اقرألي|اقرأ|اقرالي تفاصيل المناقصة|اقرا تفاصيل المناقصة|اقرأ تفاصيل المناقصة|تفاصيل المناقصة)$/u.test(clean))
  return {type:'read_selected'};
 if(/^(?:شكد باقي علي غلقها|شكد باقي للغلق|متى تغلق|متى الغلق|موعد الغلق)$/u.test(clean))
  return {type:'deadline_selected'};
 if(/^(?:نزل ملف المناقصة|حمل ملف المناقصة|تنزيل الملف)$/u.test(clean))
  return {type:'download_selected'};
 if(/^(?:اطبع الملف|اطبع المناقصة|جهزها للطباعة)$/u.test(clean))
  return {type:'print_selected'};
 if(/^(?:وضع المكتب|افتح وضع المكتب|ملء الشاشة|فل سكرين)$/u.test(clean))
  return {type:'fullscreen'};
 for(const [label,value] of governorates){
  // «نينوى» تنگال وتنكتب «نينوي» بعد التطبيع، فنقارن الاسم مطبّع هم
  if(clean.includes(normalizeSpeech(label))&&/^(?:جيب|جيبلي|جيب لي|اعرض|اعرضلي|اعرض لي|شوف|شوفلي|شوف لي|افتح|وريني|مناقصات)/u.test(clean)
     &&/مناقص/u.test(clean))return {type:'filter_governorate',governorate:value};
 }
 return null;
}
// Never act on a partial or duplicate STT result.
export function shouldHandleTranscript(text,{wakeRequired=true,spokenText='',speaking=false}={}){
 const s=normalizeSpeech(text);
 if(!s||s.length>1200)return false;
 if(wakeRequired&&!isWakeWord(s))return false;
 if(speaking){
  if(!isWakeWord(s))return false;
  const echo=normalizeSpeech(spokenText);
  if(echo&&(echo.includes(s)||s.includes(echo)))return false;
 }
 return true;
}
