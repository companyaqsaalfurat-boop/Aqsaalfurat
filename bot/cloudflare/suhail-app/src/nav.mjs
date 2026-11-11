// التنقل: 4 قوائم رئيسية (الرئيسية، المناقصات، الملفات، المزيد). القوائم الثانوية تظهر داخل كل قائمة رئيسية فقط.
// نفس الشريط السفلي بكل الصفحات، وبالصفحة الرئيسية يبدّل الشاشات بدون إعادة تحميل.
const BASE='/suhail-app/';
export const MAIN=[
 {id:'home',label:'الرئيسية',icon:'home'},
 {id:'tenders',label:'المناقصات',icon:'tender'},
 {id:'files',label:'الملفات',icon:'folder'},
 {id:'more',label:'المزيد',icon:'more'}
];
// أي صفحة داخلية تتبع أي قائمة رئيسية
export const PAGE_VIEW={'study.html':'tenders','pricing.html':'tenders','register.html':'tenders','tender.html':'tenders','tenders.html':'tenders',
 'archive.html':'files','files.html':'files','edit.html':'files','finish.html':'files',
 'ai-providers.html':'more','health.html':'more','costs.html':'more','devices.html':'more'};
const NS='http://www.w3.org/2000/svg';
function icon(name){
 const s=document.createElementNS(NS,'svg');s.setAttribute('aria-hidden','true');
 const u=document.createElementNS(NS,'use');u.setAttribute('href',BASE+'icons.svg#i-'+name);s.append(u);return s;
}
const page=()=>location.pathname.split('/').pop()||'';
const isHome=()=>document.body.dataset.shell==='home';
const viewFromHash=()=>{const id=location.hash.slice(1);return MAIN.some(m=>m.id===id)?id:'home';};

function mountTabbar(current){
 if(document.querySelector('.tabbar'))return;
 const nav=document.createElement('nav');nav.className='tabbar';nav.setAttribute('aria-label','القوائم الرئيسية');
 for(const m of MAIN){
  const a=document.createElement('a');a.dataset.viewBtn=m.id;
  a.href=m.id==='home'?BASE:BASE+'#'+m.id;
  a.append(icon(m.icon),document.createTextNode(m.label));
  if(m.id===current)a.setAttribute('aria-current','page');
  nav.append(a);
 }
 document.body.append(nav);document.body.classList.add('has-tabbar');
}

function setView(id){
 for(const v of document.querySelectorAll('.view'))v.hidden=v.dataset.view!==id;
 for(const b of document.querySelectorAll('[data-view-btn]')){
  const on=b.dataset.viewBtn===id;
  if(b.classList.contains('nav-item')||b.closest('.tabbar')){if(on)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');}
  b.classList.toggle('active',on&&b.classList.contains('nav-item'));
 }
 const label=MAIN.find(m=>m.id===id)?.label||'';
 const crumb=document.getElementById('crumbView');if(crumb)crumb.textContent=label;
 document.title=id==='home'?'أقصى الفرات':'أقصى الفرات | '+label;
 window.scrollTo(0,0);
}

function start(){
 if(!isHome()){mountTabbar(PAGE_VIEW[page()]||'');return;}
 mountTabbar(viewFromHash());
 const go=id=>{history.replaceState(null,'',id==='home'?BASE:BASE+'#'+id);setView(id);};
 document.addEventListener('click',e=>{
  const b=e.target.closest?.('[data-view-btn]');
  if(b){e.preventDefault();go(b.dataset.viewBtn);return;}
  // أمر سُهيل (إشعارات، حالة اللابتوب...) جوابه يطلع بالرئيسية
  if(e.target.closest?.('[data-command]:not(:disabled)'))go('home');
 });
 addEventListener('hashchange',()=>setView(viewFromHash()));
 setView(viewFromHash());
}
start();
