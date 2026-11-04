// شاشة المناقصات داخل سُهيل (منقولة من الشاشة المنفصلة young-mode-6822): حسابات بحتة على بيانات الخادم الموثّقة.
// ماكو شبكة ولا ذكاء اصطناعي هنا؛ الواجهة ترسم اللي يرجع من هذي الدوال.
import {normalizeTenderList,deadline} from '../../aqsa-live/src/model.mjs';
import {summarize} from './dashboard.mjs';
import {normalizeSpeech} from './local-controls.mjs';

export const KIRKUK='كركوك';
export const initialAutoScroll = reducedMotion => !reducedMotion;
export function scrollAdvance(carry,elapsedMs,pixelsPerSecond){
 const accumulated=carry+elapsedMs*pixelsPerSecond/1000;
 const pixels=Math.floor(accumulated);
 return {pixels,carry:accumulated-pixels};
}
// مفاتيح ذاكرة سُهيل (الخادم) ← أسماء المحافظات اللي تجي ويّا المناقصات
export const MEMORY_GOVERNORATES={Kirkuk:'كركوك',Baghdad:'بغداد',Basra:'البصرة',Nineveh:'نينوى','Salah al-Din':'صلاح الدين'};

/** الأرقام الأربعة بالزاوية: المفتوحة، كركوك، خلال أسبوع، خلال 3 أيام. */
export function boardStats(items,now=new Date()){
 const s=summarize(items,now);
 return {open:s.open,kirkuk:s.governorates.find(g=>g.name===KIRKUK)?.count??0,week:s.week,urgent:s.urgent};
}
/** المحافظات بعددها: كركوك أول دائماً، وبعدها الأكثر. */
export function boardGroups(items,now=new Date()){
 const g=summarize(items,now).governorates;
 return [...g.filter(x=>x.name===KIRKUK),...g.filter(x=>x.name!==KIRKUK)];
}
// البحث يساوي «ة» و«ه» لأن الكتابة السريعة والتعرّف على الكلام يخلطن بيناتهن
const fold=s=>normalizeSpeech(s).replace(/ة/gu,'ه');
/** صفوف القائمة: المفتوحة بس، الأقرب غلقاً أول، وبعدها اللي ما إلها موعد. الرقم = ترتيب الصف بالشاشة. */
export function boardRows(items,{governorate='',query='',rating=''}={},now=new Date()){
 const q=fold(query);
 return normalizeTenderList(items)
  .map((t,i)=>({t,i,due:deadline(t,now)}))
  .filter(x=>x.due.days===null||x.due.days>=0)
  .filter(x=>!governorate||x.t.governorate===governorate)
  .filter(x=>!rating||x.t.rating?.color===rating)
  .filter(x=>!q||fold([x.t.title,x.t.issuer,x.t.id,x.t.governorate].join(' ')).includes(q))
  .sort((a,b)=>(a.due.days??1e9)-(b.due.days??1e9)||a.i-b.i)
  .map((x,index)=>({number:index+1,tender:x.t,due:x.due,kirkuk:x.t.governorate===KIRKUK}));
}
/** الشريط السفلي: أقرب المناقصات غلقاً بجملة قصيرة لكل وحدة. */
export function tickerItems(rows,limit=12){
 return rows.filter(r=>r.due.days!==null).slice(0,Math.max(0,limit))
  .map(r=>`${r.tender.governorate}: ${r.tender.title} — ${r.due.label}`);
}
/** العدد بجملة عراقية صحيحة: «مناقصة وحدة»، «مناقصتين»، «3 مناقصات»، «15 مناقصة». */
export function countPhrase(n){
 if(!(n>0))return 'ماكو مناقصات مفتوحة';
 if(n===1)return 'مناقصة وحدة مفتوحة';
 if(n===2)return 'مناقصتين مفتوحات';
 return n<=10?`${n} مناقصات مفتوحة`:`${n} مناقصة مفتوحة`;
}
// كلمات يفهمها الخادم كأوامر ثانية (رفض، طباعة، موافقة، تحليل، كلفة…) أو يشيلها من البحث: ما تدخل بعبارة البحث.
const SERVER_WORDS=new Set(('لا ما مو لات بدون اطبع طبع طباعه طباعة للطابعه للطابعة ارسل دز قدم نفذ افحص جرب اختبر تقرير فحص حاله حالة وين شوضع وضع '+
 'الطابعات طابعات نعم اي ايه موافق اوافق وافقت تمام اوكي ok كتاب خطاب تخويل تفويض تمديد اطاله اطالة طلب ندخل ادخل نشارك مشاركه مشاركة '+
 'جهز حضر رتب ملف حقيبه حقيبة حزمه حزمة الموردين موردين مجهزين التكلفه التكلفة الكلفه الكلفة سعر احسب مستندات وثائق ملفات ارشيف حلللي حلل '+
 'تحليل تفاصيل اشرح هاي هذي دور دورلي ابحث جيب جيبلي اعرض عرض شوف شوفلي عن مناقصات المناقصات مناقصه مناقصة المناقصه المناقصة رقم اليوم '+
 'الجديده الجديدة سهيل كركوك بغداد البصره البصرة نينوي الموصل صلاح الدين الانبار كهرباء الكهرباء كهربائيه كهربائية electricity electrical power').split(' '));
