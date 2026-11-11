// حسابات صفحة «مشروع مناقصة» (المرحلة 1، قراءة فقط) بدون DOM حتى تنفحص لوحدها.
export const SECTION_TITLES=Object.freeze({
 study:'الدراسة',decision:'القرار',pricing:'التسعير',package:'الحزمة والمدقق',approvals:'الموافقات',print:'الطباعة',
 files:'الملفات',evidence:'المراجع',archive:'الأرشيف',deadlines:'المواعيد والكفالات',ai_cost:'كلفة الذكاء',night:'دراسة الليل'});
// ترتيب الصفحة من فوك لجوه (الرأس والخطوة التالية والتنبيهات تنرسم قبلها). المفتوحة افتراضياً: الدراسة والقرار والتسعير.
export const SECTION_ORDER=Object.freeze(['study','decision','pricing','package','approvals','print','files','evidence','archive','deadlines','night','ai_cost']);
export const OPEN_BY_DEFAULT=Object.freeze(new Set(['study','decision','pricing']));
const DISABLED_AR={flag_off:'مطفي',missing_binding:'مو مربوط بعد',missing_table:'ما جاهز بعد (ينقصه جدول)',not_authorized:'ما عندك صلاحية',not_wired:'مو مربوط بعد'};
const EMPTY_AR={no_data:'ماكو بيانات',not_linked:'مو مربوط بهذي المناقصة بعد',no_version:'ماكو نسخة تسعير'};
const STAGE_AR={seen:'مشوفة',rated:'مقيّمة',studied:'مدروسة',decided:'قرار',built:'حزمة مبنية',submitted:'مقدّمة',opened:'مفتوحة',won:'ربحنا',lost:'خسرنا',cancelled:'ملغاة'};
export const stageLabel=s=>STAGE_AR[s]??String(s??'—');

/** سطر الحالة لقسم ما فيه بيانات: مطفي/ما عندك صلاحية/فارغ/خطأ. null = القسم فيه بيانات (يرسمه الكود). */
export function stateLine(section){
 if(!section||typeof section!=='object')return 'غير متوفر';
 if(section.state==='disabled')return DISABLED_AR[section.reason]??'مطفي';
 if(section.state==='empty'&&!(Array.isArray(section.items)&&section.items.length))return EMPTY_AR[section.reason]??'ماكو بيانات';
 if(section.state==='error')return 'تعذّر تحميل هذا القسم';
 return null;
}
export function formatIqd(n,locale='ar-IQ'){return Number.isFinite(n)?new Intl.NumberFormat(locale).format(n)+' د.ع':'—';}
export function formatDate(sec){return Number.isFinite(sec)&&sec>0?new Date(sec*1000).toISOString().slice(0,10):'—';}
export function daysText(days){
 if(!Number.isFinite(days))return '';
 return days<0?'انتهى الغلق':days===0?'الغلق اليوم':'باقي '+days+' يوم';
}
/** تنبيهات حمراء بالأعلى: انحراف ≥20%، القرار مو ساري، غلق قريب (≤3 أيام). عرض بس. */
export function alertsFor(body){
 const out=[],s=body?.sections??{};
 if(s.pricing?.state==='ok'&&s.pricing.band==='excluded')out.push('انحراف السعر عن التخميني '+s.pricing.deviation_pct+'% (≥20%): العطاء يُستبعد');
 else if(s.pricing?.state==='ok'&&s.pricing.band==='warn')out.push('انحراف السعر عن التخميني '+s.pricing.deviation_pct+'% (اقتراب من حد 20%)');
 if(s.decision?.state==='ok'&&s.decision.decision==='enter'&&!s.decision.package_authorized)out.push('قرار «ندخل» مو ساري: '+(s.decision.reason??''));
 const d=s.deadlines?.days_left;
 if(s.deadlines?.state==='ok'&&Number.isFinite(d)&&d>=0&&d<=3)out.push('الغلق قريب: '+daysText(d));
 return out;
}
