// حسابات شاشة المناقصات بدون شبكة ولا صفحة، حتى تنفحص لوحدها.
export const SCREEN_GOVS=['كركوك','نينوى','صلاح الدين','بغداد','مركزي','المتبقي'];
const GOV_AR={Kirkuk:'كركوك',Baghdad:'بغداد',Nineveh:'نينوى','Salah al-Din':'صلاح الدين'};
const text=v=>String(v??'').trim();
const https=v=>/^https:\/\//.test(text(v))?text(v):'';

/** يحوّل مناقصة خادم سُهيل لشكل الشاشة. أي محافظة خارج القائمة تروح «المتبقي» حتى ما تختفي. */
export function toScreenItem(raw){
 const gov=GOV_AR[raw?.governorate]??text(raw?.governorate);
 return {id:text(raw?.id),title:text(raw?.title),entity:text(raw?.issuer),ministry:text(raw?.ministry),
  number:text(raw?.number),type:text(raw?.sector),subject:text(raw?.subject),place:text(raw?.place),
  cost:text(raw?.estimated_cost),cur:text(raw?.currency)||'IQD',doc:text(raw?.document_price),
  publish:text(raw?.publish_date),close:text(raw?.closing_date),gov:SCREEN_GOVS.includes(gov)?gov:'المتبقي',
  sub:text(raw?.sub),pdf:https(raw?.pdf_url)};
}

/** الشاشة تفتح على المحافظة أو الرقم اللي طلبه المستخدم من سُهيل. */
export function screenStart(search){
 const p=new URLSearchParams(search),gov=text(p.get('gov')),open=Number(p.get('open'));
 return {gov:SCREEN_GOVS.includes(gov)?gov:'الكل',open:Number.isSafeInteger(open)&&open>0?open:0};
}

const FIT={high:'مناسبة',medium:'متوسطة',low:'ضعيفة'};
/** نص حالة «ادرسها الليلة» لمناقصة (عراقي قصير). يرجع نص عادي فقط، وتنعرض بـ textContent. */
export function batchStateText(entry){
 if(!entry)return '';
 if(entry.state==='queued')return entry.note==='budget'?'ما انرسلت: السقف. تبقى بالطابور للّيلة الجاية':'بالطابور، تنرسل الليلة';
 if(entry.state==='sent')return 'انرسلت للدراسة، تنتظر النتيجة';
 if(entry.state==='done'){
  const fit=FIT[entry.fit]?'الملاءمة: '+FIT[entry.fit]:'جاهزة';
  return 'جاهزة · '+fit+(entry.reason?' · '+String(entry.reason).slice(0,300):'');
 }
 if(entry.state==='failed'&&entry.note==='uncertain')return 'ما معروف انرسلت لو لا (ممكن انحسبت). لا تعيدها قبل ما حارث يتأكد';
 if(entry.state==='failed')return 'فشلت الدراسة، دوس الزر حتى تنعاد';
 return '';
}
/** رد الزر (POST) أو خطأه بالعراقي. */
export function batchReplyText(res){
 if(res?.ok&&res.already)return 'هاي المناقصة موجودة بالطابور من قبل';
 if(res?.ok)return 'انضافت لدراسة الليلة';
 const m={BATCH_NOT_READY:'الميزة ما مفعّلة بعد',BATCH_QUEUE_FULL:'طابور الليلة ممتلئ، جرّب باجر',TENDER_NOT_FOUND:'ما لكيت المناقصة',NOT_AUTHORIZED:'ما عندك صلاحية'};
 return m[res?.error]||'ما اشتغل الطلب، جرّب مرة ثانية';
}
