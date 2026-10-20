import {ApiError} from './validation.mjs';
const normalized=t=>t.normalize('NFKC').replace(/[\u064b-\u065f\u0670]/g,'').replace(/[أإآ]/g,'ا').replace(/ى/g,'ي').replace(/[^\p{L}\p{N}\s]/gu,' ').replace(/\s+/g,' ').trim();
const negative = /(?<![\p{L}\p{N}])(?:لا|مو|ما|لات|بدون)(?![\p{L}\p{N}]).{0,50}(?<![\p{L}\p{N}])(?:اطبع|طبع|ارسل|دز|قدم|نفذ)(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])(?:اطبع|طبع|ارسل|دز|قدم)(?![\p{L}\p{N}]).{0,30}(?<![\p{L}\p{N}])(?:لا|مو)(?![\p{L}\p{N}])/u;
export function parseIntent(raw,session={}) {
 if(typeof raw!=='string' || raw.length>2000)throw new ApiError('INVALID_TEXT');
 const s=normalized(raw);
 if(!s)return {intent:'clarification',reason:'empty'};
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
 if(/(?<![\p{L}\p{N}])(?:مناقصات|مناقصة|المناقصات)(?![\p{L}\p{N}])/u.test(s)&&/(?<![\p{L}\p{N}])(?:شوف|دور|ابحث|جيب|عرض|اعرض|كركوك|بغداد|البصرة|نينوى|نينوي|الموصل|صلاح)(?![\p{L}\p{N}])/u.test(s)) {
   let governorate=/(?<![\p{L}\p{N}])(?:نينوى|نينوي|الموصل)(?![\p{L}\p{N}])/u.test(s)?'Nineveh':/(?<![\p{L}\p{N}])صلاح الدين(?![\p{L}\p{N}])/u.test(s)?'Salah al-Din':/(?<![\p{L}\p{N}])كركوك(?![\p{L}\p{N}])/u.test(s)?'Kirkuk':/(?<![\p{L}\p{N}])بغداد(?![\p{L}\p{N}])/u.test(s)?'Baghdad':/(?<![\p{L}\p{N}])البصرة(?![\p{L}\p{N}])/u.test(s)?'Basra':null;
   return {intent:'search_tenders',args:{...(governorate?{governorate}:{})}};
 }
 if(/^(?:الثانية|الثاني|رقم اثنين|2)$/u.test(s))return {intent:'select_tender',args:{index:1}};
 if(/^(?:الاول|الاولي|الاولى|رقم واحد|1)$/u.test(s))return {intent:'select_tender',args:{index:0}};
 if(/(?<![\p{L}\p{N}])(?:هاي المناقصة|هذي المناقصة)(?![\p{L}\p{N}])/u.test(s))return {intent:session.selectedTenderId?'get_tender_details':'clarification',args:{},reason:session.selectedTenderId?undefined:'missing_context'};
 return {intent:'unknown',args:{}};
}
export const LLM_ALLOWED_INTENTS = new Set(['search_tenders','get_tender_details','analyze_tender','estimate_cost','search_suppliers','search_documents','get_job_status','get_laptop_status','create_authorization_letter_draft','create_extension_request_draft','prepare_tender_package','request_print','enter_tender','clarification']);
export function safeAiIntent(result) {
 if (!result || Object.getPrototypeOf(result)!==Object.prototype || !LLM_ALLOWED_INTENTS.has(result.intent)) return {intent:'clarification',args:{}};
 if(result.args && (Object.getPrototypeOf(result.args)!==Object.prototype||Object.keys(result.args).some(k=>!['governorate'].includes(k)))) return {intent:'clarification',args:{}};
 const gov=result.args?.governorate;
 if(gov!==undefined && !['Kirkuk','Baghdad','Basra','Nineveh','Salah al-Din'].includes(gov))return {intent:'clarification',args:{}};
 return {intent:result.intent,args:gov?{governorate:gov}:{}};
}
