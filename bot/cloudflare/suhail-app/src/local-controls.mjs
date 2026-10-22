// Read-only screen commands never need a model or a company tool call.
const numberWords=new Map([
 ['واحد',1],['وحدة',1],['الاول',1],['الاولى',1],
 ['اثنين',2],['اثنان',2],['الثاني',2],['الثانية',2],
 ['ثلاثة',3],['الثالث',3],['الثالثة',3],['اربعة',4],['الرابع',4],['الرابعة',4],
 ['خمسة',5],['الخامس',5],['الخامسة',5],['ستة',6],['السادس',6],['السادسة',6],
 ['سبعة',7],['السابع',7],['السابعة',7],['ثمانية',8],['الثامن',8],['الثامنة',8],
 ['تسعة',9],['التاسع',9],['التاسعة',9],['عشرة',10],['العاشر',10],['العاشرة',10]
]);
export function normalizeSpeech(text){
 return String(text??'').normalize('NFKC').replace(/[\u064b-\u065f\u0670\u0640]/gu,'')
  .replace(/[أإآ]/gu,'ا').replace(/ى/gu,'ي').replace(/[٠-٩۰-۹]/gu,d=>{
   const code=d.charCodeAt(0);return String(code>=0x6f0?code-0x6f0:code-0x660);
  }).replace(/[،؟?!.,:؛]/gu,' ').replace(/\s+/gu,' ').trim().toLowerCase();
}
export function parseScreenCommand(text){
 const s=normalizeSpeech(text).replace(/^(?:يا\s+)?سهيل(?:\s+|$)/u,'').trim();
 if(/^(?:توقف|وقف|كافي|ثبت|وقف الحركة|وقف المناقصات|وقف الشاشه|وقف الشاشة)$/u.test(s))
  return {type:'pause'};
 if(/^(?:كمل|كمل الحركة|امشي|ابدأ|ابدا|شغل|استمر|تحرك|رجع الحركة|خليها تمشي)$/u.test(s))
  return {type:'resume'};
 const match=/^(?:افتح(?:لي| لي)?|عرض(?:لي| لي)?|اعرض(?:لي| لي)?|وريني|شوفلي)\s+(?:ال)?(?:مناقص[هة]|المناقص[هة])?\s*(?:رقم\s*)?(\d{1,7}|[\u0621-\u064a]+)$/u.exec(s);
 if(!match)return null;
 const raw=match[1],n=/^\d+$/u.test(raw)?Number(raw):numberWords.get(raw);
 if(!Number.isSafeInteger(n)||n<=0||n>1000000)return null;
 return {type:'open',number:n};
}
// The displayed global number always maps to an authenticated page and stable tender id.
export function locateTenderNumber(number,pageSize=25,total=0){
 if(!Number.isSafeInteger(number)||number<1||number>total)return null;
 if(!Number.isSafeInteger(pageSize)||pageSize<1||pageSize>100)return null;
 return {page:Math.floor((number-1)/pageSize)+1,index:(number-1)%pageSize};
}
export function selectArabicVoice(voices=[]){
 return voices.filter(v=>/^ar(?:-|$)/i.test(String(v.lang||'')))
  .sort((a,b)=>Number(/^ar-IQ$/i.test(b.lang))-Number(/^ar-IQ$/i.test(a.lang)))[0]||null;
}
