import {parseIntent} from '../aqsa-executor/intents.mjs';
const govs=new Set(['Kirkuk','Baghdad','Basra','Nineveh','Salah al-Din','الأنبار']);
export const READONLY_AI_INTENTS=new Set(['search_tenders','get_tender_details','analyze_tender','estimate_cost','get_job_status','clarification','return_to_idle']);
export const normalizeIraqi=text=>text.normalize('NFKC').replace(/[\u064b-\u065f\u0670]/g,'').replace(/[أإآ]/g,'ا').replace(/ى/g,'ي').replace(/\s+/g,' ').trim();
export function interpretDeterministic(text,session={}){
 const s=normalizeIraqi(text).replace(/^(?:يا )?سهيل\s+/u,'');
 // Only this bounded, read-only sequence is accepted without asking for clarification.
 const split=/^(.*?)\s+(?:وبعدين|ثم|و)\s+(افتح\s+(?:المناقصة\s+)?(?:الثانية|الثاني|الأولى|الاولى|الاول|رقم\s+(?:واحد|اثنين|1|2)|[12]))$/u.exec(s);
 if(split){
  const first=parseIntent(split[1],session),second=parseIntent(split[2],session);
  if(first.intent==='search_tenders'&&second.intent==='select_tender')return [first,second];
 }
 // Page changes are deterministic read-only commands; no LLM or unbounded context.
 if(/^(?:الصفحة\s+)?(?:التالية|التالي|الجايه|الجاية|اللي\s+بعدها)$/u.test(s))
  return [{intent:'navigate_results',args:{direction:'next'}}];
 if(/^(?:الصفحة\s+)?(?:السابقة|السابق|اللي\s+قبلها)$/u.test(s))
  return [{intent:'navigate_results',args:{direction:'previous'}}];
 const page=/^(?:روح\s+)?(?:ل)?(?:ل)?صفحة\s+(?:رقم\s+)?([1-9][0-9]{0,3})$/u.exec(s)
  ||/^(?:الصفحة|صفحة)\s+(?:رقم\s+)?([1-9][0-9]{0,3})$/u.exec(s);
 if(page)return [{intent:'navigate_results',args:{page:Number(page[1])}}];
 const knowledge=/^(?:ابحث|دور|فتش)\s+(?:بمعلومات|بمراجع|بمعرفة)\s+الشركة\s+عن\s+(.{2,160})$/u.exec(s);
 if(knowledge)return [{intent:'search_company_knowledge',args:{query:knowledge[1]}}];
 if(/^(?:بس|فقط)\s+(?:ال)?(?:كهربائية|كهرباء)$/u.test(s))
  return [{intent:'filter_results',args:{sector:'electricity'}}];
 if(/^(?:رجع|ارجع)\s+الشاشة\s+(?:للمناقصات|للمناقصة)$/u.test(s))
  return [{intent:'return_to_idle',args:{}}];
 if(/^(?:جهز|حضّر|حضر|رتب)\s+(?:ملفها|حقيبتها|حزمتها)$/u.test(s))return [{intent:'prepare_tender_package',args:{}}];
 if(/^(?:حللها|حلللي اياها)\s+(?:بالتفصيل|تفصيلي|بتفصيل)$/u.test(s))return [{intent:'analyze_tender',args:{extended:true}}];
 if(/^(?:فرجيني|وريني)\s+(?:تحليلها|دراستها)$/u.test(s))return [{intent:'analyze_tender',args:{}}];
 const result=parseIntent(text,session);
 return result.intent==='unknown'?null:[result];
}
/** LLM can resolve read-only intent & whitelisted filters, never choose business tools or IDs. */
export function validateAIInterpretation(obj){
 if(!obj||Object.getPrototypeOf(obj)!==Object.prototype||
   !Object.keys(obj).every(k=>['intent','args','confidence'].includes(k))||
   !READONLY_AI_INTENTS.has(obj.intent)||!obj.args||Object.getPrototypeOf(obj.args)!==Object.prototype||
   typeof obj.confidence!=='number'||obj.confidence<0||obj.confidence>1)return null;
 if(obj.confidence<0.8)return null;
 const args=obj.args;
 if(Object.keys(args).some(k=>!['governorate','sector','query'].includes(k)))return null;
 if(obj.intent!=='search_tenders'&&Object.keys(args).length)return null;
 for(const [k,v] of Object.entries(args)){
  if(typeof v!=='string'||!v.trim()||v.length>(k==='query'?200:80)||/[\u0000-\u001f]/u.test(v))return null;
  if(k==='governorate'&&!govs.has(v))return null;
  if(k==='sector'&&!['electricity','construction','health','water','other'].includes(v))return null;
 }
 return {intent:obj.intent,args:Object.fromEntries(Object.entries(args).map(([k,v])=>[k,v.trim()])),confidence:obj.confidence};
}
