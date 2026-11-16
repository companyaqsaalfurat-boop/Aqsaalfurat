// إشعارات الجوال (TG-4) وموافقات اللابتوب (TG-3). ما نطلب إذن الإشعار تلقائياً أبداً: بس بضغطة المستخدم.
import {get,post,errorText,AuthRequired,HttpError} from './http.mjs';
import {el,icon,toast} from './ui.mjs';
import {standalone} from './install.mjs';

const UA=navigator.userAgent;
const IOS=/iPhone|iPad|iPod/.test(UA)||(/Macintosh/.test(UA)&&navigator.maxTouchPoints>1);
const b64uToBytes=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
const supported=()=>'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window;

async function currentSub(){
 const reg=await navigator.serviceWorker.ready;
 return {reg,sub:await reg.pushManager.getSubscription()};
}
async function enable(){
 const {key}=await get('/api/aqsa/v1/app/push/key');
 const {reg,sub:old}=await currentSub();
 if(await Notification.requestPermission()!=='granted')return 'denied';
 const sub=old||await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:b64uToBytes(key)});
 await post('/api/aqsa/v1/app/push/subscribe',{endpoint:sub.endpoint});
 return 'on';
}
async function disable(){
 const {sub}=await currentSub();
 if(sub){try{await post('/api/aqsa/v1/app/push/unsubscribe',{endpoint:sub.endpoint});}catch{/* نكمل */}await sub.unsubscribe();}
}

/** كرت «فعّل الإشعارات على الموبايل». يرجع null إذا الخدمة مطفية بالخادم (مفتاح الإشعارات 404). */
export async function pushCard(ctx){
 try{await get('/api/aqsa/v1/app/push/key');}
 catch(e){if(e instanceof AuthRequired)ctx.onAuthLost();return null;}
 const status=el('p',{class:'meta mt8',role:'status','aria-live':'polite'});
 const btn=el('button',{type:'button',class:'btn primary'});
 const card=el('section',{class:'card mt14'},el('h3',{},'إشعارات الموبايل'),status,el('div',{class:'actions mt8'},btn));
 let on=false,busy=false;
 async function paint(){
  btn.hidden=false;
  if(IOS&&!standalone()){
   status.textContent='على الآيفون: افتح التطبيق من الشاشة الرئيسية أولاً (زر المشاركة ثم «إضافة إلى الشاشة الرئيسية»)، وبعدها فعّل الإشعارات من هنا. يحتاج iOS 16.4 أو أحدث.';
   btn.hidden=true;return;
  }
  if(!supported()){status.textContent='هالمتصفح ما يدعم الإشعارات. جرّب Chrome على الأندرويد أو التطبيق المثبّت.';btn.hidden=true;return;}
  if(Notification.permission==='denied'){status.textContent='الإشعارات ممنوعة من إعدادات المتصفح لهالموقع. فعّلها من الإعدادات وارجع.';btn.hidden=true;return;}
  try{on=!!(await currentSub()).sub&&Notification.permission==='granted';}catch{on=false;}
  status.textContent=on?'الإشعارات مفعّلة على هالموبايل. يوصلك تنبيه، وتدوس عليه يفتح التطبيق.':'يوصلك تنبيه على الموبايل أول بأول، بدون نص حساس بالإشعار نفسه.';
  btn.replaceChildren(icon('info',20),on?' طفّي الإشعارات':' فعّل الإشعارات على الموبايل');
  btn.className='btn '+(on?'ghost':'primary');
 }
 btn.addEventListener('click',async()=>{
  if(busy)return;busy=true;btn.disabled=true;
  try{
   if(on){await disable();toast('انطفت الإشعارات.');}
   else{const r=await enable();toast(r==='on'?'تفعّلت الإشعارات.':'ما انمنح الإذن.',{bad:r!=='on'});}
  }catch(e){if(e instanceof AuthRequired)return ctx.onAuthLost();toast(errorText(e),{bad:true});}
  finally{busy=false;btn.disabled=false;await paint();}
 });
 await paint();
 return card;
}

