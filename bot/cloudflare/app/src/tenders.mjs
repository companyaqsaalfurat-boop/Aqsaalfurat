// المناقصات: شاشة المناقصات القديمة (suhail-app/tenders.html + tender-screen.mjs) منقولة كاملة هنا بالتصميم الجديد.
// جرد ميزات الشاشة القديمة ووينها هسة:
//  - البيانات من /api/aqsa/v1/tenders (كل الصفحات لحد 1000) .......... load() هنا (page_size=100، حد 10 صفحات مثل القديمة)
//  - تنشال المنتهية وتنفرز: كركوك أول ثم الأقرب غلق ................ tender-model.mjs openOnly/sortItems (زر «كركوك أول»)
//  - عدادات: الكل، كركوك، تنغلق خلال 7 أيام، خلال 3 أيام ........... stats (closingStats) + عدد كل محافظة بزرها
//  - شريط المحافظات ويه العدد (كركوك، نينوى، صلاح الدين، بغداد، مركزي، المتبقي) ... paintFilters()
//  - بحث بالعنوان والجهة والوزارة والرقم والمحافظة ............... matches() بنفس الحقول
//  - الصف: وسم المحافظة/القسم، العنوان، الجهة، الرقم، الكلفة، موعد الغلق ملوّن ... row()
//  - لوحة التفاصيل (رقم، جهة، محافظة، نوع، كلفة وعملة، سعر وثيقة، مكان الشراء، نشر، غلق، رابط المنصة، PDF) ... tender.mjs headCard() من detailRows()
//  - «ادرسها الليلة» (طابور الدراسة الليلي) ............................ tender.mjs batchBlock()
//  - تحديث يدوي + تلقائي كل 5 دقايق وعند الرجوع للصفحة ............ زر «حدّث» + silentRefresh()
//  - التقييم 🟢🟡🔴 وأسبابه (الجديد بالتطبيق الجديد) ................. النقطة والتسمية بالصف، والأسباب بصفحة المناقصة
//  - «جديد» (منشورة خلال يومين) ........................................... isNew() شارة بالصف
//  - غير منقولة عمداً: شاشة العرض الكبيرة (ساعة، تمرير تلقائي، شريط أخبار، ملء الشاشة، مظهر غامق، تنصيب) لأنها لشاشة معلقة بالمكتب مو للموبايل؛ وساعة الغلق لأن الخادم يرجّع التاريخ بدون وقت.
import {get,errorText,AuthRequired} from './http.mjs';
import {el,icon,loading,errorBox,num,money,whenText} from './ui.mjs';
import {toListItems,toListItem,openOnly,view,counts,closingStats,isNew,daysTo,SORTS} from './tender-model.mjs';

const PAGE=100,MAX_PAGES=10,REFRESH_MS=5*60000;
/** آخر مناقصات انشافت، حتى صفحة المناقصة تعرض الأساس حتى لو ما بالسجل بعد. */
export const seen=new Map();
const state={items:[],query:'',group:'',greenOnly:false,sort:'server',at:0};
const RATING={green:{cls:'ok',label:'تناسبنا'},yellow:{cls:'warn',label:'تحتاج نظرة'},red:{cls:'bad',label:'ما تناسبنا'}};
export const ratingInfo=c=>RATING[c]||null;

async function fetchAll(){
 let raw=[];
 for(let page=0;page<MAX_PAGES;page++){
  const data=await get('/api/aqsa/v1/tenders?page='+page+'&page_size='+PAGE);
  raw=raw.concat(Array.isArray(data?.items)?data.items:[]);
  if(!Number.isSafeInteger(data?.next_page))break;
 }
 return raw;
}
async function load(){
 const items=toListItems(await fetchAll());
 for(const t of items)seen.set(t.id,t);
 state.items=openOnly(items);state.at=Date.now();
}
/** مناقصة وحدة بمعرّفها (لصفحة المناقصة إذا ما انشافت بالقائمة). null إذا ماكو. */
export async function findTender(id){
 if(seen.has(id))return seen.get(id);
 try{
  const data=await get('/api/aqsa/v1/tenders?query='+encodeURIComponent(id)+'&page_size=25');
  for(const r of Array.isArray(data?.items)?data.items:[]){const t=toListItem(r);if(t)seen.set(t.id,t);}
 }catch(e){if(e instanceof AuthRequired)throw e;}
 return seen.get(id)||null;
}
const clock=at=>at?new Intl.DateTimeFormat('ar-IQ',{timeZone:'Asia/Baghdad',hour:'2-digit',minute:'2-digit',hour12:false}).format(at):'';

function row(t){
 const r=RATING[t.rating?.color]||null,d=daysTo(t.closing_date);
 const closing=d===null?'':d<0?'انغلقت':'تنغلق '+whenText(d);
 const tone=d!==null&&d<=3?'bad':d!==null&&d<=7?'warn':'';
 return el('a',{class:'row',href:'#/tender/'+encodeURIComponent(t.id)},
  el('span',{class:'dot '+(r?.cls||''),'aria-label':r?.label||'بدون تقييم'}),
  el('div',{class:'txt'},
   el('div',{class:'t'},isNew(t)?el('span',{class:'newb'},'جديد'):null,t.title),
   el('div',{class:'s'},[t.issuer,t.sub||t.governorate,t.number?'رقم '+t.number:''].filter(Boolean).join(' · ')),
   el('div',{class:'s'},[r?el('b',{class:'rt '+r.cls},r.label):null,t.cost?'التخميني '+money(t.cost):null,
    closing?el('span',{class:'cl '+tone},closing):null].filter(Boolean).flatMap((x,i)=>i?[' · ',x]:[x]))),
  icon('go',22,'go'));
}

