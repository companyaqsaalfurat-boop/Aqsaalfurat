// المناقصات: بحث واحد، محافظات، وقائمة. نفس API الشاشة القديمة (/api/aqsa/v1/tenders) ونفس تنقية البيانات.
import {get,errorText,AuthRequired} from './http.mjs';
import {normalizeTenderList} from '/aqsa-live/src/model.mjs';
import {el,icon,loading,errorBox,num,whenText,daysUntil} from './ui.mjs';

const PAGE=25;
/** آخر مناقصات انشافت، حتى صفحة المناقصة تعرض الأساس حتى لو ما بالسجل بعد. */
export const seen=new Map();
const state={query:'',governorate:'',items:[],page:0,next:null,total:0,governorates:[],greenOnly:false,soonFirst:false};
const RATING={green:{cls:'ok',label:'تناسبنا'},yellow:{cls:'warn',label:'تحتاج نظرة'},red:{cls:'bad',label:'ما تناسبنا'}};

async function load(page){
 const qs=new URLSearchParams({page:String(page),page_size:String(PAGE)});
 if(state.query)qs.set('query',state.query);
 if(state.governorate)qs.set('governorate',state.governorate);
 const data=await get('/api/aqsa/v1/tenders?'+qs);
 const items=normalizeTenderList(Array.isArray(data?.items)?data.items:[]);
 for(const t of items)seen.set(t.id,t);
 state.items=page===0?items:[...state.items,...items];
 state.page=page;state.next=Number.isSafeInteger(data?.next_page)?data.next_page:null;
 state.total=Number.isSafeInteger(data?.total)?data.total:state.items.length;
 if(Array.isArray(data?.governorates))state.governorates=data.governorates.filter(g=>typeof g==='string').slice(0,20);
}
function row(t){
 const r=t.rating?RATING[t.rating.color]:null,days=daysUntil(t.closing_date);
 return el('a',{class:'row',href:'#/tender/'+encodeURIComponent(t.id)},
  el('span',{class:'dot '+(r?.cls||''),'aria-label':r?.label||'بدون تقييم'}),
  el('div',{class:'txt'},el('div',{class:'t'},t.title),
   el('div',{class:'s'},[t.issuer||t.governorate,days!==null?(days<0?'انغلقت':'تنغلق '+whenText(days)):''].filter(Boolean).join(' · '))),
  icon('go',22,'go'));
}

export async function renderTenders(){
 const list=el('div',{class:'list'}),more=el('button',{class:'btn ghost more-btn',type:'button',hidden:true},'اعرض أكثر');
 const info=el('p',{class:'meta mt8',role:'status'});
 const filters=el('div',{class:'filters',role:'group','aria-label':'المحافظة'});
 const toggles=el('div',{class:'filters',role:'group','aria-label':'فرز'});
 const input=el('input',{type:'search',placeholder:'دوّر… مثلاً: كهرباء، كركوك، صيانة','aria-label':'دوّر بالمناقصات',value:state.query,maxlength:200});
 const app=el('div',{class:'app'},el('div',{class:'title'},el('h1',{},'المناقصات'),el('p',{},'من منصة المناقصات، تتحدث كل نص ساعة')),
  el('label',{class:'search'},icon('search',24,'c-ink3'),input),filters,toggles,el('section',{class:'section'},info,list,more));

 const paintFilters=()=>filters.replaceChildren(...['',...state.governorates].map(g=>
  el('button',{type:'button',class:state.governorate===g?'on':'','aria-pressed':String(state.governorate===g),
   on:{click:()=>{state.governorate=g;refresh();}}},g||'الكل')));
 const paint=()=>{
  paintFilters();
  let shown=state.greenOnly?state.items.filter(t=>t.rating?.color==='green'):state.items;
  if(state.soonFirst)shown=[...shown].sort((a,b)=>(a.closing_date||'9999').localeCompare(b.closing_date||'9999'));
  list.hidden=!shown.length;
  list.replaceChildren(...shown.map(row));
  toggles.replaceChildren(
   el('button',{type:'button',class:state.greenOnly?'on':'','aria-pressed':String(state.greenOnly),on:{click:()=>{state.greenOnly=!state.greenOnly;paint();}}},'🟢 تناسبنا بس'),
   el('button',{type:'button',class:state.soonFirst?'on':'','aria-pressed':String(state.soonFirst),on:{click:()=>{state.soonFirst=!state.soonFirst;paint();}}},'الأقرب غلق أول'));
  info.textContent=state.items.length?`${num(state.total)} مناقصة`:'ماكو مناقصات بهالبحث.';
  more.hidden=state.next===null;
 };
 const refresh=async()=>{
  list.replaceChildren(loading(3));list.hidden=false;info.textContent='';
  try{await load(0);paint();}
  catch(e){if(e instanceof AuthRequired)throw e;list.replaceChildren(errorBox(errorText(e),refresh));}
 };
 let timer=0;
 input.addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(()=>{state.query=input.value.trim().slice(0,200);refresh();},350);});
 more.addEventListener('click',async()=>{
  more.disabled=true;
  try{await load(state.next);paint();}catch(e){info.textContent=errorText(e);}
  finally{more.disabled=false;}
 });
 if(state.items.length)paint();else{await load(0).then(paint).catch(e=>{if(e instanceof AuthRequired)throw e;list.replaceChildren(errorBox(errorText(e),refresh));});}
 return app;
}
