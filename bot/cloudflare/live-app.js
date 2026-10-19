import {understand} from './core.js';
const $ = id => document.getElementById(id);
let pin='', data=null, context={}, lastInteraction=Date.now(), refreshTimer, idleTimer, busy=false;
let sessionGeneration=0, activeStatus=null, snapshotAt=0, snapshotClock=0;
let recognition=null, listenTimer, micGeneration=0, speechGeneration=0, muted=false;
const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
const text=(id,value)=>{$(id).textContent=value};
function state(mode,label){document.body.dataset.mode=mode;text('state',label)}
function stopVoice(){micGeneration++;speechGeneration++;clearTimeout(listenTimer);if(recognition){recognition.abort();recognition=null}window.speechSynthesis?.cancel();$('mic').setAttribute('aria-pressed','false')}
function idle(){stopVoice();context={};activeStatus=null;$('status-panel').hidden=true;state('idle','جاهز لطلب جديد');$('detail').hidden=true;text('list-title','شريط الفرص');lastInteraction=Date.now();renderCards(data?.items||[],true)}
function speak(message){
  if(muted||!$('speak').checked||!window.speechSynthesis)return;
  const voice=window.speechSynthesis.getVoices().find(v=>v.localService&&v.lang.startsWith('ar'));
  if(!voice){text('voice-note','ما متوفر صوت عربي محلي بالجهاز. الرد يبقى ظاهر بالشاشة.');return}
  const utterance=new SpeechSynthesisUtterance(message);utterance.voice=voice;utterance.lang=voice.lang;
  const generation=++speechGeneration, mode=document.body.dataset.mode, label=$('state').textContent;
  const active=()=>generation===speechGeneration&&!!pin&&!muted&&$('speak').checked;
  utterance.onstart=()=>{if(active())state('speaking','دا أحچي')};
  utterance.onend=()=>{if(active())state(mode,label)};
  utterance.onerror=()=>{if(active())state(mode,label)};window.speechSynthesis.speak(utterance);
}
function renderCards(items,scroll=false){
  const cards=$('cards');cards.replaceChildren();
  const visible=items.slice(0,scroll?12:30);
  context.ids=visible.map(x=>x.id);
  const render=(item,index,duplicate=false)=>{
    const card=document.createElement('button');card.className='card';
    for(const [tag,value] of [['strong',`${index+1}. ${item.title||'عنوان غير متوفر'}`],['small',item.entity||'الجهة غير متوفرة']]){const e=document.createElement(tag);e.textContent=value;card.append(e)}
    const meta=document.createElement('div');meta.className='meta';
    const gov=document.createElement('span');gov.textContent=item.gov||'المحافظة غير محددة';
    const closing=document.createElement('span');closing.textContent='الغلق: '+(item.close||'غير متوفر');meta.append(gov,closing);card.append(meta);
    if(duplicate){card.tabIndex=-1;card.setAttribute('aria-hidden','true')}
    card.onclick=()=>{lastInteraction=Date.now();stopVoice();context.selected=item.id;showDetail(item.id)};
    cards.append(card);
  };
  visible.forEach((item,i)=>render(item,i));
  const animate=scroll&&visible.length>=4;
  if(animate)visible.forEach((item,i)=>render(item,i,true));cards.classList.toggle('scrolling',animate);
  if(!visible.length){const p=document.createElement('p');p.textContent='ماكو نتائج ضمن البيانات المحمّلة.';cards.append(p)}
  $('viewport').scrollTop=0;
}
function showDetail(id){
  const item=data?.items.find(x=>x.id===id);if(!item){text('answer','المناقصة ما عادت ضمن البيانات المحمّلة. ابحث مرة ثانية.');return}
  activeStatus=null;$('status-panel').hidden=true;
  state('work','تفاصيل المناقصة · قراءة فقط');$('detail').hidden=false;text('detail-title',item.title);
  const dl=$('detail-fields');dl.replaceChildren();
  for(const [label,value] of [['رقم المناقصة',item.number],['الجهة',item.entity],['المحافظة',item.gov],['الغلق',item.close],['التخميني من المصدر',item.cost?`${item.cost} ${item.cur||'عملة غير محددة'}`:null]]){
    const dt=document.createElement('dt');dt.textContent=label;const dd=document.createElement('dd');dd.textContent=value||'غير متوفر — يحتاج تحقق';dl.append(dt,dd);
  }
}
function showStatus(kind){
  activeStatus=kind;$('detail').hidden=true;$('status-panel').hidden=false;
  state('work','حالة مسجّلة · قراءة فقط');
  const rows=$('status-items');rows.replaceChildren();
  const at=value=>value?new Date(value).toLocaleString('ar-IQ',{timeZone:'Asia/Baghdad'}):'وقت غير متوفر';
  text('status-observed','آخر قراءة للسجل: '+at(snapshotAt)+' · ما أرسلنا أي طلب تنفيذ من هالمعاينة.');
  let message;
  if(kind==='laptop_status'){
    text('status-title','اتصال الحاسبة الرئيسية');
    const laptop=data?.laptop;
    const observedNow=snapshotAt+Math.max(0,performance.now()-snapshotClock);
    const recent=laptop&&Number.isFinite(laptop.seen)&&laptop.seen>0&&laptop.seen<=snapshotAt&&observedNow-laptop.seen<600000;
    message=!laptop?'حالة الحاسبة مخفية حسب الصلاحية الحالية.':recent?'آخر قراءة بيها نبضة حديثة من الحاسبة؛ مو تأكيد تنفيذ أي مهمة.':'ماكو نبضة حديثة من الحاسبة حسب آخر قراءة؛ الاتصال الحالي مو مؤكد.';
    if(laptop){const li=document.createElement('li');li.textContent='آخر نبضة: '+at(laptop.seen);rows.append(li)}
  }else{
    text('status-title','حالات مهام NEXUS');
    const tasks=data?.tasks;
    message=!tasks?'حالات المهام مخفية حسب الصلاحية الحالية.':!tasks.available?'تعذّر قراءة سجل المهام؛ ما نكدر نحدد حالتها.':!tasks.items.length?'ماكو مهام NEXUS بالسجل حسب آخر قراءة. هالمعاينة ما أنشأت أي مهمة.':'هاي حالات NEXUS حسب آخر قراءة؛ مو تأكيد تنفيذ من الحاسبة، وما ربطنا طلبك الصوتي بمهمة معيّنة.';
    const labels={new:'جديدة بالسجل',working:'قيد العمل حسب السجل',done:'مُبلّغ عنها منجزة — مو تنفيذ مؤكد',cancel:'ملغاة بالسجل',unknown:'حالة غير معروفة'};
    if(tasks?.available)for(const item of tasks.items){
      const li=document.createElement('li'),title=document.createElement('strong'),meta=document.createElement('small');
      title.textContent=item.title;meta.textContent=`${labels[item.status]||labels.unknown} · ${item.id} · ${at(item.updated)}`;
      li.append(title,meta);rows.append(li);
    }
  }
  text('answer',message);return message;
}
function run(command){
  if(!data||!command.trim())return;lastInteraction=Date.now();stopVoice();state('assistant','دا أعرض طلبك');
  activeStatus=null;$('status-panel').hidden=true;
  text('transcript',command);const result=understand(command,context,data.items);context=result.context;text('answer',result.message);
  if(result.kind==='search'){text('list-title','نتائج طلبك');const byId=new Map(data.items.map(x=>[x.id,x]));renderCards(result.ids.map(id=>byId.get(id)).filter(Boolean));$('detail').hidden=true}
  if(result.kind==='detail')showDetail(result.id);
  if(result.kind==='blocked'){state('work','لم يُرسل أي طلب تنفيذ');$('detail').hidden=true}
  speak(result.kind==='task_status'||result.kind==='laptop_status'?showStatus(result.kind):result.message);
}
async function refresh(){
  if(!pin||busy||document.hidden)return;busy=true;
  const generation=sessionGeneration;
  try{
    const r=await fetch('/live/data',{headers:{'X-Office-Pin':pin},cache:'no-store',signal:AbortSignal.timeout(10000)});
    if(generation!==sessionGeneration)return false;
    if(r.status===403||r.status===429){lock();text('login-error','انتهى الدخول أو الرمز مو صحيح.');return}
    if(!r.ok)throw Error('unavailable');const next=await r.json();
    if(generation!==sessionGeneration)return false;
    if(!next.ok||!Array.isArray(next.items))throw Error('invalid');data=next;
    snapshotAt=Number.isFinite(next.now)&&next.now>0?next.now:Date.now();snapshotClock=performance.now();
    text('connection',next.demo?'بيانات اختبار':'متصل بالمصدر المخزّن');
    text('source-label',next.demo?'بيانات مصطنعة للاختبار — ليست مناقصات فعلية':'قراءة من KV فقط · لا تشغيل للابتوب');
    text('total',String(next.items.length));const age=next.at?Math.max(0,Math.floor((Date.now()-next.at)/60000)):null;
    text('freshness',`${next.at?'آخر تحديث '+new Date(next.at).toLocaleString('ar-IQ',{timeZone:'Asia/Baghdad'}):'وقت التحديث غير متوفر'}${age===null||age>60?' · البيانات تحتاج تحديث بالمصدر':''} · ${next.items.length} من ${next.total??next.items.length}`);
    text('laptop',next.laptop?(next.laptop.online?'وصلت نبضة حديثة من الحاسبة':'ماكو نبضة حديثة من الحاسبة'):'حالة الحاسبة مخفية حسب الصلاحية');
    if(document.body.dataset.mode==='idle')renderCards(next.items,true);
    else {
      const byId=new Map(next.items.map(x=>[x.id,x]));
      renderCards((context.ids||[]).map(id=>byId.get(id)).filter(Boolean));
      if(context.selected&&!byId.has(context.selected)){
        context.selected=null;$('detail').hidden=true;text('answer','المناقصة ما عادت ضمن البيانات المحمّلة. ابحث مرة ثانية.');
      }else if(context.selected&&!$('detail').hidden)showDetail(context.selected);
      if(activeStatus)showStatus(activeStatus);
    }
    return true;
  }catch{if(generation===sessionGeneration){text('connection','الاتصال منقطع — آخر بيانات محفوظة بالشاشة');text('freshness','تعذّر تحديث المصدر. المعلومات الظاهرة قديمة، وما أرسلنا أي طلب تنفيذ.')}return false}finally{busy=false}
}
function lock(){
  sessionGeneration++;
  stopVoice();clearInterval(refreshTimer);clearInterval(idleTimer);pin='';data=null;context={};muted=false;activeStatus=null;snapshotAt=0;snapshotClock=0;
  $('workspace').hidden=true;$('login').hidden=false;$('logout').hidden=true;$('pin').value='';$('command').value='';
  $('voice-consent').checked=false;$('speak').checked=false;$('mic').disabled=true;$('mute').setAttribute('aria-pressed','false');
  text('mute','كتم المايك والصوت');text('transcript','');text('answer','گلي: «مناقصات كركوك»، وبعدين «شوف الثانية».');text('connection','الشاشة مقفلة');
  $('cards').replaceChildren();$('detail-fields').replaceChildren();text('detail-title','');text('source-label','لا طباعة ولا إرسال وظائف من هذه الشاشة');
  $('status-panel').hidden=true;$('status-items').replaceChildren();text('status-title','');text('status-observed','');
}
$('login-form').onsubmit=async event=>{event.preventDefault();if(busy)return;const generation=++sessionGeneration;pin=$('pin').value;$('pin').value='';text('login-error','');
  const loaded=await refresh();if(generation!==sessionGeneration)return;
  if(loaded){$('login').hidden=true;$('workspace').hidden=false;$('logout').hidden=false;idle();refreshTimer=setInterval(refresh,120000);idleTimer=setInterval(()=>{if(Date.now()-lastInteraction>Number($('idle-seconds').value)*1000)idle()},5000)}else if(pin){pin='';text('login-error','تعذّر تحميل المناقصات. تحقق من الاتصال وبيانات المصدر.')}};