export async function renderTenders(){
 const list=el('div',{class:'list'});
 const info=el('p',{class:'meta mt8',role:'status'}),stats=el('div',{class:'status four'});
 const filters=el('div',{class:'filters',role:'group','aria-label':'المحافظة'});
 const toggles=el('div',{class:'filters',role:'group','aria-label':'فرز'});
 const input=el('input',{type:'search',placeholder:'دوّر… مثلاً: كهرباء، كركوك، صيانة','aria-label':'دوّر بالمناقصات',value:state.query,maxlength:200});
 const refreshBtn=el('button',{class:'btn ghost',type:'button'},'حدّث الآن');
 const app=el('div',{class:'app'},el('div',{class:'title'},el('h1',{},'المناقصات'),el('p',{},'من منصة المناقصات، تتحدث كل نص ساعة')),
  el('label',{class:'search'},icon('search',24,'c-ink3'),input),stats,filters,toggles,
  el('section',{class:'section'},el('div',{class:'updbar'},info,refreshBtn),list));

 const paint=()=>{
  const c=counts(state.items),cs=closingStats(state.items);
  stats.replaceChildren(
   el('div',{},el('b',{},num(c.all)),'مفتوحة'),el('div',{},el('b',{},num(c.by['كركوك']||0)),'كركوك'),
   el('div',{},el('b',{},num(cs.week)),'تنغلق بأسبوع'),el('div',{},el('b',{},num(cs.urgent)),'تنغلق بـ٣ أيام'));
  stats.hidden=!state.items.length;
  filters.replaceChildren(...[['',c.all],...Object.entries(c.by).filter(([,n])=>n>0)].map(([g,n])=>
   el('button',{type:'button',class:state.group===g?'on':'','aria-pressed':String(state.group===g),
    on:{click:()=>{state.group=g;paint();}}},g||'الكل',el('i',{class:'cnt'},num(n)))));
  const shown=view(state.items,state);
  list.hidden=!shown.length;
  list.replaceChildren(...shown.map(row));
  const sortBtn=key=>el('button',{type:'button',class:state.sort===key?'on':'','aria-pressed':String(state.sort===key),
   on:{click:()=>{state.sort=state.sort===key?'server':key;paint();}}},SORTS[key]);
  toggles.replaceChildren(
   el('button',{type:'button',class:state.greenOnly?'on':'','aria-pressed':String(state.greenOnly),on:{click:()=>{state.greenOnly=!state.greenOnly;paint();}}},'🟢 تناسبنا بس'),
   sortBtn('soon'),sortBtn('kirkuk'));
  info.textContent=state.items.length?(num(shown.length)+' مناقصة'+(state.at?' · آخر تحديث '+clock(state.at):'')):'';
  if(!shown.length&&state.items.length)list.replaceChildren();
  if(!shown.length)info.textContent=state.items.length?'ماكو مناقصات بهالاختيار.':'ماكو مناقصات مفتوحة هسة.';
 };
 const refresh=async()=>{
  list.replaceChildren(loading(3));list.hidden=false;info.textContent='';
  try{await load();paint();}
  catch(e){if(e instanceof AuthRequired)throw e;list.replaceChildren(errorBox(errorText(e),refresh));}
 };
 // تحديث هادي: ما نمسح القائمة، وإذا فشل نبقي القديمة ونكتب السبب.
 let busy=false;
 const silentRefresh=async()=>{
  if(busy)return;busy=true;refreshBtn.disabled=true;
  try{await load();paint();}catch(e){if(!(e instanceof AuthRequired))info.textContent='ما اشتغل التحديث: '+errorText(e);}
  finally{busy=false;refreshBtn.disabled=false;}
 };
 refreshBtn.addEventListener('click',silentRefresh);
 let timer=0;
 input.addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(()=>{state.query=input.value.trim().slice(0,200);paint();},250);});
 // تحديث تلقائي كل 5 دقايق وهل الصفحة ظاهرة؛ يوكف لمن تطلع الشاشة من الصفحة.
 const tick=setInterval(()=>{if(!app.isConnected){clearInterval(tick);return;}if(!document.hidden)silentRefresh();},REFRESH_MS);
 const onVis=()=>{if(!app.isConnected){document.removeEventListener('visibilitychange',onVis);return;}if(!document.hidden&&Date.now()-state.at>60000)silentRefresh();};
 document.addEventListener('visibilitychange',onVis);
 if(state.items.length){paint();if(Date.now()-state.at>60000)silentRefresh();}
 else await load().then(paint).catch(e=>{if(e instanceof AuthRequired)throw e;list.replaceChildren(errorBox(errorText(e),refresh));});
 return app;
}
