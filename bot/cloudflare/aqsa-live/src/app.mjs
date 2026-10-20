const QS=new URLSearchParams(location.search);
if(QS.get('light')==='1')document.documentElement.classList.add('lightweight');
// embed=1: داخل التطبيق الموحّد (أقصى ون) — التطبيق يعرض القائمة. director=1 أو دور المدير: شاشة المناقصات وسُهيل بس.
if(QS.get('embed')==='1')document.documentElement.classList.add('embedded');
if(QS.get('director')==='1')document.documentElement.classList.add('director');
const isDirector=()=>document.documentElement.classList.contains('director');
import {createApi,AuthRequired,isLocalPreview} from './api.mjs';
import {micFailure,voiceSupport} from './voice.mjs';
import {deadline,readableDate,normalizeTenderList,normalizeJob,JOB_LABELS,renderableResult,limited} from './model.mjs';
import {insightModel,jobResultModel} from './insight.mjs';

function newId(){
  if(globalThis.crypto?.randomUUID)return globalThis.crypto.randomUUID();
  const bytes=new Uint8Array(16);
  if(globalThis.crypto?.getRandomValues)globalThis.crypto.getRandomValues(bytes);
  else for(let i=0;i<16;i++)bytes[i]=Math.floor(Math.random()*256); // IDs are correlation only, not auth tokens.
  bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
  const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}
