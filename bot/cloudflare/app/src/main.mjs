// تطبيق أقصى الفرات الجديد (V3). شاشة وحدة، تنقل بالـ hash، والخادم هو المرجع لكل صلاحية:
// الواجهة تخفي اللي مو إلك بس، وأي طلب ممنوع يرفضه الخادم أصلاً.
import {session,login,logout,errorText,AuthRequired,HttpError} from './http.mjs';
import {$,el,icon,toast,appBar,initTheme,themeButton} from './ui.mjs';
import {renderHome} from './home.mjs';
import {renderTenders} from './tenders.mjs';
import {renderTender} from './tender.mjs';
import {renderUpload} from './upload.mjs';
import {renderTools,renderArchive,renderAccount,toolsFor} from './tools.mjs';
import {registerServiceWorker} from './install.mjs';
import {renderNotifications,startBellPolling} from './notifications.mjs';

initTheme();
const state={session:null};
export const ctx={
 get session(){return state.session;},
 get role(){return state.session?.role??'';},
 get admin(){return state.session?.role==='owner';},
 can(cap){const c=state.session?.capabilities;return Array.isArray(c)?c.includes(cap):state.session?.role==='owner';},
 onAuthLost(){state.session=null;showLogin();},
 rerender(){return route();}
};

const TABS=[
 {id:'home',label:'الرئيسية',icon:'home',href:'#/'},
 {id:'tenders',label:'المناقصات',icon:'tenders',href:'#/tenders'},
 {id:'archive',label:'الأرشيف',icon:'folder',href:'#/archive',cap:'op.archive'},
 {id:'tools',label:'أدواتي',icon:'tools',href:'#/tools',tools:true}
];
function paintTabs(active){
 const shown=TABS.filter(t=>(!t.tools||toolsFor(ctx).length>0)&&(!t.cap||ctx.can(t.cap)));
 const nav=$('tabs');nav.style.setProperty('--n',String(shown.length));
 nav.replaceChildren(...shown.map(t=>el('a',{class:'tab'+(t.id===active?' on':''),href:t.href,'aria-current':t.id===active?'page':null},el('span',{class:'ti'},icon(t.icon,24)),t.label)));
 $('tabbar').hidden=false;
}

const ROUTES=[
 [/^#?\/?$/,'home',()=>renderHome(ctx)],
 [/^#\/tenders$/,'tenders',()=>renderTenders(ctx)],
 [/^#\/tender\/([^/]+)$/,'tenders',m=>renderTender(ctx,decodeURIComponent(m[1]))],
 [/^#\/upload(?:\/([^/]+))?$/,'tools',m=>renderUpload(ctx,m[1]?decodeURIComponent(m[1]):'')],
 [/^#\/archive$/,'archive',()=>renderArchive(ctx)],
 [/^#\/tools$/,'tools',()=>renderTools(ctx)],
 [/^#\/notifications$/,'home',()=>renderNotifications(ctx)],
 [/^#\/account$/,'home',()=>renderAccount(ctx,{logout:doLogout})]
];
let renderSeq=0;
async function route(){
 if(!state.session)return;
 const hash=location.hash||'#/';
 const hit=ROUTES.map(([re,tab,fn])=>({m:re.exec(hash),tab,fn})).find(x=>x.m);
 const {tab,fn,m}=hit||{tab:'home',fn:()=>renderHome(ctx),m:null};
 paintTabs(tab);
 const seq=++renderSeq,root=$('root');
 try{
  const view=await fn(m);
  if(seq!==renderSeq)return; // المستخدم انتقل لشاشة ثانية قبل ما تخلص هاي
  view.classList.add('view');root.replaceChildren(view);scrollTo(0,0);
 }catch(e){
  if(e instanceof AuthRequired)return ctx.onAuthLost();
  root.replaceChildren(el('div',{class:'app'},appBar({title:'أقصى الفرات',back:'#/'}),el('div',{class:'state err',role:'alert'},el('b',{},'ما انفتحت الشاشة'),errorText(e))));
 }
}

// ---------- الدخول ----------
function showLogin(message=''){
 $('tabbar').hidden=true;
 // الرمز ممكن بيه حروف (رمز المدير)، فالكيبورد عادي مو أرقام.
 const pin=el('input',{id:'pin',class:'pin',type:'password',autocomplete:'current-password',autocapitalize:'off',autocorrect:'off',spellcheck:'false','aria-label':'الرمز',required:true,maxlength:64});
 const remember=el('input',{type:'checkbox',id:'remember',checked:true,class:'visually-native'});
 const err=el('p',{class:'err-inline',role:'alert'},message);
 const btn=el('button',{class:'btn primary big',type:'submit'},'ادخل');
 const form=el('form',{class:'login',on:{submit:async e=>{
  e.preventDefault();btn.disabled=true;err.textContent='';
  const value=pin.value;pin.value='';
  try{await login(value,remember.checked);await start();}
  catch(x){err.textContent=x instanceof HttpError?errorText(x):'ما تم الدخول. جرّب مرة ثانية.';btn.disabled=false;pin.focus();}
 }}},
  el('div',{class:'login-hero'},el('span',{class:'theme-corner'},themeButton()),
   el('div',{class:'logo'},el('img',{src:'/suhail-app/icon-192.png',alt:''})),
   el('h1',{},'أقصى الفرات'),el('p',{},'للمقاولات والمناقصات · كركوك')),
  el('div',{class:'login-body'},
   el('p',{class:'meta'},'هلا بيك، اكتب الرمز مالتك'),
   el('div',{class:'field mt8'},el('label',{for:'pin'},'الرمز'),pin),
   el('label',{class:'check',for:'remember'},remember,el('div',{},el('b',{},'تذكّر هذا الموبايل'),el('span',{},'ما يطلب الرمز مرة ثانية 30 يوم'))),
   err,btn,el('p',{class:'help'},'نسيت الرمز؟ احچي ويا حارث')));
 $('root').replaceChildren(form);
 setTimeout(()=>pin.focus(),50);
}
async function doLogout(){
 try{await logout();}catch(e){toast(errorText(e),{bad:true});return;}
 state.session=null;location.hash='#/';showLogin('طلعت من الحساب.');
}

async function start(){
 try{state.session=await session();}
 catch(e){
  if(e instanceof AuthRequired){state.session=null;showLogin();return;}
  $('root').replaceChildren(el('div',{class:'app'},appBar({title:'أقصى الفرات'}),el('div',{class:'state err',role:'alert'},el('b',{},'ما گدرنا نفتح التطبيق'),errorText(e),
   el('div',{class:'actions'},el('button',{class:'btn ghost',type:'button',on:{click:start}},'جرّب مرة ثانية')))));
  return;
 }
 startBellPolling();
 await route();
}
addEventListener('hashchange',route);
// رجوع للتطبيق بعد ساعات: نتأكد الجلسة بعدها صالحة (الجهاز المتذكَّر يرجع لحاله).
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&state.session)session().then(s=>{state.session=s;}).catch(e=>{if(e instanceof AuthRequired)ctx.onAuthLost();});});
registerServiceWorker();
start();
