// أدوات الواجهة: كل النص يدخل بـ textContent أو كعقد نص (ماكو HTML من بيانات الخادم).
export const $=id=>document.getElementById(id);
const SVG='http://www.w3.org/2000/svg';

/** el('div',{class:'x',href:'#',on:{click}},'نص',child) */
export function el(tag,attrs={},...kids){
 const x=document.createElement(tag);
 for(const [k,v] of Object.entries(attrs||{})){
  if(v===undefined||v===null||v===false)continue;
  if(k==='class')x.className=v;
  else if(k==='on')for(const [ev,fn] of Object.entries(v))x.addEventListener(ev,fn);
  else if(k==='dataset')Object.assign(x.dataset,v);
  else x.setAttribute(k,v===true?'':String(v));
 }
 for(const kid of kids.flat()){
  if(kid===null||kid===undefined||kid===false)continue;
  x.append(kid instanceof Node?kid:String(kid));
 }
 return x;
}
export function icon(name,size=22,cls=''){
 const s=document.createElementNS(SVG,'svg');
 s.setAttribute('width',size);s.setAttribute('height',size);s.setAttribute('aria-hidden','true');
 if(cls)s.setAttribute('class',cls);
 const u=document.createElementNS(SVG,'use');u.setAttribute('href','#i-'+name);s.append(u);
 return s;
}

let toastTimer=0;
export function toast(text,{bad=false,ms=4000}={}){
 const t=$('toast');t.textContent=text;t.classList.toggle('bad',bad);t.hidden=false;
 clearTimeout(toastTimer);toastTimer=setTimeout(()=>{t.hidden=true;},ms);
}

/** نافذة تأكيد من تحت. ترجع {ok, note}. الزر الأساسي ما ينضغط مرتين. */
export function confirmSheet({title,text,okLabel,okClass='primary',note=false,notePlaceholder=''}){
 return new Promise(resolve=>{
  const area=note?el('textarea',{'aria-label':'ملاحظة (اختياري)',placeholder:notePlaceholder,maxlength:500}):null;
  const done=v=>{bg.remove();document.removeEventListener('keydown',esc);resolve(v);};
  const esc=e=>{if(e.key==='Escape')done({ok:false});};
  const ok=el('button',{class:'btn big '+okClass,type:'button',on:{click:()=>{ok.disabled=true;done({ok:true,note:area?.value.trim()||''});}}},okLabel);
  const sheet=el('div',{class:'sheet',role:'dialog','aria-modal':'true','aria-label':title},
   el('h2',{},title),el('p',{},text),area,
   el('div',{class:'actions'},ok,el('button',{class:'btn ghost',type:'button',on:{click:()=>done({ok:false})}},'رجوع')));
  const bg=el('div',{class:'sheet-bg',on:{click:e=>{if(e.target===bg)done({ok:false});}}},sheet);
  document.body.append(bg);document.addEventListener('keydown',esc);
  setTimeout(()=>ok.focus(),30);
 });
}

// ---------- التواريخ والأرقام (بتوقيت بغداد، أرقام عربية) ----------
const BAGHDAD='Asia/Baghdad';
const nf=new Intl.NumberFormat('ar-IQ');
export const num=n=>nf.format(n);
export function money(n){
 if(!Number.isFinite(n))return '';
 if(Math.abs(n)>=1e9)return nf.format(Math.round(n/1e7)/100)+' مليار';
 if(Math.abs(n)>=1e6)return nf.format(Math.round(n/1e5)/10)+' مليون';
 return nf.format(n)+' د.ع';
}
export function todayIso(now=Date.now()){
 return new Intl.DateTimeFormat('en-CA',{timeZone:BAGHDAD,year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
}
export function daysUntil(iso,now=Date.now()){
 if(!/^\d{4}-\d{2}-\d{2}/.test(iso??''))return null;
 return Math.round((Date.parse(iso.slice(0,10)+'T00:00:00Z')-Date.parse(todayIso(now)+'T00:00:00Z'))/86400000);
}
export function whenText(days){
 if(days===null||days===undefined)return '';
 if(days<0)return 'انتهى';
 if(days===0)return 'اليوم';
 if(days===1)return 'باچر';
 return 'بعد '+nf.format(days)+' أيام';
}
export function dayMonth(iso){
 if(!/^\d{4}-\d{2}-\d{2}/.test(iso??''))return null;
 const d=new Date(iso.slice(0,10)+'T12:00:00Z');
 return {day:nf.format(d.getUTCDate()),month:new Intl.DateTimeFormat('ar-IQ',{month:'long',timeZone:'UTC'}).format(d)};
}
export function longDate(now=Date.now()){
 return new Intl.DateTimeFormat('ar-IQ',{weekday:'long',day:'numeric',month:'long',timeZone:BAGHDAD}).format(now);
}
export function greeting(now=Date.now()){
 const h=Number(new Intl.DateTimeFormat('en-GB',{hour:'numeric',hour12:false,timeZone:BAGHDAD}).format(now));
 return h<12?'صباح الخير':'مساء الخير';
}

// ---------- قطع جاهزة ----------
export const loading=(n=2)=>el('div',{role:'status','aria-label':'دا يتحمّل'},...Array.from({length:n},()=>el('div',{class:'skeleton'})));
export const errorBox=(text,retry)=>el('div',{class:'state err',role:'alert'},el('b',{},'ما اشتغل'),text,
 retry?el('div',{class:'actions'},el('button',{class:'btn ghost',type:'button',on:{click:retry}},'جرّب مرة ثانية')):null);
export const offNote=text=>el('p',{class:'off'},text);
export function section(title,count,...kids){
 return el('section',{class:'section'},el('div',{class:'section-head'},el('h2',{},title,count?el('span',{class:'count'},num(count)):null)),...kids);
}
export function backBar(href='#/'){
 return el('div',{class:'backbar'},el('a',{class:'back',href},icon('back',20),' رجوع'));
}
export function dateBox(iso,warn=false){
 const dm=dayMonth(iso);
 return el('div',{class:'datebox'+(warn?' warn':'')},el('b',{},dm?.day??'—'),el('span',{},dm?.month??''));
}