const serverNorm=s=>String(s??'').normalize('NFKC').replace(/[أإآ]/gu,'ا').replace(/ى/gu,'ي').toLowerCase();
/** أطول قطعة متصلة من العنوان (2–6 كلمات) يگدر خادم سُهيل يلگي بيها المناقصة بالبحث بدون ما يفهمها أمر ثاني. */
export function searchPhrase(title){
 const words=String(title??'').normalize('NFKC').split(/\s+/u).filter(Boolean);
 const usable=w=>/^[\p{L}\p{N}]+$/u.test(w)&&!/[\u064b-\u065f\u0670\u0640]/u.test(w)&&w.length>=2&&
  !SERVER_WORDS.has(serverNorm(w))&&!SERVER_WORDS.has(serverNorm(w).replace(/^[بل](?=\p{L}{3})/u,''));
 let best=[],run=[];
 for(const w of [...words,'']){
  if(w&&usable(w)){run.push(w);continue;}
  if(run.length>best.length)best=run;
  run=[];
 }
 const phrase=serverNorm(best.slice(0,6).join(' '));
 if(!phrase||(best.length<2&&phrase.length<4))return '';
 // لازم تطابق العنوان حرفياً مثل ما يطابق الخادم، وإلا ما تنفع
 return serverNorm(title).includes(phrase)?phrase:'';
}
/** نتيجة الخادم (تحليل، كلفة، تفاصيل، حالة) بجمل قصيرة ينطقها سُهيل بدل البطاقة المكتوبة. */
export function spokenSummary(model,{maxRows=6,maxItems=4}={}){
 if(!model||typeof model!=='object')return '';
 const parts=[];
 if(model.title)parts.push(String(model.title));
 for(const [k,v] of (model.rows||[]).slice(0,maxRows))if(v!==undefined&&v!==null&&String(v).trim())parts.push(`${k}: ${v}`);
 for(const l of model.lists||[]){
  const items=(l.items||[]).slice(0,maxItems);
  if(!items.length)continue;
  const more=(l.items.length>items.length)?`، و${l.items.length-items.length} غيرها`:'';
  parts.push(`${l.title}: ${items.join('، ')}${more}`);
 }
 if(model.notes?.[0])parts.push(String(model.notes[0]));
 return parts.join('. ').replace(/\.\./g,'.');
}
/** أوامر صوتية إضافية لواجهة سُهيل (محلية، ما تروح للخادم). */
export function stageCommand(text){
 const s=normalizeSpeech(text).replace(/^(?:يا\s+)?سهيل(?:\s+|$)/u,'').trim();
 if(/^(?:افحص|جرب|اختبر)\s+(?:ال)?صوت$/u.test(s))return {type:'sound_check'};
 if(/^(?:شنو|شني|اقرالي|اقرا|اكو|عندي)\s+(?:ال)?اشعارات$/u.test(s)||/^(?:ال)?اشعارات$/u.test(s))return {type:'notifications'};
 return null;
}
