import {createApi,AuthRequired} from '/aqsa-live/src/api.mjs';
import {presentationForTurn,sourceLabel,deadline} from './screen.mjs';
import {parseScreenCommand,locateTenderNumber,selectArabicVoice} from './local-controls.mjs';
const $=id=>document.getElementById(id);
const api=createApi({useSessionCsrf:true});
let role='',messageBusy=false,mic=null,lastSpeech='',conversationId=crypto.randomUUID();
let activeJob=null,jobTimer=null,lockTimer=null;
const PAGE_SIZE=25, SLOW_PIXELS_PER_SECOND=17;
let autoPlaying=true,autoFrame=0,autoFrameAt=0,autoChangingPage=false,autoEndAt=0;
let selectedTenderId='',selectedTenderNumber=0;
let micRequested=false,micRestartTimer=null,micLocale='ar-IQ';
const getAllowed = (r)=>r==='owner'||r==='director';
const clearJobs=()=>{if(jobTimer){clearTimeout(jobTimer);jobTimer=null;}activeJob=null;};
const notice=msg=>{const n=$('notice');n.textContent=msg;n.hidden=!msg;};
function lock(){
 clearJobs();stopAutoLoop();stopListening();if(lockTimer)clearTimeout(lockTimer);
 role='';$('roleBadge').textContent='غير مسجل';$('connection').textContent='غير متصل';
 $('messages').replaceChildren();$('tenders').replaceChildren();$('tenderPagination').replaceChildren();$('jobInfo').hidden=true;
 $('screenResult').hidden=true;$('broadcastTrack').textContent='تحتاج جلسة موثّقة لعرض المناقصات';
 $('memoryStatus').textContent='سجّل الدخول لعرض التفضيل المحفوظ';
 $('notificationItems').replaceChildren();$('notificationCount').textContent='—';
 $('notificationStatus').textContent='سجّل الدخول حتى تظهر إشعارات حسابك';
 tenders=[];tenderPage=1;tenderMeta={total:0,governorates:[]};selectedTenderId='';selectedTenderNumber=0;
 if(tenderAbort)tenderAbort.abort();
 $('authWall').hidden=false;
 for(const s of document.querySelectorAll('.screen'))s.hidden=true;
 $('prompt').value='';$('send').disabled=true;
 if(mic){try{mic.abort();}catch{}}
 if(globalThis.speechSynthesis) speechSynthesis.cancel();
}
async function showSession(){
 try {
  const s=await api.session();
  if(!getAllowed(s.role))throw new AuthRequired();
  role=s.role;$('roleBadge').textContent=role==='owner'?'👑 حساب المدير — صلاحيات الإدارة':'👤 الحساب الثاني — صلاحيات مقيدة';
  $('connection').textContent='جلسة متصلة';document.querySelector('.dot').classList.add('ready');
  $('hqLink').hidden=role!=='owner';$('officeLink').hidden=role!=='owner';
  if(lockTimer)clearTimeout(lockTimer);
  // Browser timer is convenience only; backend remains authoritative.
  lockTimer=setTimeout(lock,Math.max(1000,Number(s.expires_in||0)*1000));
  $('authWall').hidden=true;$('send').disabled=false;
  return true;
 } catch(e){lock();return false;}
}
function el(tag,cls,text){const x=document.createElement(tag);if(cls)x.className=cls;if(text!==undefined)x.textContent=String(text);return x;}
function addMessage(kind,body){
 const div=el('div','message '+kind,String(body).slice(0,3500));
 $('messages').append(div);$('messages').scrollTop=$('messages').scrollHeight;
 return div;
}
function setView(name){
 if(!role){lock();return;}
 const names={chat:'احچي ويا سُهيل',tenders:'المناقصات',files:'الملفات والطباعة',office:'المكتب والربط'};
 if(!(name in names))return;
 for(const id of Object.keys(names))$(id+'View').hidden=id!==name;
 $('screenTitle').textContent=names[name];
 for(const button of document.querySelectorAll('.nav-btn'))button.classList.toggle('selected',button.dataset.view===name);
 document.querySelector('.sidebar').classList.remove('open');
 if(name==='tenders'&&autoPlaying)startAutoLoop();else stopAutoLoop();
}
async function submit(text){
 const command=String(text||'').trim();
 if(!command||command.length>1200||!role)return;
 const local=parseScreenCommand(command);
 if(local){void handleScreenCommand(local);return;}
 if(messageBusy)return;
 if(!await showSession()){notice('انتهت الجلسة. سجّل الدخول من جديد.');return;}
 setView('chat');
 messageBusy=true;$('send').disabled=true;addMessage('user',command);
 const pending=addMessage('assistant','جاري إرسال الطلب إلى خادم الشركة...');
 try {
  const r=await api.turn({request_id:crypto.randomUUID(),conversation_id:conversationId,text:command,client:'aqsa-live'});
  const answer=String(r.speech_text||'الخادم ما رجّع نص رد.');
  pending.textContent=answer;lastSpeech=answer;
  if(r.status==='approval_required'){
    addMessage('system','مطلوب موافقة رسمية من المدير بالقناة المعتمدة. لا توجد موافقة تلقائية بالصوت أو من هذه الشاشة.');
  }
  showTurnResult(r);
  if(r.job?.job_id){activeJob=r.job.job_id;$('jobInfo').hidden=false;await refreshJob();}
 } catch(e){
  pending.textContent=e instanceof AuthRequired?'انتهت الجلسة، سجل الدخول مرة ثانية.':'تعذّر تنفيذ الطلب: '+String(e?.message||'خطأ في الاتصال');
  if(e instanceof AuthRequired)lock();
 } finally {messageBusy=false;$('send').disabled=!role;}
}
async function refreshJob(){
 const id=activeJob;if(!id||!role)return;
 try {
  const j=await api.job(id);
  if(id!==activeJob)return;
  const names={queued:'بالطابور',running:'قيد التنفيذ',completed:'مكتمل',failed:'فشل',cancelled:'ملغى',waiting_approval:'بانتظار موافقة',blocked:'معلّق'};
  const info=$('jobInfo');
  info.textContent='المهمة: '+String(j.title||id).slice(0,120)+' · الحالة: '+(names[j.state]||j.state);
  if(j.state==='completed'||j.state==='failed'||j.state==='cancelled') {activeJob=null;return;}
  jobTimer=setTimeout(refreshJob,6000);
 }catch(e){$('jobInfo').textContent='تعذّر تأكيد حالة المهمة من الخادم.';activeJob=null;if(e instanceof AuthRequired)lock();}
}
let tenders=[],tenderPage=1,tenderMeta={total:0,governorates:[]};
let tenderAbort=null,tenderGeneration=0,tenderSearchTimer=null;
function stopAutoLoop(){if(autoFrame)cancelAnimationFrame(autoFrame);autoFrame=0;autoFrameAt=0;}
function setAutoPlaying(playing,{announce=true}={}){
 autoPlaying=playing;stopAutoLoop();
 $('autoPause').disabled=!playing;$('autoResume').disabled=playing;
 $('broadcastTrack').textContent=playing?
  'المناقصات تتحرك ببطء؛ قل «سهيل توقف» لتثبيت القائمة، أو «افتحلي مناقصة 2» لعرض تفاصيلها.':
  'القائمة متوقفة. قل «سهيل كمل» أو اضغط استمرار حتى ترجع الحركة.';
 if(announce)$('screenVoiceStatus').textContent=playing?'حركة القائمة مستمرة':'حركة القائمة متوقفة';
 if(playing)startAutoLoop();
}
function startAutoLoop(){
 if(autoFrame||!autoPlaying||!role||$('tendersView').hidden||document.hidden||
   globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;
 autoFrameAt=0;autoFrame=requestAnimationFrame(autoStep);
}
function autoStep(ts){
 autoFrame=0;
 if(!autoPlaying||!role||$('tendersView').hidden||document.hidden)return;
 const viewport=$('tenderViewport');
 if(!autoFrameAt)autoFrameAt=ts;
 const dt=Math.min(65,ts-autoFrameAt);autoFrameAt=ts;
 if(viewport.scrollHeight>viewport.clientHeight+1){
  const max=viewport.scrollHeight-viewport.clientHeight;
  if(viewport.scrollTop<max-2){viewport.scrollTop=Math.min(max,viewport.scrollTop+SLOW_PIXELS_PER_SECOND*dt/1000);autoEndAt=0;}
  else if(!autoEndAt)autoEndAt=ts;
  else if(ts-autoEndAt>1600){autoEndAt=0;void advanceAutoPage();return;}
 }else if(tenders.length&&tenderMeta.total>PAGE_SIZE){
  if(!autoEndAt)autoEndAt=ts;
  else if(ts-autoEndAt>3500){autoEndAt=0;void advanceAutoPage();return;}
 }
 autoFrame=requestAnimationFrame(autoStep);
}
async function advanceAutoPage(){
 if(autoChangingPage||!autoPlaying||!role)return;
 autoChangingPage=true;
 try {
  const pages=Math.max(1,Math.ceil(tenderMeta.total/PAGE_SIZE));
  tenderPage=tenderPage<pages?tenderPage+1:1;
  selectedTenderId='';selectedTenderNumber=0;
  await refreshTenders();
  $('tenderViewport').scrollTop=0;
 }finally{autoChangingPage=false;if(autoPlaying)startAutoLoop();}
}
async function openTenderNumber(number){
 if(!role)return;
 const position=locateTenderNumber(number,PAGE_SIZE,tenderMeta.total);
 if(!position){
  $('screenVoiceStatus').textContent=`المناقصة رقم ${number} غير موجودة ضمن نتائج البحث الحالية (${tenderMeta.total}).`;
  return;
 }
 setAutoPlaying(false,{announce:false});
 if(position.page!==tenderPage){
  tenderPage=position.page;
  await refreshTenders();
 }
 const item=tenders[position.index];
 if(!item||locateTenderNumber(number,PAGE_SIZE,tenderMeta.total)?.page!==tenderPage){
  $('screenVoiceStatus').textContent='تغيّرت قائمة المناقصات؛ حدّث النتائج وأعد الاختيار.';
  return;
 }
 selectedTenderId=item.id;selectedTenderNumber=number;paintTenders();
 const target=[...$('tenders').children].find(x=>x.dataset.tenderId===item.id);
 const details=target?.querySelector('.tender-details');
 if(details){details.hidden=false;target.querySelector('button.tender-action').textContent='إخفاء البيانات';
  target.scrollIntoView({behavior:'smooth',block:'center'});
 }
 setView('tenders');
 $('screenVoiceStatus').textContent=`فتحت مناقصة ${number}، رقمها الحقيقي ${item.id}.`;
 sayArabic(`مناقصة رقم ${number}، ${item.title}. ${item.governorate||''}`);
}
async function handleScreenCommand(command){
 if(command.type==='pause'){setView('tenders');setAutoPlaying(false);return;}
 if(command.type==='resume'){setView('tenders');setAutoPlaying(true);return;}
 if(command.type==='open')await openTenderNumber(command.number);
}
function showTurnResult(turn){
 const result=presentationForTurn(turn),panel=$('screenResult');
 panel.replaceChildren();panel.hidden=true;
 if(result.kind==='idle'){setView('tenders');return;}
 if(result.kind==='none')return;
 const heading=el('h2','',({
  tender_list:'نتائج المناقصات من الخادم',get_tender_details:'بيانات المناقصة المختارة',
  analyze_tender:'التحليل الأولي للمناقصة',estimate_cost:'حساب الكلفة من المحرك',
  job_status:'حالة المهمة',draft_job:'طلب مسودة',requirements:'المتطلبات',
  draft_spec:'مواصفات المسودة',package_blocked:'ممنوع تجهيز الحزمة'
 })[result.kind]||'نتيجة الخادم');
 panel.append(heading);
 if(result.kind==='tender_list'){
  // Conversation result sets are often capped. Never overwrite the full loaded screen feed.
  const pages=Math.max(1,Math.ceil(result.total/result.pageSize));
  panel.append(el('p','',`بحث المحادثة: ${result.total} نتيجة بالمصدر. صفحة ${result.page+1} من ${pages} (معروضة ${result.items.length}). اختيار «الثانية» يكون ضمن الصفحة الحالية.`));
  const list=el('ul','chat-tender-results');
  for(const item of result.items)list.append(el('li','',item.id+' · '+item.title+' · '+item.governorate));
  panel.append(list);
  if(pages>1){
   const nav=el('div','chat-pages');
   const prev=el('button','secondary','→ الصفحة السابقة');prev.type='button';prev.disabled=result.page===0;
   const next=el('button','secondary','الصفحة التالية ←');next.type='button';next.disabled=result.page+1>=pages;
   prev.addEventListener('click',()=>void submit('الصفحة السابقة'));
   next.addEventListener('click',()=>void submit('الصفحة التالية'));
   nav.append(prev,next);panel.append(nav);
  }
 }else{
  if(result.tenderId)panel.append(el('small','', 'رقم المناقصة: '+result.tenderId));
  if(result.needsReview)panel.append(el('p','caution','نتيجة أولية؛ ما تعتبر موافقة رسمية أو مراجعة بشرية.'));
  const detail=result.details??result.job;
  if(detail!==undefined&&detail!==null){
   // Text-only rendering: never treat documents, tender titles or AI output as HTML.
   panel.append(el('pre','',JSON.stringify(detail,null,2).slice(0,9000)));
  }
  if(result.evidence?.length)panel.append(el('p','soft-note','مراجع مقدمة من الخادم: '+result.evidence.length+'. تحقّق من المصدر قبل القرار.'));
 }
 panel.hidden=false;
 if(['tender_list','get_tender_details','analyze_tender','estimate_cost','idle'].includes(result.kind))setView('tenders');
}
function updateFeedUI(){
 $('feedCount').textContent=tenderMeta.total+' مناقصة مطابقة في مصدر الخادم';
 $('deadlineCount').textContent='المواعيد ظاهرة في كل بطاقة مناقصة';
 const select=$('governorateFilter'), selected=select.value;
 const governors=tenderMeta.governorates||[];
 select.replaceChildren(new Option('كل المحافظات',''));
 for(const gov of governors)select.add(new Option(gov,gov));
 select.value=governors.includes(selected)?selected:'';
}
function paintTenders(){
 const page={items:tenders,total:tenderMeta.total,page:tenderPage,
  pages:Math.max(1,Math.ceil(tenderMeta.total/25)),
  from:tenderMeta.total?(tenderPage-1)*25+1:0,
  to:Math.min(tenderMeta.total,tenderPage*25)};
 const container=$('tenders');container.replaceChildren();
 for(const [index,item] of page.items.entries()){
  const globalNumber=(tenderPage-1)*PAGE_SIZE+index+1;
  const box=el('article','tender-card');
  box.dataset.tenderId=item.id;
  box.dataset.tenderNumber=String(globalNumber);
  box.classList.toggle('tender-selected',selectedTenderId===item.id);
  const identity=el('div','tender-identity');
  identity.append(el('strong','tender-number','مناقصة '+globalNumber),el('code','tender-id',item.id));
  box.append(identity);
  box.append(el('small',deadline(item).tone==='urgent'?'deadline-urgent':'',
   String(item.governorate||'غير محدد')+' · '+deadline(item).label));
  box.append(el('h2','',item.title||'مناقصة'));
  box.append(el('p','',item.issuer||'جهة غير مذكورة'));
  // Clicking a tender uses its stable ID from the authenticated server list.
  // Show only received fields; do not claim a verified full analysis or completed job.
  const button=el('button','secondary tender-action','فتح مناقصة '+globalNumber);
  const details=el('div','tender-details');
  details.hidden=true;
  const fields=[
    ['الرقم',item.id],['المحافظة',item.governorate],['القطاع',item.sector],
    ['تاريخ الغلق',item.closing_date||'غير متوفر'],['المصدر',item.source_name||'غير مذكور'],
    ['التحقق من المصدر',sourceLabel(item)]
  ];
  for(const [label,value] of fields)details.append(el('p','',label+': '+String(value||'غير متوفر')));
  if(item.source_url){
    const link=el('a','', 'فتح رابط المصدر');link.href=item.source_url;link.target='_blank';
    link.rel='noopener noreferrer';details.append(link);
  }
  details.append(el('p','soft-note','هذه بيانات قائمة المناقصات من الخادم، وليست دراسة أو موافقة رسمية.'));
  button.type='button';button.addEventListener('click',()=>{
    if(details.hidden){setAutoPlaying(false,{announce:false});selectedTenderId=item.id;selectedTenderNumber=globalNumber;}
    details.hidden=!details.hidden;button.textContent=details.hidden?'فتح مناقصة '+globalNumber:'إخفاء البيانات';
    if(!details.hidden)$('screenVoiceStatus').textContent='تفاصيل المناقصة '+globalNumber+' · '+item.id;
  });
  const readButton=el('button','secondary tender-read','🔊 اقرأ البيانات');
  readButton.type='button';
  readButton.setAttribute('aria-label','قراءة مناقصة '+globalNumber+' بالعربية');
  readButton.addEventListener('click',()=>{setAutoPlaying(false,{announce:false});sayArabic(
    `مناقصة رقم ${globalNumber}. ${item.title||'بدون عنوان'}. الجهة ${item.issuer||'غير محددة'}. المحافظة ${item.governorate||'غير محددة'}. تاريخ الغلق ${item.closing_date||'غير مذكور'}.`
  );});
  const actions=el('div','tender-card-actions');actions.append(button,readButton);
  box.append(actions,details);container.append(box);
 }
 if(!page.total)container.append(el('p','soft-note','لا توجد نتائج مطابقة في البيانات التي تم تحميلها.'));
 renderTenderPagination(page);
}
function renderTenderPagination(page){
 const nav=$('tenderPagination');
 nav.replaceChildren();
 nav.append(el('span','pager-status',`عرض ${page.from}–${page.to} من ${page.total} مناقصة مطابقة · صفحة ${page.page} من ${page.pages}`));
 if(page.pages<=1)return;
 const prev=el('button','secondary','→ السابق');prev.type='button';prev.disabled=page.page===1;
 const next=el('button','secondary','التالي ←');next.type='button';next.disabled=page.page===page.pages;
 const selector=el('select','pager-select');
 selector.setAttribute('aria-label','اختيار صفحة المناقصات');
 for(let i=1;i<=page.pages;i++)selector.add(new Option('صفحة '+i,i));
 selector.value=String(page.page);
 const go=target=>{setAutoPlaying(false,{announce:false});selectedTenderId='';selectedTenderNumber=0;
    tenderPage=target;void refreshTenders({reset:false});$('tenderViewport').scrollTop=0;};
 prev.addEventListener('click',()=>go(page.page-1));
 next.addEventListener('click',()=>go(page.page+1));
 selector.addEventListener('change',()=>go(Number(selector.value)));
 nav.append(prev,selector,next);
}
async function refreshTenders({reset=false}={}){
 if(!role)return;
 if(reset)tenderPage=1;
 if(tenderAbort)tenderAbort.abort();
 const controller=new AbortController();tenderAbort=controller;
 const sequence=++tenderGeneration;
 $('refreshTenders').disabled=true;
 $('tenderStatus').textContent='جاري تحميل صفحة المناقصات من الخادم...';
 try{
  const data=await api.getTenderPage({
   page:tenderPage-1,pageSize:PAGE_SIZE,query:$('tenderFilter').value.trim(),
   governorate:$('governorateFilter').value,signal:controller.signal
  });
  if(sequence!==tenderGeneration||!role)return;
  if(data.total>0&&!data.items.length&&tenderPage>1){
   tenderPage=1;return await refreshTenders();
  }
  tenders=data.items;
  tenderMeta={total:data.total,governorates:Array.isArray(data.governorates)?data.governorates:[]};
  $('tenderStatus').textContent=`تم تحميل ${tenders.length} مناقصة بالصفحة ${tenderPage} من أصل ${data.total} نتيجة مطابقة. البحث والتصفية يُنفّذان بالخادم على كل المصدر.`;
  updateFeedUI();paintTenders();if(autoPlaying)startAutoLoop();
 }catch(e){
  if(e?.name==='AbortError')return;
  if(sequence!==tenderGeneration)return;
  tenders=[];tenderMeta={total:0,governorates:[]};
  $('tenders').replaceChildren();$('tenderPagination').replaceChildren();
  $('tenderStatus').textContent='تعذّر جلب صفحة المناقصات: '+String(e.message||'خطأ');
  if(e instanceof AuthRequired)lock();
 }finally{
  if(sequence===tenderGeneration){tenderAbort=null;$('refreshTenders').disabled=false;}
 }
}
function searchTendersDebounced(){
 tenderPage=1;selectedTenderId='';selectedTenderNumber=0;
 $('tenderViewport').scrollTop=0;
 if(tenderSearchTimer)clearTimeout(tenderSearchTimer);
 tenderSearchTimer=setTimeout(()=>void refreshTenders(),350);
}
$('navigation').addEventListener('click',e=>{const btn=e.target.closest('[data-view]');if(!btn)return;setView(btn.dataset.view);if(btn.dataset.view==='tenders'&&!tenders.length)void refreshTenders();});
$('mobileMenu').addEventListener('click',()=>document.querySelector('.sidebar').classList.toggle('open'));
$('promptForm').addEventListener('submit',e=>{e.preventDefault();const text=$('prompt').value;$('prompt').value='';void submit(text);});
document.querySelectorAll('[data-prompt]').forEach(x=>x.addEventListener('click',()=>void submit(x.dataset.prompt)));
$('refreshTenders').addEventListener('click',()=>{void refreshTenders();});
$('autoPause').addEventListener('click',()=>setAutoPlaying(false));
$('autoResume').addEventListener('click',()=>setAutoPlaying(true));
$('tenderViewport').addEventListener('wheel',()=>setAutoPlaying(false,{announce:false}),{passive:true});
$('tenderViewport').addEventListener('touchstart',()=>setAutoPlaying(false,{announce:false}),{passive:true});
$('tenderViewport').addEventListener('keydown',e=>{
 if(['ArrowDown','ArrowUp','PageDown','PageUp','Home','End'].includes(e.key))setAutoPlaying(false,{announce:false});
});
$('screenVoiceForm').addEventListener('submit',e=>{
 e.preventDefault();const text=$('screenCommand').value;$('screenCommand').value='';void submit(text);
});
$('tenderFilter').addEventListener('input',searchTendersDebounced);
$('governorateFilter').addEventListener('change',searchTendersDebounced);
$('askPrint').addEventListener('click',()=>void submit('أريد طلب طباعة وثيقة محفوظة ومعتمدة، شنو الخطوة التالية؟'));
$('localFile').addEventListener('change',()=>{
 const file=$('localFile').files?.[0];if(!file){$('fileSummary').textContent='ما محدد ملف.';return;}
 const allowed=/\.(?:pdf|doc|docx|xls|xlsx)$/i.test(file.name),small=file.size<=20*1024*1024;
 $('fileSummary').textContent=allowed&&small?`${file.name} — ${(file.size/1048576).toFixed(2)} MB. ملف محلي فقط؛ لم يُرفع أو يُطبع.`:'صيغة غير مدعومة أو حجم يتجاوز 20MB. لم يتم رفع شيء.';
});
$('logout').addEventListener('click',async()=>{try{await api.logout();}finally{location.assign('/suhail-app/login.html');}});
function micStatus(message){
 $('micStatus').textContent=message;
 $('screenVoiceStatus').textContent=message;
 for(const id of ['mic','screenMic']){
  $(id).classList.toggle('listening',micRequested);
  $(id).setAttribute('aria-pressed',String(micRequested));
 }
 $('screenMic').textContent=micRequested?'🎙 إيقاف الاستماع':'🎙 تشغيل الاستماع';
}
function stopListening(){
 micRequested=false;
 if(micRestartTimer){clearTimeout(micRestartTimer);micRestartTimer=null;}
 const old=mic;mic=null;
 if(old){try{old.abort();}catch{}}
 micStatus('المايك مطفي. القائمة تگدر تستمر بالحركة.');
}
function runRecognition(){
 if(!micRequested||!role||document.hidden)return;
 const Recognition=globalThis.SpeechRecognition||globalThis.webkitSpeechRecognition;
 if(!Recognition||!globalThis.isSecureContext){stopListening();notice('الاستماع العربي يتطلب HTTPS ومتصفح يدعم التعرف على الكلام. الأوامر الكتابية شغالة بدون AI.');return;}
 const instance=new Recognition();mic=instance;
 instance.lang=micLocale;instance.continuous=true;instance.interimResults=false;instance.maxAlternatives=1;
 instance.onresult=e=>{
  for(let i=e.resultIndex;i<e.results.length;i++){
   if(!e.results[i].isFinal)continue;
   const words=String(e.results[i][0]?.transcript||'').trim();
   if(words){micStatus('سمعت: '+words+' — الاستماع مستمر');
     void submit(words);
   }
  }
 };
 instance.onerror=e=>{
  const error=String(e.error||'خطأ غير معروف');
  if(error==='language-not-supported'&&micLocale==='ar-IQ'){micLocale='ar-SA';micStatus('أجرّب التعرف بالعربية ar-SA');return;}
  if(error==='not-allowed'||error==='service-not-allowed'||error==='audio-capture'||error==='language-not-supported'||error==='network'){
   stopListening();notice('المتصفح ما وفّر تعرفاً عربياً مناسباً ('+error+'). استخدم الكتابة أو جرّب متصفح يدعم العربية.');
  }else micStatus('تعذّر تمييز الصوت ('+error+')، أحاول الاستماع مجدداً...');
 };
 instance.onend=()=>{
  if(mic!==instance)return;
  mic=null;
  if(micRequested&&role&&!document.hidden){
   micRestartTimer=setTimeout(()=>{micRestartTimer=null;runRecognition();},650);
  }
 };
 try{instance.start();micStatus('دا أسمعك بالعربي ('+micLocale+') — احچي: سهيل توقف، أو افتحلي مناقصة 2');}
 catch{
  stopListening();notice('المايك ما اشتغل. امنح الإذن للمتصفح أو استخدم الأوامر الكتابية.');
 }
}
function toggleListening(){
 if(micRequested){stopListening();return;}
 if(!role){notice('سجّل الدخول أولاً.');return;}
 micRequested=true;micLocale='ar-IQ';runRecognition();
}
$('mic').addEventListener('click',toggleListening);
$('screenMic').addEventListener('click',toggleListening);
document.addEventListener('visibilitychange',()=>{
 if(document.hidden){stopAutoLoop();if(micRequested)stopListening();}
 else if(autoPlaying)startAutoLoop();
});
function sayArabic(text){
 if(!globalThis.speechSynthesis||!globalThis.SpeechSynthesisUtterance){
  $('screenVoiceStatus').textContent='القراءة الصوتية مو مدعومة بهالمتصفح. تگدر تقرأ النص على الشاشة.';return;
 }
 const selected=selectArabicVoice(speechSynthesis.getVoices());
 // On some browsers getVoices() starts empty; ar-IQ still allows the browser to resolve a voice.
 if(!selected)$('screenVoiceStatus').textContent='ما لكيت صوت عربي صريح؛ أجرّب صوت العربية الافتراضي. إذا اللفظ مو صحيح فعّل صوت عربي بإعدادات جهازك.';
 if(micRequested&&mic){
  const current=mic;mic=null;try{current.abort();}catch{}
 }
 speechSynthesis.cancel();
 const utterance=new SpeechSynthesisUtterance(String(text||'').slice(0,1200));
 if(selected)utterance.voice=selected;
 utterance.lang=selected?.lang||'ar-IQ';
 utterance.rate=.86;utterance.pitch=1;
 const resumeMic=()=>{
  if(micRequested&&role&&!document.hidden&&!mic&&!micRestartTimer){
   micRestartTimer=setTimeout(()=>{micRestartTimer=null;runRecognition();},650);
  }
 };
 utterance.onend=resumeMic;
 utterance.onerror=()=>{$('screenVoiceStatus').textContent='تعذّرت قراءة النص بالعربية على هذا الجهاز. جرّب تثبيت صوت عربي أو استخدم النص.';resumeMic();};
 try{speechSynthesis.speak(utterance);}
 catch{$('screenVoiceStatus').textContent='تعذّر تشغيل قراءة العربية بهذا المتصفح.';resumeMic();}
}
$('speak').addEventListener('click',()=>{
 if(!lastSpeech){notice('ماكو جواب نصي من سُهيل بعد.');return;}
 sayArabic(lastSpeech);
});
$('screenSpeak').addEventListener('click',()=>sayArabic('هلا بيك، آني سهيل. هاي قائمة المناقصات. اكدر اقرأها بالعربي.'));
function paintClock(){
 const stamp=new Intl.DateTimeFormat('ar-IQ',{year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Baghdad'}).format(new Date());
 $('clock').textContent=stamp;$('feedClock').textContent=stamp;
}
paintClock();setInterval(paintClock,60000);
const notificationApi='/api/aqsa/v1/suhail/notifications';
let notificationLoading=false;
async function loadNotifications(){
 if(!role||notificationLoading)return;
 notificationLoading=true;
 const roleAtStart=role;
 try{
  const response=await fetch(notificationApi+'?limit=15',{credentials:'same-origin',cache:'no-store'});
  if(!role||roleAtStart!==role)return;
  if(response.status===503){
   $('notificationStatus').textContent='صندوق الإشعارات غير مفعّل على الخادم بعد';
   $('notificationCount').textContent='—';$('notificationItems').replaceChildren();return;
  }
  if(response.status===401){lock();return;}
  if(!response.ok)throw new Error('تعذّر جلب صندوق الإشعارات من الخادم');
  const payload=await response.json();
  if(!Array.isArray(payload.items))throw new Error('رد الإشعارات غير صحيح');
  const list=$('notificationItems');list.replaceChildren();
  for(const item of payload.items){
   if(!/^suhn_[a-f0-9]{48}$/.test(item.id||''))continue;
   const li=el('li',item.read_at===null?'notification-unread':'notification-read');
   const msg=el('p','',String(item.text||'إشعار عمل').slice(0,300));
   const when=Number.isFinite(Number(item.created_at))?
    new Date(Number(item.created_at)).toLocaleString('ar-IQ',{timeZone:'Asia/Baghdad'}):'';
   li.append(msg,el('small','',when));
   if(item.read_at===null){
    const button=el('button','simple','تمييز كمقروء');
    button.type='button';button.addEventListener('click',()=>void markNotificationRead(item.id));
    li.append(button);
   }
   list.append(li);
  }
  $('notificationStatus').textContent=list.children.length?'الإشعارات مأخوذة من سجلات الخادم':'ماكو إشعارات مسجلة لحسابك';
  // Read the actual account-wide unread total; this list is deliberately limited to 15.
  const countRes=await fetch(notificationApi+'/unread-count',{credentials:'same-origin',cache:'no-store'});
  if(countRes.status===401){lock();return;}
  if(!countRes.ok)throw new Error('تعذّر التأكد من عدد الإشعارات');
  const count=await countRes.json();
  if(!Number.isSafeInteger(count.unread)||count.unread<0)throw new Error('رد عدد الإشعارات غير صحيح');
  if(role&&roleAtStart===role)$('notificationCount').textContent=String(count.unread);
 }catch(e){
  if(role)$('notificationStatus').textContent=String(e?.message||'الإشعارات غير متاحة');
 }finally{notificationLoading=false;}
}
async function markNotificationRead(id){
 if(!/^suhn_[a-f0-9]{48}$/.test(id)||!role)return;
 try{
  const session=await fetch('/api/aqsa/v1/session',{credentials:'same-origin',cache:'no-store'});
  if(!session.ok)throw new Error('SESSION_UNAVAILABLE');
  const credentials=await session.json();
  const response=await fetch(notificationApi+'/'+encodeURIComponent(id)+'/read',{
   method:'POST',credentials:'same-origin',cache:'no-store',
   headers:{'X-Aqsa-Csrf':credentials.csrf_token}
  });
  if(response.status===401){lock();return;}
  if(!response.ok)throw new Error('الخادم رفض تحديث الإشعار');
  await loadNotifications();
 }catch(e){if(role)$('notificationStatus').textContent=String(e?.message||'تعذر تمييز الإشعار');}
}
$('refreshNotifications').addEventListener('click',()=>void loadNotifications());
setInterval(()=>{if(role)void loadNotifications();},30000);

async function memoryRequest(method,governorate){
 const session=await fetch('/api/aqsa/v1/session',{credentials:'same-origin',cache:'no-store'});
 if(!session.ok)throw new Error('SESSION_UNAVAILABLE');
 const credentials=await session.json();
 const res=await fetch('/api/aqsa/v1/suhail/memory/preference',{
  method,credentials:'same-origin',cache:'no-store',
  headers:{'Accept':'application/json',...(method==='PUT'?{'Content-Type':'application/json'}:{}),
   ...(method!=='GET'?{'X-Aqsa-Csrf':credentials.csrf_token}:{})},
  ...(method==='PUT'?{body:JSON.stringify({governorate})}:{})
 });
 if(!res.ok)throw new Error(res.status===503?'الذاكرة بعد ما مفعلة على الخادم':'رفض الخادم تحديث الذاكرة');
 return res.json();
}
async function loadMemory(){
 try {
  const result=await memoryRequest('GET');
  const v=result.preference?.governorate||'';
  $('memoryGovernorate').value=v;
  $('memoryStatus').textContent=v?'المحافظة محفوظة بحسابك فقط':'ماكو تفضيل محفوظ';
 }catch(e){$('memoryStatus').textContent=String(e.message||'الذاكرة غير متاحة');}
}
$('saveMemory').addEventListener('click',async()=>{
 const value=$('memoryGovernorate').value;
 if(!value){$('memoryStatus').textContent='اختار محافظة أو استخدم حذف';return;}
 try{await memoryRequest('PUT',value);$('memoryStatus').textContent='انحفظت المحافظة بحسابك على الخادم';}
 catch(e){$('memoryStatus').textContent=String(e.message||'فشل الحفظ');}
});
$('clearMemory').addEventListener('click',async()=>{
 try{await memoryRequest('DELETE');$('memoryGovernorate').value='';$('memoryStatus').textContent='انحذف التفضيل من ذاكرة الحساب';}
 catch(e){$('memoryStatus').textContent=String(e.message||'فشل الحذف');}
});
void showSession().then(ok=>{
 if(ok){setView('tenders');setAutoPlaying(true,{announce:false});
  void refreshTenders();void loadMemory();void loadNotifications();
 }else{notice('سجل دخولك حتى تظهر خدمات الشركة.');}
});
