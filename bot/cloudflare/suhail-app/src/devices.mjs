// شاشة الأجهزة وسجل التدقيق. كل نصوص الخادم تدخل الصفحة بـ textContent بس. الـ CSRF بمتغير بالذاكرة فقط (ماكو تخزين بالمتصفح).
import {devicesView,auditView,canSeeAllDevices,canSeeAudit,canSeeOwnDevices,errorText} from './devices-core.mjs';
const $=id=>document.getElementById(id);
const API='/api/aqsa/v1/';
let csrf='',caps=[],scope='mine',nextBefore=null,busy=false;

function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;}
class ApiFail extends Error{constructor(code,status){super(code);this.code=code;this.status=status;}}
async function call(path,{method='GET',body}={}){
 const headers={};
 if(method!=='GET'){headers['content-type']='application/json';headers['x-aqsa-csrf']=csrf;}
 const res=await fetch(API+path,{method,credentials:'same-origin',cache:'no-store',headers,...(body?{body:JSON.stringify(body)}:{})});
 const data=await res.json().catch(()=>({}));
 if(!res.ok)throw new ApiFail(data.error||'HTTP_'+res.status,res.status);
 return data;
}
async function loadSession(){
 const s=await call('session');
 csrf=s.csrf_token||'';caps=Array.isArray(s.capabilities)?s.capabilities:[];return s;
}
const say=(msg,bad=false)=>{const s=$('status');s.textContent=msg;s.classList.toggle('bad',bad);};

// نافذة الرمز: تنفتح عند 403 STEP_UP_REQUIRED، وتنرجع بالرمز أو null إذا انلغت.
function askPin(message){
 return new Promise(resolve=>{
  const box=$('pinBox'),input=$('pinInput'),err=$('pinError');
  err.textContent=message||'';box.hidden=false;input.value='';input.focus();
  const done=v=>{box.hidden=true;$('pinForm').onsubmit=null;$('pinCancel').onclick=null;resolve(v);};
  $('pinForm').onsubmit=e=>{e.preventDefault();const v=input.value.trim();if(v)done(v);};
  $('pinCancel').onclick=()=>done(null);
 });
}
// ينفّذ طفرة. إذا طلب الخادم تأكيد بالرمز: يسأل المستخدم، يرسل step-up، ويعيد الطلب مرة وحدة بس.
async function mutate(path,body){
 try{return await call(path,{method:'POST',body});}
 catch(e){
  if(!(e instanceof ApiFail)||e.code!=='STEP_UP_REQUIRED')throw e;
 }
 let msg='';
 for(let attempt=0;attempt<3;attempt++){
  const pin=await askPin(msg);
  if(!pin)throw new ApiFail('CANCELLED',0);
  try{await call('session/step-up',{method:'POST',body:{pin}});break;}
  catch(e){
   if(e instanceof ApiFail&&e.code==='STEP_UP_FAILED'){msg=errorText(e.code);if(attempt===2)throw e;continue;}
   throw e; // STEP_UP_DISABLED وغيره: لا نكرر
  }
 }
 return call(path,{method:'POST',body}); // إعادة وحدة بعد التأكيد
}

// تأكيد بضغطتين بدل confirm(): نوافذ confirm تنحجب بكثير متصفحات موبايل.
function twoPress(btn,idle,armed,action){
 let timer=0;
 const reset=()=>{clearTimeout(timer);timer=0;btn.textContent=idle;btn.classList.remove('armed');};
 btn.textContent=idle;
 btn.addEventListener('click',async()=>{
  if(!timer){btn.textContent=armed;btn.classList.add('armed');timer=setTimeout(reset,7000);return;}
  reset();btn.disabled=true;
  try{await action();}finally{btn.disabled=false;}
 });
}
const failMessage=e=>e?.code==='CANCELLED'?'انلغى الإجراء.':errorText(e?.code);