/** زر «جرّب إشعار» للمالك: يبعث إشعاراً لحسابك بس. */
export function pushTestButton(ctx){
 const btn=el('button',{type:'button',class:'btn ghost'},icon('info',20),' جرّب إشعار');
 btn.addEventListener('click',async()=>{
  btn.disabled=true;
  try{const r=await post('/api/aqsa/v1/app/push/test',{});toast(r.sent>0?'انبعث، لازم يوصلك هسة.':'ماكو جهاز مشترك. فعّل الإشعارات أول.',{bad:!(r.sent>0)});}
  catch(e){if(e instanceof AuthRequired)return ctx.onAuthLost();toast(errorText(e),{bad:true});}
  finally{btn.disabled=false;}
 });
 return btn;
}

// ---------- TG-3: موافقات اللابتوب الحساسة (المالك بس) ----------
const STEP='STEP_UP_REQUIRED';
async function stepUp(){
 return new Promise(resolve=>{
  const pin=el('input',{type:'password',class:'pin',autocomplete:'current-password','aria-label':'الرمز',maxlength:64});
  const err=el('p',{class:'err-inline',role:'alert'});
  const done=v=>{bg.remove();resolve(v);};
  const ok=el('button',{class:'btn primary big',type:'button',on:{click:async()=>{
   ok.disabled=true;
   try{await post('/api/aqsa/v1/session/step-up',{pin:pin.value});pin.value='';done(true);}
   catch(e){pin.value='';err.textContent=e instanceof HttpError&&e.code==='STEP_UP_FAILED'?'الرمز غلط.':errorText(e);ok.disabled=false;}
  }}},'أكّد');
  const bg=el('div',{class:'sheet-bg'},el('div',{class:'sheet',role:'dialog','aria-modal':'true','aria-label':'أكّد برمزك'},
   el('h2',{},'أكّد برمزك'),el('p',{},'هذا أمر حساس على اللابتوب. اكتب رمزك مرة ثانية.'),pin,err,
   el('div',{class:'actions'},ok,el('button',{class:'btn ghost',type:'button',on:{click:()=>done(false)}},'رجوع'))));
  document.body.append(bg);setTimeout(()=>pin.focus(),30);
 });
}
async function decide(id,decision){
 try{return await post('/api/aqsa/v1/app/approvals/decide',{id,decision});}
 catch(e){
  if(e instanceof HttpError&&e.status===403&&e.code===STEP){
   if(!await stepUp())return null;
   return await post('/api/aqsa/v1/app/approvals/decide',{id,decision});
  }
  throw e;
 }
}
/** قسم «موافقات اللابتوب»؛ null للمدير أو إذا الميزة مطفية. */
export async function approvalsBlock(ctx){
 if(!ctx.admin)return null;
 let data;
 try{data=await get('/api/aqsa/v1/app/approvals');}
 catch(e){if(e instanceof AuthRequired)ctx.onAuthLost();return null;}
 const box=el('section',{class:'section'},el('div',{class:'section-head'},el('h2',{},'موافقات اللابتوب')));
 const list=el('div',{class:'list'});
 const render=items=>list.replaceChildren(...(items.length?items.map(a=>{
  const b=(label,cls,decision)=>el('button',{type:'button',class:'btn '+cls,on:{click:async ev=>{
   const t=ev.currentTarget;t.disabled=true;
   try{const r=await decide(a.id,decision);if(r){toast(decision==='approve'?(r.sent?'انرسل للابتوب.':'انوافق بس ما انرسل.'):'انرفض.',{bad:decision==='approve'&&!r.sent});row.remove();}else t.disabled=false;}
   catch(e){if(e instanceof AuthRequired)return ctx.onAuthLost();
    toast(e instanceof HttpError&&e.status===409?'الطلب انعالج قبل.':e instanceof HttpError&&e.status===410?'الطلب انتهى.':errorText(e),{bad:true});
    if(e instanceof HttpError&&[404,409,410].includes(e.status))row.remove();else t.disabled=false;}
  }}},label);
  const row=el('div',{class:'card'},el('h3',{},a.desc||a.op),el('p',{class:'meta'},(a.who?'طلبه: '+a.who:'')+(a.args.length?' · '+a.args.join(' · '):'')),
   el('div',{class:'actions two mt8'},b('نفّذ','ok','approve'),b('ارفض','bad','reject')));
  return row;}):[el('div',{class:'state'},el('b',{},'ماكو شي ينتظر موافقتك'),'')]));
 render(data.approvals||[]);
 box.append(list,el('p',{class:'meta mt8'},'نفس موافقات التلغرام: تنتهي خلال ساعة، والأمر ما يتنفذ مرتين.'));
 return box;
}