$('command-form').onsubmit=event=>{event.preventDefault();run($('command').value);$('command').value=''};
for(const button of document.querySelectorAll('[data-search]'))button.onclick=()=>run(button.dataset.search);
$('return-idle').onclick=idle;$('logout').onclick=lock;
$('pause').onclick=()=>{const paused=document.body.classList.toggle('paused');$('pause').setAttribute('aria-pressed',String(paused));text('pause',paused?'تشغيل الحركة':'إيقاف الحركة')};
$('fullscreen').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()}catch{text('connection','ملء الشاشة غير متاح؛ استخدم زر المتصفح')}};
$('voice-consent').onchange=()=>{stopVoice();$('mic').disabled=!Recognition||!$('voice-consent').checked||muted;if(!$('voice-consent').checked)state('assistant','المايك متوقف')};
$('speak').onchange=()=>{if(!$('speak').checked){speechGeneration++;window.speechSynthesis?.cancel();if(document.body.dataset.mode==='speaking')state(activeStatus?'work':'assistant','الرد ظاهر بالشاشة')}};
$('mute').onclick=()=>{muted=!muted;stopVoice();$('mic').disabled=muted||!Recognition||!$('voice-consent').checked;$('mute').setAttribute('aria-pressed',String(muted));text('mute',muted?'إلغاء الكتم':'كتم المايك والصوت');state('assistant',muted?'المايك والصوت مكتومين':'جاهز للمتابعة')};
$('mic').onclick=()=>{
  if(recognition){stopVoice();state('assistant','توقف الاستماع');return}
  if(!Recognition||muted||!$('voice-consent').checked||!pin)return;
  stopVoice();lastInteraction=Date.now();const generation=micGeneration;const rec=new Recognition();recognition=rec;rec.lang='ar-IQ';rec.continuous=false;rec.interimResults=false;
  rec.onstart=()=>{state('listening','دا أسمعك · 15 ثانية');$('mic').setAttribute('aria-pressed','true')};
  rec.onresult=event=>{if(generation!==micGeneration||muted||!pin)return;run(event.results[0][0].transcript)};
  rec.onerror=event=>{if(generation!==micGeneration)return;text('voice-note',event.error==='not-allowed'?'المايك ما عنده إذن. اسمح من إعدادات المتصفح أو اكتب طلبك.':'تعذّر الإملاء الصوتي. اكتب طلبك وحاول لاحقاً.');state('assistant','اكتب طلبك بالأسفل')};
  rec.onend=()=>{if(generation!==micGeneration)return;clearTimeout(listenTimer);recognition=null;$('mic').setAttribute('aria-pressed','false');if(document.body.dataset.mode==='listening')state('assistant','انتهى الاستماع')};
  try{rec.start();listenTimer=setTimeout(()=>{stopVoice();state('assistant','انتهت مهلة الاستماع')},15000)}catch{stopVoice();text('voice-note','المتصفح ما سمح بتشغيل المايك. اكتب طلبك.')}
};
if(!Recognition)text('voice-note','الإملاء الصوتي مو مدعوم بهالمتصفح. استخدم الكتابة؛ ماكو تسجيل بالخلفية.');
document.addEventListener('visibilitychange',()=>{if(document.hidden){stopVoice();if(document.body.dataset.mode==='listening')state('assistant','الاستماع متوقف')}else if(pin)refresh()});
window.addEventListener('pagehide',lock);