function renderDevices(list,now){
 const wrap=$('devices');wrap.replaceChildren();
 const rows=devicesView(list,now);
 if(!rows.length){wrap.append(el('p','empty','ماكو أجهزة متذكَّرة.'));return;}
 for(const d of rows){
  const card=el('article','dev'+(d.state!=='active'?' off':''));
  const head=el('div','dev-head');
  head.append(el('strong','',d.label));
  if(d.current)head.append(el('span','tag cur','هذا الجهاز'));
  head.append(el('span','tag '+d.state,d.stateLabel));
  const meta=el('dl','dev-meta');
  const add=(k,v)=>{if(!v)return;const row=el('div');row.append(el('dt','',k),el('dd','',v));meta.append(row);};
  if(scope==='everyone')add('الشخص',d.who+(d.role?' · '+d.role:''));
  add('آخر استعمال',d.lastUsed);
  add(d.state==='active'?'ينتهي':'انتهى',d.expires);
  add('السبب',d.reason);
  card.append(head,meta);
  if(d.canRevoke){
   const b=el('button','btn danger');b.type='button';
   twoPress(b,'إلغاء الجهاز','✅ اضغط مرة ثانية للتأكيد',async()=>{
    try{
     const r=await mutate('session/devices/revoke',{device_id:d.id});
     say(r.current?'انلغى هذا الجهاز. راح يطلب الرمز بالدخول الجاي.':'انلغى الجهاز.');
    }catch(e){say(failMessage(e),true);}
    await refreshDevices();
   });
   card.append(b);
  }
  wrap.append(card);
 }
}
async function refreshDevices(){
 try{
  const data=await call('session/devices'+(scope==='everyone'?'?all=1':''));
  renderDevices(data.devices,Math.floor(Date.now()/1000));
 }catch(e){
  $('devices').replaceChildren(el('p','empty bad',e.code==='TRUSTED_DEVICES_DISABLED'?errorText(e.code):failMessage(e)));
  $('revokeAll').hidden=true;
 }
}

function renderAudit(events,append){
 const list=$('audit');if(!append)list.replaceChildren();
 const now=Math.floor(Date.now()/1000);
 if(!events.length&&!append){list.append(el('li','empty','ماكو أحداث.'));return;}
 for(const e of events){
  const v=auditView(e,now),li=el('li','ev '+v.severity);
  const top=el('div','ev-top');
  top.append(el('strong','',v.label),el('span','ev-who',v.who));
  const when=el('time','ev-when',v.when);when.title=v.exact;
  li.append(top,when);
  if(v.detail)li.append(el('small','ev-detail',v.detail));
  list.append(li);
 }
}
async function loadAudit(more=false){
 const btn=$('auditMore');btn.disabled=true;
 try{
  const q='admin/audit?limit=50'+(more&&nextBefore?'&before='+encodeURIComponent(nextBefore):'');
  const data=await call(q);
  renderAudit(data.events??[],more);
  nextBefore=data.next_before??null;btn.hidden=!nextBefore;
 }catch(e){
  $('audit').replaceChildren(el('li','empty bad',failMessage(e)));btn.hidden=true;
 }finally{btn.disabled=false;}
}

async function init(){
 if(busy)return;busy=true;
 try{
  const s=await loadSession();
  if(!canSeeOwnDevices(caps)){say('ما عندك صلاحية لهذي الصفحة.',true);return;}
  const all=canSeeAllDevices(caps);
  scope=all?'everyone':'mine';
  $('title').textContent=all?'الأجهزة وسجل التدقيق':'أجهزتي';
  $('devSection').hidden=false;
  $('auditSection').hidden=!canSeeAudit(caps);
  say(s.trusted_devices===false?'ميزة «تذكّر الجهاز» مو مفعلة بعد.':'');
  const ra=$('revokeAll');ra.hidden=false;
  twoPress(ra,all?'اطلع الكل من كل الأجهزة إلا هذا':'اطلع من أجهزتي الثانية','✅ اضغط مرة ثانية للتأكيد',async()=>{
   try{
    const r=await mutate('session/devices/revoke-all',{scope:all?'everyone':'mine',keep_current:true});
    say(`انلغت ${r.revoked} أجهزة وانتهت ${r.sessions_ended} جلسات. هذا الجهاز بقى.`);
   }catch(e){say(failMessage(e),true);}
   await refreshDevices();
  });
  await refreshDevices();
  if(canSeeAudit(caps))await loadAudit(false);
 }catch(e){
  say(e.code==='UNAUTHENTICATED'||e.status===401?'سجّل دخول أول من الصفحة الرئيسية.':failMessage(e),true);
 }finally{busy=false;}
}
$('auditMore').addEventListener('click',()=>loadAudit(true));
$('refresh').addEventListener('click',async()=>{await refreshDevices();if(canSeeAudit(caps))await loadAudit(false);});
void init();
