// حسابات شاشة المناقصات بالتطبيق الجديد، بدون DOM ولا شبكة حتى تنفحص لوحدها (tests/app-tenders.test.mjs).
import {normalizeTender} from '../../aqsa-live/src/model.mjs';
import {SCREEN_GOVS} from '../../suhail-app/src/tender-screen-core.mjs';

const text=v=>String(v??'').trim();
const BAGHDAD='Asia/Baghdad';
export const GROUPS=SCREEN_GOVS;
export const NEW_DAYS=2;
export const SORTS=Object.freeze({server:'حسب المنصة',soon:'الأقرب غلق أول',kirkuk:'كركوك أول'});

const isoDay=v=>/^\d{4}-\d{2}-\d{2}/.test(text(v))?text(v).slice(0,10):null;
const todayIso=(now=Date.now())=>new Intl.DateTimeFormat('en-CA',{timeZone:BAGHDAD}).format(now);
/** كم يوم لحد تاريخ (بتوقيت بغداد). null إذا التاريخ ما ينفهم. */
export function daysTo(iso,now=Date.now()){
 const d=isoDay(iso);if(!d)return null;
 return Math.round((Date.parse(d+'T00:00:00Z')-Date.parse(todayIso(now)+'T00:00:00Z'))/86400000);
}
/** المبلغ كرقم صحيح موجب أو null (الخادم يرجّعه نص). */
export function costNumber(v){
 const n=Number(text(v).replace(/[^\d.]/g,''));
 return Number.isFinite(n)&&n>0?n:null;
}
/** مجموعة المحافظة: أي محافظة خارج القائمة تروح «المتبقي» حتى ما تختفي. */
export const groupOf=gov=>GROUPS.includes(gov)?gov:'المتبقي';

/** عنصر الخادم الخام -> عنصر العرض (كل حقول الشاشة القديمة ويه التقييم). null إذا ماكو معرّف. */
export function toListItem(raw){
 const base=normalizeTender(raw);if(!base)return null;
 const pdf=/^https:\/\//.test(text(raw?.pdf_url))?text(raw.pdf_url):'';
 return {...base,
  number:text(raw.number),ministry:text(raw.ministry),subject:text(raw.subject),place:text(raw.place),sub:text(raw.sub),
  cost:costNumber(raw.estimated_cost),currency:text(raw.currency)||'IQD',docPrice:costNumber(raw.document_price),
  publish:isoDay(raw.publish_date),pdf,group:groupOf(base.governorate)};
}
export function toListItems(rawList){
 const out=[],ids=new Set();
 for(const r of Array.isArray(rawList)?rawList:[]){const t=toListItem(r);if(t&&!ids.has(t.id)){ids.add(t.id);out.push(t);}}
 return out;
}
/** «جديد»: نُشرت خلال آخر يومين (بتوقيت بغداد). */
export function isNew(t,now=Date.now()){
 const d=daysTo(t?.publish,now);return d!==null&&d<=0&&d>=-NEW_DAYS;
}
/** المنتهية تنشال مثل الشاشة القديمة؛ اللي بدون تاريخ تبقى. */
export const openOnly=(items,now=Date.now())=>items.filter(t=>{const d=daysTo(t.closing_date,now);return d===null||d>=0;});
export function matches(t,q){
 const s=text(q).toLowerCase();if(!s)return true;
 return [t.title,t.issuer,t.ministry,t.number,t.governorate,t.sub].join(' ').toLowerCase().includes(s);
}
export function counts(items){
 const by=Object.fromEntries(GROUPS.map(g=>[g,0]));
 for(const t of items)by[t.group]=(by[t.group]||0)+1;
 return {all:items.length,by};
}
/** إحصاءات الأعلى: تنغلق خلال 7 أيام، وخلال 3 أيام. */
export function closingStats(items,now=Date.now()){
 let week=0,urgent=0;
 for(const t of items){const d=daysTo(t.closing_date,now);if(d===null||d<0)continue;if(d<=7)week++;if(d<=3)urgent++;}
 return {week,urgent};
}
const closeKey=t=>t.closing_date||'9999-99-99';
/** الفرز: server = ترتيب المنصة، soon = الأقرب غلق، kirkuk = كركوك أول وبعدها الأقرب غلق (ترتيب الشاشة القديمة). */
export function sortItems(items,mode){
 if(mode==='soon')return [...items].sort((a,b)=>closeKey(a).localeCompare(closeKey(b)));
 if(mode==='kirkuk')return [...items].sort((a,b)=>(a.group==='كركوك'?0:1)-(b.group==='كركوك'?0:1)||closeKey(a).localeCompare(closeKey(b)));
 return items;
}
/** القائمة المعروضة: محافظة + بحث + «تناسبنا بس» + فرز. */
export function view(items,{group='',query='',greenOnly=false,sort='server'}={}){
 let out=items.filter(t=>(!group||t.group===group)&&matches(t,query)&&(!greenOnly||t.rating?.color==='green'));
 return sortItems(out,sort);
}
/** نموذج لوحة التفاصيل: [[عنوان، قيمة]] لكل حقل موجود فقط (نفس حقول الشاشة القديمة). */
export function detailRows(t,{money=n=>String(n),now=Date.now()}={}){
 const d=daysTo(t.closing_date,now);
 const cur=t.currency&&t.currency!=='IQD'?t.currency:'';
 const left=d===null?'':d<0?'انتهت':d===0?'تغلق اليوم':d===1?'باقي يوم':'باقي '+d+' يوم';
 return [
  ['المحافظة',t.sub?t.governorate+' ('+t.sub+')':t.governorate],['الرقم',t.number],['النوع',[t.sector!=='قطاع غير محدد'?t.sector:'',t.subject].filter(Boolean).join(' · ')],
  ['الكلفة التخمينية',t.cost?(cur?new Intl.NumberFormat('ar-IQ').format(t.cost)+' '+cur:money(t.cost)):''],
  ['سعر الوثيقة',t.docPrice?money(t.docPrice):''],['مكان شراء الوثائق',t.place],['النشر',t.publish||''],
  ['الغلق',t.closing_date?t.closing_date+(left?' — '+left:''):'']
 ].filter(r=>r[1]);
}
export const itpUrl=id=>/^\d{1,20}$/.test(text(id))?'https://itp.iq/BUSINESS/tenders/'+text(id):'';
/** روابط الوثائق: أي https فعلي بس، بدون تكرار. */
export function docLinks(t){
 const out=[];
 for(const [label,url] of [['إعلان المناقصة (PDF)',t.pdf],['وثائق المناقصة',t.document_url],['المرفقات',t.attachment_url],['ملف',t.file_url]])
  if(url&&!out.some(x=>x.url===url))out.push({label,url});
 return out;
}