const $=id=>document.getElementById(id);
const UI={
  screens:{tenders:$('tendersScreen'),assistant:$('assistantScreen'),work:$('workScreen')},
  api:createApi({useSessionCsrf:true,mode:isLocalPreview(window.location) && new URLSearchParams(window.location.search).get('mode')==='mock'?'mock':'real'}),
  tenders:[],selected:0,job:null,screen:'tenders',conversationId:newId(),
  requestController:null,jobController:null,tendersController:null,jobTimer:null,idleTimer:null,
  status:'idle',recognition:null,listening:false,micStart:0,micSeconds:0,micTurns:0,
  muted:false,spoken:'',lastUserActivity:Date.now(),authLocked:false,hasTenders:false,
  lockTimer:null,lastSessionCheck:0,company:'',companies:[]
};
const mock=UI.api.mode==='mock';
const setText=(id,value)=>{$(id).textContent=value;};
const el=(tag,className,text)=>{
  const e=document.createElement(tag);
  if(className)e.className=className;
  if(text!==undefined)e.textContent=String(text);
  return e;
};
function setNotice(message=''){setText('notice',message);$('notice').classList.toggle('hidden',!message);}
function setConnectivity(text,kind='good'){$('connectivity').className='connectivity '+kind;setText('connectivityText',text);}
function updateClock(){
  const now=new Date();
  setText('clock',new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Baghdad'}).format(now));
  setText('today',new Intl.DateTimeFormat('ar-IQ',{weekday:'long',day:'numeric',month:'long',timeZone:'Asia/Baghdad'}).format(now));
}
function userActivity(){
  UI.lastUserActivity=Date.now();
  // Activity keeps the server session alive (sliding 15 min); idle screens lock on their own.
  if(!mock&&!UI.authLocked&&UI.hasTenders&&Date.now()-UI.lastSessionCheck>120000)void checkSession();
}
function armLock(seconds){
  if(UI.lockTimer)clearTimeout(UI.lockTimer);
  // Client-side timer: locks and wipes the screen at session expiry even when the network is down.
  UI.lockTimer=seconds>0?setTimeout(()=>{lockScreen();setText('authTitle','انتهت الجلسة');},seconds*1000):null;
}
async function checkSession(){
  UI.lastSessionCheck=Date.now();
  try{
    const s=await UI.api.session();armLock(s.expires_in);UI.company=s.company_id;UI.companies=s.companies;
    if(s.role==='director')document.documentElement.classList.add('director');
    $('logoutButton').classList.remove('hidden');
    const pick=$('companySelect');pick.replaceChildren();
    for(const c of UI.companies){const o=el('option','',c);o.value=c;o.selected=c===UI.company;pick.append(o);}
    $('companyPick').classList.toggle('hidden',UI.companies.length<2);
  }catch(error){onError(error);}
}
function renderInsight(data){
  const box=$('insight'),model=insightModel(data);
  for(const id of ['insightRows','insightLists','insightNotes'])$(id).replaceChildren();
  box.className='insight'+(model?' '+model.tone:' hidden');
  if(!model){setText('insightTitle','');return;}
  setText('insightTitle',model.title);
  for(const [k,v] of model.rows)$('insightRows').append(el('dt','',k),el('dd','',v));
  for(const l of model.lists){const h=el('h4','',l.title),ul=el('ul');for(const i of l.items)ul.append(el('li','',i));$('insightLists').append(h,ul);}
  for(const n of model.notes)$('insightNotes').append(el('li','',n));
}

function showScreen(screen,{activity=false}={}){
  if(!UI.screens[screen]||UI.authLocked)return;
  UI.screen=screen;
  for(const [key,node] of Object.entries(UI.screens)){node.hidden=key!==screen;node.classList.toggle('current',key===screen);}
  for(const btn of document.querySelectorAll('[data-screen]')){
    const active=btn.dataset.screen===screen;
    btn.classList.toggle('active',active);
    if(active)btn.setAttribute('aria-current','page');else btn.removeAttribute('aria-current');
  }
  if(activity)userActivity();
}
function lockScreen(){
  UI.authLocked=true;UI.tenders=[];UI.job=null;UI.hasTenders=false;UI.company='';UI.companies=[];
  if(UI.lockTimer){clearTimeout(UI.lockTimer);UI.lockTimer=null;}
  renderInsight(null);$('messageInput').value='';$('logoutButton').classList.add('hidden');$('companyPick').classList.add('hidden');
  UI.conversationId=newId();
  abortTurn();stopRecognition();stopSpeech();stopJobPolling();
  if(UI.tendersController)UI.tendersController.abort();
  renderTenders();renderJob();
  setText('transcript','');setText('reply','');
  $('authOverlay').classList.remove('hidden');
  setConnectivity('يلزم تسجيل دخول','error');setNotice('');
}
function unlockScreen(){$('authOverlay').classList.add('hidden');UI.authLocked=false;}
function onError(error,{fromTenders=false}={}){
  if(error?.name==='AbortError')return;
  if(error instanceof AuthRequired){lockScreen();return;}
  const message=limited(error?.message,220)||'صار خطأ غير متوقع';
  setNotice(message+(fromTenders && UI.hasTenders?' — نعرض آخر بيانات مقروءة ويمكن تكون قديمة.':''));
  setConnectivity(navigator.onLine?'تعذر الاتصال بالخادم':'بدون إنترنت','offline');
  if(fromTenders)setText('lastUpdate',UI.hasTenders?'بيانات قديمة — تعذر التحديث':'تعذر التحديث');
}
function renderTenders(){
  const items=UI.tenders;
  if(items.some(x=>x.is_mock))$('mockBanner').classList.remove('hidden');
  setText('tenderCount',String(items.length).padStart(2,'0'));
  setText('urgentCount',String(items.filter(i=>['urgent','soon'].includes(deadline(i).tone)).length).padStart(2,'0'));
  setText('governorateCount',String(new Set(items.map(i=>i.governorate).filter(i=>i!=='محافظة غير محددة')).size).padStart(2,'0'));
  if(UI.selected>=items.length)UI.selected=0;
  const tender=items[UI.selected];
  setText('featureCounter',tender?`${UI.selected+1} / ${items.length}`:'—');
  setText('featuredGovernorate',tender?.governorate||'غير محددة');
  setText('featuredTitle',tender?.title||'ماكو مناقصات متوفرة للعرض');
  setText('featuredSector',tender?.sector||'غير متوفر');
  setText('featuredDate',tender?readableDate(tender.closing_date):'غير متوفر');
  const status=deadline(tender);
  setText('featureTone',status.label);
  $('featureTone').className='deadline-chip '+status.tone;
  const source=$('featuredSource');source.replaceChildren();
  if(!tender){source.textContent='مصدر غير متوفر';}
  else{
    const verification=tender.is_mock?'تجريبي غير حقيقي':tender.source_verified?'مصدر موثّق':'المصدر غير موثّق';
    source.append(document.createTextNode(`${tender.source_name||'المصدر غير محدد'} · ${verification}`));
    if(tender.source_url&&tender.source_verified){
      const link=el('a','',' ↗ المصدر');
      link.href=tender.source_url;link.target='_blank';link.rel='noopener noreferrer';link.style.color='var(--mint)';
      source.append(link);
    }
  }
  $('nextTender').disabled=items.length<2;$('prevTender').disabled=items.length<2;
  const track=$('tickerTrack');track.replaceChildren();
  if(!items.length){
    track.classList.add('not-animated');track.append(el('div','mini-tender','لا تتوفر بيانات مناقصات حالياً.'));return;
  }
  const renderSet=(ariaHidden=false)=>{
    const set=el('div','ticker-set');
    if(ariaHidden)set.setAttribute('aria-hidden','true');
    for(const item of items){
      const card=el('article','mini-tender');
      card.dataset.tone=deadline(item).tone;
      const top=el('div','mini-top');
      top.append(el('strong','',item.governorate),el('span','mini-date',deadline(item).label));
      card.append(top,el('div','mini-title',item.title),el('div','mini-sector',item.sector));
      set.append(card);
    }
    return set;
  };
  track.classList.toggle('not-animated',items.length<2);
  track.style.setProperty('--ticker-seconds',`${Math.min(220,Math.max(75,items.length*20))}s`);
  track.append(renderSet(),...(items.length>1?[renderSet(true)]:[]));
}
function applyTenders(payload){
  UI.tenders=normalizeTenderList(payload);UI.hasTenders=true;
  renderTenders();
  setText('lastUpdate',new Intl.DateTimeFormat('ar-IQ',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Baghdad'}).format(new Date()));
  setConnectivity(mock?'وضع تجربة محلي':'المصدر متصل');setNotice('');
}
async function refreshTenders(){
  if(UI.authLocked&&mock)return;
  UI.tendersController?.abort();
  const control=new AbortController();UI.tendersController=control;
  try{const data=await UI.api.getTenders(control.signal);if(control.signal.aborted)return;unlockScreen();applyTenders(data.items);if(!mock&&Date.now()-UI.lastSessionCheck>60000)void checkSession();}
  catch(error){onError(error,{fromTenders:true});}
}
function renderJob(){
  const job=UI.job;
  $('jobState').className='job-pill '+(job?.state||'');
  setText('jobState',job?(job.uncertain?'غير مؤكدة — راجعها':job.reconciled?'مكتملة (وصلت بعد انقطاع)':JOB_LABELS[job.state]):'لا توجد مهمة');
  setText('jobTitle',job?.title||'ماكو مهمة قيد المتابعة');
  setText('jobSubject',job?.tender_title||'اطلب من سُهيل متابعة مهمة حتى تظهر تفاصيلها.');
  setText('jobId',job?.job_id||'—');
  let label='بانتظار الحالة',progress=0;
  if(job?.state==='running'){progress=job.progress??0;label=job.progress==null?'تنفيذ مستمر — النسبة غير متوفرة':`${job.progress}% بحسب الخادم`;}
  else if(job?.state==='completed'){progress=100;label='النتيجة وردت من الخادم';}
  else if(job?.state==='failed'&&job.uncertain){label='ما نعرف إذا انكتب الملف — ما راح يتعاد لحاله';}
  else if(job?.state==='failed'){label='توقّف بسبب فشل';}
  else if(job?.state==='offline'){label='الجهاز غير متصل';}
  else if(job?.state==='approval_required'){label='بانتظار الموافقة الموثقة';}
  setText('progressLabel',label);
  $('progressFill').style.width=progress+'%';
  $('progressBar').setAttribute('aria-valuenow',String(progress));
  const details={
    received:'تم استلام الطلب، ولسّه ما بدأ التنفيذ.',
    approval_required:'هذه المهمة تحتاج موافقة من النظام المصادق عليه.',
    queued:'المهمة بالطابور ولم تبدأ بعد.',
    running:'العمل مستمر. لا نعدّه مكتمل قبل تأكيد الخادم.',
    completed:'الخادم أبلغ بالاكتمال؛ النتيجة المبينة هي المصدر المعتمد للعرض.',
    failed:'فشل تنفيذ المهمة حسب الخادم.',
    offline:'وكيل اللابتوب غير متصل حسب حالة الخادم.'
  };
  setText('jobDetail',job?(job.error||details[job.state]):'ما تظهر نتيجة بدون تأكيد فعلي من الخادم.');
  $('approvalNote').classList.toggle('hidden',!job?.approval_required);
  const body=$('resultBody');
  body.replaceChildren();body.className='result-body';
  if(!job||job.state!=='completed'){
    body.append(el('div','empty-graphic','▧'),el('strong','',job?.state==='failed'?'المهمة فشلت':job?.state==='offline'?'الجهاز غير متصل':'ماكو نتيجة للعرض بعد'),
      el('p','',job?.error||'لما يرجّع الخادم نتيجة مكتملة ومصرّح بعرضها، رح تظهر هنا.'));return;
  }
  const device=jobResultModel(job);
  if(device){
    body.classList.add('has-result');body.append(el('h3','',device.title));
    const dl=el('dl','result-rows');for(const [k,v] of device.rows)dl.append(el('dt','',k),el('dd','',v));body.append(dl);return;
  }
  const content=renderableResult(job.result);
  if(content.kind==='none'){
    body.append(el('div','empty-graphic','○'),el('strong','','اكتملت حالة المهمة بدون محتوى معروض'),
      el('p','','الخادم ما رجّع نتيجة مصرح بعرضها.'));return;
  }
  body.classList.add('has-result');
  if(content.kind==='text')body.append(el('h3','','النتيجة'),el('pre','',content.text));
  else if(content.kind==='document_preview')body.append(el('h3','',content.title||'معاينة وثيقة مصرّح بها'),el('pre','',content.text));
  else {
    body.append(el('h3','',content.kind==='costing_table'?'جدول التكاليف':'مقارنة المجهزين'));
    const wrap=el('div','table-wrap'),table=el('table'),thead=el('thead'),tr=el('tr');
    for(const col of content.columns)tr.append(el('th','',col));
    thead.append(tr);table.append(thead);
    const tbody=el('tbody');
    for(const row of content.rows){const r=el('tr');for(const cell of row)r.append(el('td','',cell));tbody.append(r);}
    table.append(tbody);wrap.append(table);body.append(wrap);
  }
}
function stopJobPolling(){
  if(UI.jobTimer){clearTimeout(UI.jobTimer);UI.jobTimer=null;}
  UI.jobController?.abort();UI.jobController=null;
}
function startJobPolling(){
  stopJobPolling();
  if(!UI.job?.job_id||['completed','failed'].includes(UI.job.state)||UI.authLocked)return;
  UI.jobTimer=setTimeout(pollJob,6500);
}
async function pollJob(){
  UI.jobTimer=null;
  if(document.hidden || UI.authLocked){startJobPolling();return;}
  const id=UI.job?.job_id;if(!id)return;
  const control=new AbortController();UI.jobController=control;
  try{
    const job=await UI.api.job(id,control.signal);
    if(!control.signal.aborted&&UI.job?.job_id===id){const was=UI.job.state;UI.job=job;renderJob();
      // إشعار لمّا المهمة تخلص فعلاً (حسب الخادم) حتى لو الشاشة رجعت للمناقصات
      if(was!==job.state&&['completed','failed'].includes(job.state))setNotice(job.state==='completed'&&!job.uncertain?'✅ خلصت: '+job.title:'⚠️ '+job.title+' — '+(job.uncertain?'غير مؤكدة، راجعها':'ما اكتملت'));setConnectivity(mock?'وضع تجربة محلي':'المصدر متصل');setNotice('');}
  }catch(error){onError(error);}
  if(!control.signal.aborted)startJobPolling();
}
function setVoiceState(state,help){
  UI.status=state;
  $('voiceStage').dataset.state=state;
  const labels={idle:'سُهيل جاهز يسمعك',listening:'دا أسمعك...',processing:'دا أفهم طلبك...',speaking:'سُهيل دا يحچي...',working:'دا أشتغل على طلبك...',error:'الصوت غير متاح'};
  setText('voiceState',labels[state]||labels.idle);setText('assistantPhase',labels[state]||'جاهز');
  if(help)setText('voiceHelp',help);
  setText('micLabel',state==='listening'?'إيقاف الاستماع':'ابدأ الحچي');
  $('micButton').setAttribute('aria-pressed',String(state==='listening'));
}
function stopSpeech(){
  if('speechSynthesis' in window){try{window.speechSynthesis.cancel();}catch{}}
  if(UI.status==='speaking')setVoiceState('idle');
}
function speak(text){
  if(UI.muted||!text||!('speechSynthesis' in window))return setVoiceState('idle');
  const utter=new SpeechSynthesisUtterance(text.slice(0,500));
  utter.lang='ar-IQ';utter.rate=.92;utter.pitch=1;
  const voices=window.speechSynthesis.getVoices();
  utter.voice=voices.find(v=>v.lang.toLowerCase()==='ar-iq')||voices.find(v=>v.lang.toLowerCase().startsWith('ar'))||null;
  utter.onend=()=>{if(UI.spoken===text&&UI.status==='speaking')setVoiceState('idle');};
  utter.onerror=()=>{if(UI.status==='speaking')setVoiceState('idle','فشل تشغيل الصوت، الرد موجود كتابةً.');};
  UI.spoken=text;
  setVoiceState('speaking');window.speechSynthesis.cancel();window.speechSynthesis.speak(utter);
}
function stopRecognition(){
  if(!UI.recognition)return;
  const current=UI.recognition;UI.recognition=null;UI.listening=false;
  try{current.onresult=null;current.onerror=null;current.onend=null;current.abort();}catch{}
  if(UI.micStart){UI.micSeconds+=Math.max(0,(Date.now()-UI.micStart)/1000);UI.micStart=0;}
  setText('usageText',`جلسات مايك: ${UI.micTurns} · وقت تفعيل: ${Math.round(UI.micSeconds)} ثانية (تقديري)`);
}
function abortTurn(){
  if(UI.requestController){UI.requestController.abort();UI.requestController=null;}
  $('sendButton').disabled=false;
}
function cancelAll(){
  stopRecognition();abortTurn();stopSpeech();setVoiceState('idle','تم إيقاف واجهة الصوت والطلب الجاري. المهمات المرسلة للخادم ما تنلغى من هنا.');
}
async function submitTurn(text){
  text=limited(text,1200);
  if(!text||UI.authLocked)return;
  userActivity();stopRecognition();abortTurn();stopSpeech();
  setText('transcript',text);setText('reply','بانتظار رد الخادم…');$('messageInput').value='';
  showScreen('assistant');
  const request={request_id:newId(),conversation_id:UI.conversationId,text,client:'aqsa-live'};
  const control=new AbortController();UI.requestController=control;
  $('sendButton').disabled=true;setVoiceState('processing','تم إرسال النص للمساعد؛ بانتظار رد الخادم.');
  try{
    const reply=await UI.api.turn(request,control.signal);
    if(control.signal.aborted)return;
    if(reply.request_id&&reply.request_id!==request.request_id)throw new Error('معرّف الرد غير مطابق للطلب');
    if(reply.conversation_id&&reply.conversation_id!==request.conversation_id)throw new Error('معرّف المحادثة غير مطابق');
    setText('reply',reply.speech_text||'ماكو رد نصي من الخادم.');
    renderInsight(reply.data);
    if(reply.data?.kind==='tender_list'){applyTenders(reply.data.items);}
    if(reply.job){UI.job=reply.job;renderJob();startJobPolling();}
    if(reply.status==='approval_required')setNotice('الإجراء يحتاج موافقة رسمية مصادق عليها؛ الصوت ما يمثّل موافقة.');
    else if(reply.status==='error')setNotice(reply.speech_text||'الخادم بلغ عن خطأ.');
    else setNotice('');
    // A result card (analysis, cost, gaps, decision rule) lives on the assistant screen: keep it in view.
    if(reply.screen!=='assistant'&&!insightModel(reply.data))showScreen(reply.screen);
    else showScreen('assistant');
    setVoiceState(reply.job?.state==='running'?'working':'idle');
    speak(reply.speech_text);
  }catch(error){
    if(error?.name!=='AbortError'){
      onError(error);setText('reply','تعذر الحصول على جواب موثّق من الخادم.');setVoiceState('error','تگدر تحاول مرة ثانية أو تستخدم الكتابة.');
    }
  }finally{
    if(UI.requestController===control){UI.requestController=null;$('sendButton').disabled=false;}
  }
}
function startRecognition(){
  userActivity();stopSpeech();
  if(UI.listening){stopRecognition();setVoiceState('idle');return;}
  if(UI.authLocked)return;
  const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
  const support=voiceSupport({SpeechRecognition:Speech,secureContext:window.isSecureContext});
  if(!support.supported){setVoiceState('error',support.reason);return;}
  try{
    const recognizer=new Speech();
    recognizer.lang='ar-IQ';recognizer.continuous=false;recognizer.interimResults=true;recognizer.maxAlternatives=1;
    UI.recognition=recognizer;UI.listening=true;UI.micTurns++;UI.micStart=Date.now();
    setVoiceState('listening','المايك يشتغل بهالجلسة فقط. لا يوجد استماع دائم أو كلمة تنبيه.');
    let finalText='',errorFlag=false;
    recognizer.onresult=ev=>{
      if(UI.recognition!==recognizer)return;
      let interim='';
      for(let i=ev.resultIndex;i<ev.results.length;i++){
        const t=limited(ev.results[i][0]?.transcript,1200);
        if(ev.results[i].isFinal)finalText+=(finalText?' ':'')+t;else interim+=t;
      }
      setText('transcript',finalText||interim||'دا أسمع…');
    };
    recognizer.onerror=ev=>{
      if(UI.recognition!==recognizer)return;
      errorFlag=true;stopRecognition();
      setVoiceState('error',micFailure(ev.error));
    };
    recognizer.onend=()=>{
      if(UI.recognition!==recognizer)return;
      stopRecognition();
      if(!errorFlag&&finalText.trim())void submitTurn(finalText);
      else if(!errorFlag)setVoiceState('idle','ما تم التقاط كلام واضح. اضغط المايك وجرب مرة ثانية.');
    };
    recognizer.start();
  }catch{stopRecognition();setVoiceState('error','تعذر تشغيل المايك. تأكد من الإذن وجرب الكتابة.');}
}
function initDev(){
  if(!mock)return;
  $('mockBanner').classList.remove('hidden');$('devPanel').classList.remove('hidden');
  const labels={queued:'بالطابور',running:'قيد العمل',completed:'مكتملة',failed:'فشلت',offline:'لابتوب مطفي',
    approval:'تحتاج موافقة',clarification:'سؤال توضيحي',costing:'تكاليف',suppliers:'مجهزين',error:'خطأ'};
  for(const [key,label] of Object.entries(labels)){
    const b=el('button','',label);b.type='button';
    b.addEventListener('click',()=>{
      userActivity();stopSpeech();
      const reply=UI.api.scenario(key,{request_id:newId(),conversation_id:UI.conversationId});
      setText('reply',reply.speech_text);
      if(reply.job){UI.job=reply.job;renderJob();startJobPolling();}
      showScreen(reply.screen,{activity:true});setNotice('سيناريو تجريبي فقط — لا يمثل اتصالاً أو نتيجة حقيقية.');
    });
    $('devButtons').append(b);
  }
  $('devToggle').addEventListener('click',()=>{$('devPanel').classList.add('hidden');$('devShow').classList.remove('hidden');});
  $('devShow').addEventListener('click',()=>{$('devPanel').classList.remove('hidden');$('devShow').classList.add('hidden');});
}
function init(){
  updateClock();setInterval(updateClock,30000);
  initDev();renderTenders();renderJob();
  for(const btn of document.querySelectorAll('[data-screen]'))
    btn.addEventListener('click',()=>{showScreen(btn.dataset.screen,{activity:true});if(btn.dataset.screen!=='assistant')stopSpeech();});
  $('nextTender').addEventListener('click',()=>{if(UI.tenders.length){UI.selected=(UI.selected+1)%UI.tenders.length;renderTenders();userActivity();}});
  $('prevTender').addEventListener('click',()=>{if(UI.tenders.length){UI.selected=(UI.selected-1+UI.tenders.length)%UI.tenders.length;renderTenders();userActivity();}});
  $('refreshTenders').addEventListener('click',()=>{userActivity();void refreshTenders();});
  $('textForm').addEventListener('submit',e=>{e.preventDefault();void submitTurn($('messageInput').value);});
  for(const btn of document.querySelectorAll('[data-example]'))btn.addEventListener('click',()=>void submitTurn(btn.dataset.example));
  $('micButton').addEventListener('click',startRecognition);
  $('suhailOrb').addEventListener('click',()=>{showScreen('assistant',{activity:true});startRecognition();});
  $('muteButton').addEventListener('click',()=>{UI.muted=!UI.muted;$('muteButton').setAttribute('aria-pressed',String(UI.muted));$('muteButton').textContent=UI.muted?'×':'♫';if(UI.muted)stopSpeech();userActivity();});
  $('cancelButton').addEventListener('click',()=>{cancelAll();userActivity();});
  $('authRetry').addEventListener('click',()=>{unlockScreen();void refreshTenders();});
  $('logoutButton').addEventListener('click',async()=>{const api=UI.api;lockScreen();setText('authTitle','انقفلت الشاشة');try{await api.logout?.();}catch{}});
  $('companySelect').addEventListener('change',async e=>{
    const id=e.target.value;if(!id||id===UI.company)return;
    abortTurn();stopJobPolling();UI.job=null;renderJob();renderInsight(null);UI.conversationId=newId();
    try{await UI.api.switchCompany(id);UI.company=id;setNotice('تغيّرت الشركة؛ المحادثة والاختيار السابق انمسحوا.');void refreshTenders();}catch(error){onError(error);}
  });
  for(const ev of ['pointerdown','keydown'])document.addEventListener(ev,userActivity,{passive:true});
  window.addEventListener('offline',()=>{setConnectivity('بدون إنترنت','offline');setNotice('الاتصال انقطع. لن نعرض نتائج جديدة حتى يرجع الخادم.');});
  window.addEventListener('online',()=>{if(!UI.authLocked)void refreshTenders();});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!UI.authLocked)void refreshTenders();});
  window.addEventListener('pagehide',()=>{stopRecognition();stopSpeech();abortTurn();stopJobPolling();});
  setInterval(()=>{if(!document.hidden&&!UI.authLocked)void refreshTenders();},180000);
  setInterval(()=>{
    // بعض محركات الصوت ما تبلّغ نهاية الكلام؛ بعد 90 ثانية نعتبره خلص حتى الشاشة ما تعلگ
    const stuckSpeech=UI.status==='speaking'&&Date.now()-UI.lastUserActivity>90000;
    if(UI.authLocked||UI.screen==='tenders'||UI.listening||UI.status==='processing'||(UI.status==='speaking'&&!stuckSpeech))return;
    // المدير: بعد ما يخلص الحچي ترجع شاشة المناقصات بسرعة؛ المهام تبقى تشتغل بالخلفية
    if(Date.now()-UI.lastUserActivity>(isDirector()?30000:80000)){showScreen('tenders');setVoiceState('idle');}
  },10000);
  void refreshTenders();
}
init();
