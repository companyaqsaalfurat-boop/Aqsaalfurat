import {ApiError} from './validation.mjs';
const normalized=t=>t.normalize('NFKC').replace(/[\u064b-\u065f\u0670]/g,'').replace(/[أإآ]/g,'ا').replace(/ى/g,'ي').replace(/[^\p{L}\p{N}\s]/gu,' ').replace(/\s+/g,' ').trim();
const negative = /(?<![\p{L}\p{N}])(?:لا|مو|ما|لات|بدون)(?![\p{L}\p{N}]).{0,50}(?<![\p{L}\p{N}])(?:اطبع|طبع|ارسل|دز|قدم|نفذ)(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])(?:اطبع|طبع|ارسل|دز|قدم)(?![\p{L}\p{N}]).{0,30}(?<![\p{L}\p{N}])(?:لا|مو)(?![\p{L}\p{N}])/u;
export function parseIntent(raw,session={}) {
 if(typeof raw!=='string' || raw.length>2000)throw new ApiError('INVALID_TEXT');
 const s=normalized(raw).replace(/^(?:يا )?سهيل\s+/, '').replace(/[٠-٩]/g,c=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)));
 if(!s)return {intent:'clarification',reason:'empty'};
 // A negated request is never reinterpreted as an affirmative tool call (including reads).
 if(/(?:^|\s)(?:لا|ما|مو|لات|بدون)(?:\s|$)/u.test(s))return {intent:'clarification',reason:'negated_action'};
 if(/^(?:لا|ما|مو|بدون)\s+.*(?:افتح|تفتح|شوف|مناقصات|مناقصة)/u.test(s))return {intent:'clarification',reason:'negated_action'};
 if(/^(?:ارجع للاستعداد|ارجع للمناقصات|رجعلي المناقصات|ارجع لوضع الاستعداد|ارجع للشاشة الرئيسية)$/u.test(s))return {intent:'return_to_idle',args:{}};
 const ordinal=s.replace(/^(?:افتح|شوف)\s+(?:المناقصة\s+)?/u,'');
 if(/^(?:الثانية|الثاني|رقم اثنين|رقم 2|2)$/u.test(ordinal))return {intent:'select_tender',args:{index:1}};
 if(/^(?:الاول|الاولي|رقم واحد|رقم 1|1)$/u.test(ordinal))return {intent:'select_tender',args:{index:0}};
 if(/^(?:حللها|حلللي اياها)$/u.test(s))return {intent:'analyze_tender',args:{}};
 if(/^(?:شكد تكلف|احسب تكلفتها|احسب كلفتها)$/u.test(s))return {intent:'estimate_cost',args:{}};
 if(negative.test(s))return {intent:'clarification',reason:'negated_action'};
 if(/(?<![\p{L}\p{N}])(?:افحص|جرب|اختبر)(?![\p{L}\p{N}])/u.test(s)&&/(?<![\p{L}\p{N}])(?:اتصال|ربط)(?![\p{L}\p{N}])/u.test(s)&&/(?<![\p{L}\p{N}])(?:اللابتوب|الجهاز|الحاسبة)(?![\p{L}\p{N}])/u.test(s))return {intent:'check_laptop_connection',args:{}};
 if(/(?<![\p{L}\p{N}])(?:تقرير|افحص|فحص)(?![\p{L}\p{N}])/u.test(s)&&/(?<![\p{L}\p{N}])حالة(?![\p{L}\p{N}])/u.test(s)&&/(?<![\p{L}\p{N}])(?:اللابتوب|الحاسبة|الجهاز)(?![\p{L}\p{N}])/u.test(s))return {intent:'device_report',args:{kind:'status'}};
 if(/(?<![\p{L}\p{N}])(?:الطابعات|طابعات)(?![\p{L}\p{N}])/u.test(s))return {intent:'device_report',args:{kind:'printers'}};
 if(/^(?:يا اقصى |يا اقصي |يا سهيل )?(?:نعم|اي|ايه|موافق|اوافق|وافقت|تمام|اوكي|ok|نعم موافق|اي موافق|موافق نعم)$/u.test(s))return {intent:'voice_approval',args:{}};
 if(/(?:^|\s)(?:حالة|وين|شوضع)\s*(?:اللابتوب|الحاسبة|الجهاز)/u.test(s))return {intent:'get_laptop_status',args:{}};
 if(/(?:^|\s)(?:حالة|وضع|وين)\s*(?:الطلب|المهمة|العملية|الشغل)/u.test(s))return {intent:'get_job_status',args:{}};
 if(/(?<![\p{L}\p{N}])(?:اطبع|طباعة|للطابعة)(?![\p{L}\p{N}])/u.test(s))return {intent:'request_print',args:{}};
 if(/(?<![\p{L}\p{N}])(?:كتاب|خطاب)\s+(?:تخويل|تفويض)(?![\p{L}\p{N}])/u.test(s))return {intent:'create_authorization_letter_draft',args:{}};
 if(/(?<![\p{L}\p{N}])(?:تمديد|اطالة)(?![\p{L}\p{N}])/u.test(s)&&/(?<![\p{L}\p{N}])(?:كتاب|طلب)(?![\p{L}\p{N}])/u.test(s))return {intent:'create_extension_request_draft',args:{}};
 if(/(?<![\p{L}\p{N}])(?:ندخل|ادخل|نشارك|مشاركة)(?![\p{L}\p{N}])/u.test(s) && /(?<![\p{L}\p{N}])(?:مناقصة|المناقصة|بيها)(?![\p{L}\p{N}])/u.test(s))return {intent:'enter_tender',args:{}};
 if(/(?<![\p{L}\p{N}])(?:جهز|حضر|رتب)(?![\p{L}\p{N}])/u.test(s)&&/(?<![\p{L}\p{N}])(?:ملف|حقيبة|حزمة)(?![\p{L}\p{N}])/u.test(s)&&/(?<![\p{L}\p{N}])(?:مناقصة|العطاء)(?![\p{L}\p{N}])/u.test(s))return {intent:'prepare_tender_package',args:{}};
 if(/(?<![\p{L}\p{N}])(?:الموردين|موردين|مجهزين)(?![\p{L}\p{N}])/u.test(s))return {intent:'search_suppliers',args:{}};
 if(/(?<![\p{L}\p{N}])(?:التكلفة|الكلفة|سعر|احسب)(?![\p{L}\p{N}])/u.test(s))return {intent:'estimate_cost',args:{}};
 if(/(?<![\p{L}\p{N}])(?:مستندات|وثائق|ملفات|ارشيف)(?![\p{L}\p{N}])/u.test(s))return {intent:'search_documents',args:{}};
 if(/(?<![\p{L}\p{N}])(?:حلللي|حلل|تحليل|تفاصيل|اشرح)(?![\p{L}\p{N}])/u.test(s)&&/(?<![\p{L}\p{N}])(?:المناقصة|مناقصة|هاي|هذي)(?![\p{L}\p{N}])/u.test(s))return {intent:/(?<![\p{L}\p{N}])(?:حلللي|حلل|تحليل)(?![\p{L}\p{N}])/u.test(s)?'analyze_tender':'get_tender_details',args:{}};
 if(/(?:^|\s)(?:مناقصات|مناقصة|المناقصات)(?:\s|$)/u.test(s)) {
   const names=[['Kirkuk','كركوك'],['Baghdad','بغداد'],['Basra','البصرة'],['Nineveh','نينوي|الموصل'],['Salah al-Din','صلاح الدين'],['الأنبار','الانبار']];
   const governorate=names.find(([,name])=>new RegExp('(?:^|\\s)(?:ب|ل)?(?:'+name+')(?:\\s|$)','u').test(s))?.[0];
   const sector=/(?:^|\s)(?:ال)?(?:كهرباء|كهربائية|electricity|electrical|power)(?:\s|$)/iu.test(s)?'electricity':null;
   // Remove only reviewed command/filter words. Remaining text narrows the query rather than broadening it.
   const ignored=new Set(['دور','دورلي','ابحث','جيب','جيبلي','اعرض','عرض','شوف','شوفلي','عن','مناقصات','المناقصات','مناقصة','المناقصة','رقم','اليوم','الجديدة']);
   const govWords=new Set(names.filter(([name])=>name===governorate).flatMap(([,words])=>words.split('|').flatMap(x=>x.split(' '))).flatMap(x=>[x,'ب'+x,'ل'+x]));
   const query=s.split(' ').filter(w=>!ignored.has(w)&&!govWords.has(w)&&!(sector&&/^(?:ال)?(?:كهرباء|كهربائية|electricity|electrical|power)$/iu.test(w))).join(' ');
   if(query.length>200)return {intent:'clarification',args:{},reason:'query_too_long'};
   return {intent:'search_tenders',args:{...(governorate?{governorate}:{}),...(sector?{sector}:{}),...(query?{query}:{})}};
 }
 if(/^(?:الثانية|الثاني|رقم اثنين|2)$/u.test(s))return {intent:'select_tender',args:{index:1}};
 if(/^(?:الاول|الاولي|الاولى|رقم واحد|1)$/u.test(s))return {intent:'select_tender',args:{index:0}};
 if(/(?<![\p{L}\p{N}])(?:هاي المناقصة|هذي المناقصة)(?![\p{L}\p{N}])/u.test(s))return {intent:session.selectedTenderId?'get_tender_details':'clarification',args:{},reason:session.selectedTenderId?undefined:'missing_context'};
 return {intent:'unknown',args:{}};
}
export const LLM_ALLOWED_INTENTS = new Set(['search_tenders','get_tender_details','analyze_tender','estimate_cost','search_suppliers','search_documents','get_job_status','get_laptop_status','create_authorization_letter_draft','create_extension_request_draft','prepare_tender_package','request_print','enter_tender','clarification']);
export function safeAiIntent(result) {
 if (!result || Object.getPrototypeOf(result)!==Object.prototype || !LLM_ALLOWED_INTENTS.has(result.intent)) return {intent:'clarification',args:{}};
 if(result.args && (Object.getPrototypeOf(result.args)!==Object.prototype||Object.keys(result.args).some(k=>!['governorate','sector','query'].includes(k)))) return {intent:'clarification',args:{}};
 const args=result.args??{};
 if(args.governorate!==undefined&&!['Kirkuk','Baghdad','Basra','Nineveh','Salah al-Din','الأنبار'].includes(args.governorate))return {intent:'clarification',args:{}};
 if(Object.entries(args).some(([k,v])=>typeof v!=='string'||!v.trim()||v.length>(k==='query'?200:80)||/[\u0000-\u001f]/u.test(v)))return {intent:'clarification',args:{}};
 return {intent:result.intent,args:Object.fromEntries(Object.entries(args).map(([k,v])=>[k,v.trim()]))};
}
