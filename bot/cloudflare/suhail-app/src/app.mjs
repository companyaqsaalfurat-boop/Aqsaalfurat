import {createApi,AuthRequired} from '/aqsa-live/src/api.mjs';
import {createSpeechController,edgeAdvice,playTestTone,voiceLabel,NO_ARABIC_VOICE} from '/aqsa-live/src/voice.mjs';
import {presentationForTurn,sourceLabel,deadline} from './screen.mjs';
import {locateTenderNumber,normalizeSpeech} from './local-controls.mjs';
import {classifyOfficeCommand,isWakeWord,shouldHandleTranscript} from './office-intents.mjs';
import {greeting,summarize,closingSoon,barShare} from './dashboard.mjs';
import {insightModel,jobResultModel} from '/aqsa-live/src/insight.mjs';
const $=id=>document.getElementById(id);
const api=createApi({useSessionCsrf:true});
let role='',messageBusy=false,mic=null,lastSpeech='',conversationId=crypto.randomUUID();
let activeJob=null,jobTimer=null,lockTimer=null;
const PAGE_SIZE=25, SLOW_PIXELS_PER_SECOND=17;
let autoPlaying=true,autoFrame=0,autoFrameAt=0,autoChangingPage=false,autoEndAt=0;
let selectedTenderId='',selectedTenderNumber=0;
let micRequested=false,micRestartTimer=null,micLocale='ar-IQ';
let voiceActivated=false,voiceArmedUntil=0,isSpeaking=false,speakingText='',speechJob=null,lastVoiceCommand='',lastVoiceAt=0,micFailures=0;
let currentView='home',drawerReturnFocus=null;
const GREETING='أهلاً وسهلاً بيك، نورت المكتب. آني سهيل، حاضر وياك. شتريد نسوي اليوم؟';
const GOV_LABELS={Kirkuk:'كركوك',Baghdad:'بغداد',Basra:'البصرة',Nineveh:'نينوى','Salah al-Din':'صلاح الدين',Anbar:'الأنبار'};
const govLabel=g=>GOV_LABELS[g]||String(g||'غير محدد');
// Items carry Arabic names while the server filter takes its own keys; map back before filtering.
const govKey=name=>(tenderMeta.governorates||[]).find(k=>k===name||govLabel(k)===name)||Object.keys(GOV_LABELS).find(k=>GOV_LABELS[k]===name)||name;
// One shared engine with the main app: picks the Iraqi/natural Arabic voice, splits long replies,
// wakes a paused engine and explains silence (usually: Windows Chrome has no Arabic voice → use Edge).
const speech=createSpeechController({synthesis:globalThis.speechSynthesis,Utterance:globalThis.SpeechSynthesisUtterance,
 onState:state=>{
  if(state==='speaking'){isSpeaking=true;avatarState('speaking','سُهيل دا يحچي… گول «سهيل توقف» أو اضغط توقف.');return;}
  if(!isSpeaking)return;
  isSpeaking=false;speakingText='';speechJob=null;
  avatarState(micRequested?'listening':'idle',micRequested?'خلصت القراءة، دا أسمعك':'خلصت القراءة');
 },
 onError:message=>{
  isSpeaking=false;speakingText='';speechJob=null;
  if(message===NO_ARABIC_VOICE)message='سُهيل ساكت لأن المتصفح ما بيه صوت عربي — الحل تحت.';
  if(message){$('screenVoiceStatus').textContent=message;avatarState(micRequested?'listening':'idle',message);}
  renderSoundAdvice();
 }});
function avatarState(state,message=''){
 const avatar=$('suhailAvatar');
 const names={idle:'بانتظارك',listening:'يسمعك',speaking:'يحچي',thinking:'يفكر',working:'يشتغل'};
 if(avatar){avatar.className='suhail-avatar is-'+state;avatar.setAttribute('aria-label','سُهيل '+(names[state]||state));}
 if(message&&$('avatarStatus'))$('avatarStatus').textContent=message;
}
function voiceEnvironment(){
 const recognition=!!(globalThis.SpeechRecognition||globalThis.webkitSpeechRecognition);
 const voice=!!(globalThis.speechSynthesis&&globalThis.SpeechSynthesisUtterance);
 const secure=globalThis.isSecureContext===true;
 const msg=(!secure?'يلزم HTTPS أو localhost · ':'')+
   (recognition?'التعرف على الكلام متوفر بالمتصفح':'التعرف الصوتي غير مدعوم بهذا المتصفح')+
   ' · '+(voice?'النطق متاح حسب أصوات الجهاز':'النطق غير مدعوم');
 $('voiceSupport').textContent=msg;
 if(!voice)$('deviceSoundStatus').textContent='🔇 بدون صوت';
 $('officeConnection').textContent=globalThis.navigator?.onLine===false?'⚠ بدون اتصال':'● متصل';
 return {recognition,voice,secure};
}
function stopSpokenResponse(){
 speech.stop();
 if(globalThis.speechSynthesis){try{speechSynthesis.cancel();}catch{}}
 isSpeaking=false;speakingText='';speechJob=null;
 avatarState(micRequested?'listening':'idle',micRequested?'أسمعك · گول سهيل وبعدها أمرك':'تم إيقاف الكلام');
}

// Theme: automatic by device, or chosen for this page only (no browser storage on shared office machines).
let themeChoice='auto';
function applyTheme(choice){
 themeChoice=['dark','light'].includes(choice)?choice:'auto';
 if(themeChoice==='auto')delete document.documentElement.dataset.theme;
 else document.documentElement.dataset.theme=themeChoice;
 for(const b of document.querySelectorAll('[data-theme-choice]'))b.setAttribute('aria-pressed',String(b.dataset.themeChoice===themeChoice));
 $('themeToggle').title={auto:'المظهر: تلقائي',dark:'المظهر: ليلي',light:'المظهر: نهاري'}[themeChoice];
}

const getAllowed = (r)=>r==='owner'||r==='director';
const clearJobs=()=>{if(jobTimer){clearTimeout(jobTimer);jobTimer=null;}activeJob=null;};
let noticeTimer=null;
const notice=msg=>{const n=$('notice');n.textContent=msg;n.hidden=!msg;if(noticeTimer)clearTimeout(noticeTimer);if(msg)noticeTimer=setTimeout(()=>{n.hidden=true;},9000);};
function lock(){
 clearJobs();stopAutoLoop();stopListening();stopSpokenResponse();if(lockTimer)clearTimeout(lockTimer);
 closeDrawer();closePalette();setTvMode(false);
 role='';$('roleBadge').textContent='غير مسجل';$('connection').textContent='غير متصل';
 $('messages').replaceChildren();$('tenders').replaceChildren();$('tenderPagination').replaceChildren();$('jobInfo').hidden=true;
 $('screenResult').hidden=true;$('broadcastTrack').textContent='تحتاج جلسة موثّقة لعرض المناقصات';
 $('memoryStatus').textContent='سجّل الدخول لعرض التفضيل المحفوظ';
 $('notificationItems').replaceChildren();$('notificationCount').textContent='—';
 $('notificationStatus').textContent='سجّل الدخول حتى تظهر إشعارات حسابك';
 $('soonList').replaceChildren();$('govBars').replaceChildren();
 for(const id of ['statOpen','statUrgent','statWeek','statKirkuk'])$(id).textContent='—';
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
  role=s.role;$('roleBadge').textContent=role==='owner'?'👑 حارث — صلاحيات كاملة':'🧑‍💼 المدير — المناقصات والقرارات';
  $('connection').textContent='جلسة متصلة';document.querySelector('.dot').classList.add('ready');
  $('hqLink').hidden=role!=='owner';$('officeLink').hidden=role!=='owner';
  paintGreeting();
  if(lockTimer)clearTimeout(lockTimer);
  // Browser timer is convenience only; backend remains authoritative.
  lockTimer=setTimeout(lock,Math.max(1000,Number(s.expires_in||0)*1000));
  $('authWall').hidden=true;$('send').disabled=false;
  return true;
 } catch(e){lock();return false;}
}
function paintGreeting(){
 $('greeting').textContent=greeting(role);
 $('todayDate').textContent=new Intl.DateTimeFormat('ar-IQ',{weekday:'long',day:'numeric',month:'long',timeZone:'Asia/Baghdad'}).format(new Date());
}
function el(tag,cls,text){const x=document.createElement(tag);if(cls)x.className=cls;if(text!==undefined)x.textContent=String(text);return x;}
function addMessage(kind,body){
 const div=el('div','message '+kind,String(body).slice(0,3500));
 $('messages').append(div);$('messages').scrollTop=$('messages').scrollHeight;
 return div;
}
const VIEWS={home:['سُهيل','اليوم'],chat:['سُهيل','احچي ويا سُهيل'],tenders:['منصة المناقصات','المناقصات'],
 files:['المكتب','الملفات والطباعة'],office:['المكتب','أدوات المكتب'],settings:['سُهيل','الصوت والإعدادات']};
function setView(name){
 if(!role){lock();return;}
 if(!(name in VIEWS))return;
 currentView=name;
 for(const id of Object.keys(VIEWS))$(id+'View').hidden=id!==name;
 $('screenEyebrow').textContent=VIEWS[name][0];$('screenTitle').textContent=VIEWS[name][1];
 for(const button of document.querySelectorAll('.nav-btn'))button.classList.toggle('selected',button.dataset.view===name);
 document.querySelector('.sidebar').classList.remove('open');
 globalThis.scrollTo?.({top:0});
 if(name!=='tenders')setTvMode(false);
 if(name==='tenders'&&autoPlaying)startAutoLoop();else stopAutoLoop();
 if(name==='chat')setTimeout(()=>$('prompt').focus({preventScroll:true}),50);
}
async function submit(text,{action=null}={}){
 const command=String(text||'').trim();
 if(!command||command.length>1200||!role)return;
 const local=action?null:classifyOfficeCommand(command);
  // All safe office/display commands (typed or spoken) stay local: zero LLM calls.
 if(local){void handleScreenCommand(local);return;}
 if(messageBusy)return;
 if(!await showSession()){notice('انتهت الجلسة. سجّل الدخول من جديد.');return;}
 setView('chat');
 messageBusy=true;$('send').disabled=true;addMessage('user',command);
 const pending=addMessage('assistant','سُهيل دا يفكر…');pending.classList.add('typing');
 avatarState('thinking');
 try {
  const r=await api.turn({request_id:crypto.randomUUID(),conversation_id:conversationId,text:command,client:'aqsa-live',...(action?{action}:{})});
  const answer=String(r.speech_text||'الخادم ما رجّع نص رد.');
  pending.classList.remove('typing');pending.textContent=answer;lastSpeech=answer;avatarState('idle','وصل رد الخادم: '+answer.slice(0,110));
  if(r.status==='approval_required'){
    addMessage('system','مطلوب موافقة رسمية من المدير بالقناة المعتمدة. لا توجد موافقة تلقائية بالصوت أو من هذه الشاشة.');
  }
  showTurnResult(r);
  if(r.job?.job_id){activeJob=r.job.job_id;$('jobInfo').hidden=false;await refreshJob();}
 } catch(e){
  pending.classList.remove('typing');
  pending.textContent=e instanceof AuthRequired?'انتهت الجلسة، سجل الدخول مرة ثانية.':'تعذّر تنفيذ الطلب: '+String(e?.message||'خطأ في الاتصال');
  avatarState('idle');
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
  if(j.state==='completed'||j.state==='failed'||j.state==='cancelled') {
   activeJob=null;
   const model=jobResultModel(j);
   if(model)appendCard(modelCard({title:model.title,rows:model.rows,lists:[],notes:[],tone:'info'}));
   return;
  }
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
 if(autoFrame||!autoPlaying||!role||$('tendersView').hidden||document.hidden||!$('tenderDrawer').hidden||
   globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;
 autoFrameAt=0;autoFrame=requestAnimationFrame(autoStep);
}
function autoStep(ts){
 autoFrame=0;
 if(!autoPlaying||!role||$('tendersView').hidden||document.hidden||!$('tenderDrawer').hidden)return;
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
 selectedTenderId=item.id;selectedTenderNumber=number;
 setView('tenders');paintTenders();
 const target=[...$('tenders').children].find(x=>x.dataset.tenderId===item.id);
 target?.scrollIntoView({behavior:'smooth',block:'center'});
 openDrawer(item,number);
 $('screenVoiceStatus').textContent=`فتحت مناقصة ${number}، رقمها الحقيقي ${item.id}.`;
 sayArabic(`مناقصة رقم ${number}، ${item.title}. ${item.governorate||''}`);
}
function chosenTender(){return tenders.find(x=>x.id===selectedTenderId)||null;}
function selectedInformation(){
 const item=chosenTender();
 if(!item){$('screenVoiceStatus').textContent='اختار مناقصة برقمها أولاً؛ بعدها أگدر أقرأ تفاصيلها.';return null;}
 return item;
}
function safelyLinkedDocument(item){
 // Only a server-provided document URL; the announcement link is not a downloadable document.
 for(const key of ['document_url','attachment_url','file_url']){
  const raw=String(item?.[key]||'');
  try{const url=new URL(raw,location.origin);
   if(url.protocol==='https:'&&url.username===''&&url.password==='')return url.href;
  }catch{}
 }
 return null;
}
function safeSourceLink(item){
 try{const url=new URL(String(item?.source_url||''));return url.protocol==='https:'&&!url.username&&!url.password?url.href:null;}catch{return null;}
}
async function officeFullscreen(){
 if(!document.fullscreenElement&&document.documentElement.requestFullscreen){
  try{await document.documentElement.requestFullscreen();avatarState('idle','وضع المكتب بملء الشاشة');}
  catch{notice('المتصفح منع ملء الشاشة. ثبّت التطبيق كـPWA أو فعّلها بضغطتك.');}
 }else if(document.fullscreenElement&&document.exitFullscreen)await document.exitFullscreen();
 else notice('متصفحك ما يدعم ملء الشاشة من هذه الواجهة؛ تگدر تثبّت التطبيق كـPWA.');
}
// TV mode: a calm full-screen tender board for the office screen.
function setTvMode(on){
 const body=document.body;if(!body)return;
 const was=body.classList.contains('tv');
 body.classList.toggle('tv',on);
 if(on&&!was){
  if(document.documentElement.requestFullscreen&&!document.fullscreenElement)document.documentElement.requestFullscreen().catch(()=>{});
  setAutoPlaying(true,{announce:false});paintClock();
 }else if(!on&&was&&document.fullscreenElement&&document.exitFullscreen)document.exitFullscreen().catch(()=>{});
}
async function handleScreenCommand(command){
 if(command.type==='stop'){
  stopSpokenResponse();setAutoPlaying(false);$('screenVoiceStatus').textContent='توقف الكلام والحركة المحليّان. أي مهمة بالخادم تحتاج تأكيد إلغاء منفصل.';return;
 }
 if(command.type==='pause'){setView('tenders');setAutoPlaying(false);return;}
 if(command.type==='resume'){setView('tenders');setAutoPlaying(true);return;}
 if(command.type==='show_home'){closeDrawer();setView('home');avatarState(micRequested?'listening':'idle','حاضر، رجعنا لواجهة سُهيل');return;}
 if(command.type==='show_tenders'){
  setView('tenders');if(!tenders.length)await refreshTenders();
  sayArabic('حاضر، هسه أفتحلك شاشة المناقصات.');return;
 }
 if(command.type==='fullscreen'){await officeFullscreen();return;}
 if(command.type==='filter_governorate'){
  setView('tenders');setAutoPlaying(false);
  setGovernorate(command.governorate);
  await refreshTenders();
  sayArabic('حاضر، هاي مناقصات '+govLabel(command.governorate)+'.');return;
 }
 if(command.type==='open_selected'){
  if(!selectedTenderId||!chosenTender()){
   $('screenVoiceStatus').textContent='حدد بطاقة مناقصة أولاً، أو گلي رقمها الظاهر بالقائمة.';return;
  }
  await openTenderNumber(selectedTenderNumber);return;
 }
 if(command.type==='open'){await openTenderNumber(command.number);return;}
 if(command.type==='read_selected'){
  const item=selectedInformation();if(!item)return;
  sayArabic(`مناقصة رقم ${selectedTenderNumber}، ${item.title||'بدون عنوان'}. الجهة ${item.issuer||'غير محددة'}. موعد الغلق ${item.closing_date||'غير متوفر'}.`);return;
 }
 if(command.type==='deadline_selected'){
  const item=selectedInformation();if(!item)return;
  const state=deadline(item);const message=state.label||'ما عدنا موعد غلق موثّق';
  $('screenVoiceStatus').textContent=message;sayArabic(message);return;
 }
 if(command.type==='download_selected'){
  const item=selectedInformation();if(!item)return;
  const url=safelyLinkedDocument(item);
  if(!url){$('screenVoiceStatus').textContent='ماكو رابط ملف أصلي متاح بالبيانات الحالية. ما راح أنزّل ملف غير موثّق.';return;}
  const anchor=el('a','btn ghost','فتح ملف المناقصة الأصلي');anchor.href=url;anchor.target='_blank';anchor.rel='noopener noreferrer';
  const status=$('screenResult');status.replaceChildren(anchor);status.hidden=false;
  $('screenVoiceStatus').textContent='رابط ملف متوفر. افتحه من الزر بعد التحقق من المصدر؛ ماكو تنزيل أو طباعة تلقائية.';return;
 }
 if(command.type==='print_selected'){
  closeDrawer();setView('files');
  notice('جهّز المستند أولاً، وبعد موافقة المدير وربط وكيل Windows تگدر تطبعه. الصوت وحده ما يخوّل الطباعة.');
 }
}
// Server results become readable cards inside the conversation (text only, never HTML).
function appendCard(card){if(!card)return;$('messages').append(card);$('messages').scrollTop=$('messages').scrollHeight;}
function modelCard(model){
 const card=el('div','result-card tone-'+(model.tone||'info'));
 card.append(el('h3','',model.title));
 if(model.rows.length){const dl=el('dl','fields');for(const [k,v] of model.rows)dl.append(el('dt','',k),el('dd','',String(v??'—')));card.append(dl);}
 for(const l of model.lists){card.append(el('h4','',l.title));const ul=el('ul');for(const i of l.items)ul.append(el('li','',i));card.append(ul);}
 for(const n of model.notes)card.append(el('p','muted small',n));
 return card;
}
const RESULT_TITLES={tender_list:'نتائج المناقصات من الخادم',get_tender_details:'بيانات المناقصة المختارة',
 analyze_tender:'التحليل الأولي للمناقصة',estimate_cost:'حساب الكلفة من المحرك',job_status:'حالة المهمة',
 draft_job:'طلب مسودة',requirements:'المتطلبات',draft_spec:'مواصفات المسودة',package_blocked:'ممنوع تجهيز الحزمة'};
function showTurnResult(turn){
 const result=presentationForTurn(turn);
 $('screenResult').replaceChildren();$('screenResult').hidden=true;
 if(result.kind==='idle'){setView('tenders');return;}
 if(result.kind==='none'){
  const model=insightModel(turn?.data);if(model)appendCard(modelCard(model));
  return;
 }
 if(result.kind==='tender_list'){
  // Conversation result sets are often capped. Never overwrite the full loaded screen feed.
  const card=el('div','result-card');
  const pages=Math.max(1,Math.ceil(result.total/result.pageSize));
  card.append(el('h3','',RESULT_TITLES.tender_list),
   el('p','muted small',`${result.total} نتيجة بالمصدر · صفحة ${result.page+1} من ${pages}. اضغط مناقصة أو گول «افتح الثانية».`));
  const list=el('ol','result-list');
  for(const [i,item] of result.items.entries()){
   const li=el('li'),b=el('button','result-item');b.type='button';
   const state=deadline(item);
   b.append(el('span','ri-num',String(i+1)),el('span','ri-title',item.title),
    el('span','ri-meta',govLabel(item.governorate)+' · '),el('span','deadline-pill '+state.tone,state.label));
   b.addEventListener('click',()=>void submit('افتح المناقصة المحددة',{action:{type:'open_tender',tender_id:item.id}}));
   li.append(b);list.append(li);
  }
  card.append(list);
  if(pages>1){
   const nav=el('div','chat-pages');
   const prev=el('button','btn ghost small','→ الصفحة السابقة');prev.type='button';prev.disabled=result.page===0;
   const next=el('button','btn ghost small','الصفحة التالية ←');next.type='button';next.disabled=result.page+1>=pages;
   prev.addEventListener('click',()=>void submit('الصفحة السابقة'));
   next.addEventListener('click',()=>void submit('الصفحة التالية'));
   nav.append(prev,next);card.append(nav);
  }
  appendCard(card);return;
 }
 const data=result.kind==='analyze_tender'&&turn.data?.details?.tender_title?
  {...turn.data,details:{...turn.data.details,tender:{...turn.data.details.tender,title:turn.data.details.tender_title}}}:turn.data;
 const model=insightModel(data);
 let card;
 if(model)card=modelCard(model);
 else{
  card=el('div','result-card');card.append(el('h3','',RESULT_TITLES[result.kind]||'نتيجة الخادم'));
  const detail=result.details??result.job;
  // Text-only rendering: never treat documents, tender titles or AI output as HTML.
  if(detail!==undefined&&detail!==null)card.append(el('pre','',JSON.stringify(detail,null,2).slice(0,9000)));
 }
 if(result.tenderId)card.append(el('p','tiny muted','رقم المناقصة: '+result.tenderId));
 if(result.needsReview)card.append(el('p','caution','نتيجة أولية؛ ما تعتبر موافقة رسمية أو مراجعة بشرية.'));
 if(result.evidence?.length)card.append(el('p','muted small','مراجع مقدمة من الخادم: '+result.evidence.length+'. تحقّق من المصدر قبل القرار.'));
 if(['get_tender_details','analyze_tender'].includes(result.kind)){
  const next=el('div','follow-ups');
  for(const [label,text] of [['🔎 حللها','حللها'],['💰 احسب تكلفتها','احسب تكلفتها']]){
   if(result.kind==='analyze_tender'&&text==='حللها')continue;
   const b=el('button','chip-btn',label);b.type='button';b.addEventListener('click',()=>void submit(text));next.append(b);
  }
  card.append(next);
 }
 appendCard(card);
}
// Governorate filter: chips drive the (hidden) select the voice commands also use.
function setGovernorate(value){
 const filter=$('governorateFilter');
 if(value&&![...filter.options].some(option=>option.value===value))filter.add(new Option(govLabel(value),value));
 filter.value=value;tenderPage=1;selectedTenderId='';selectedTenderNumber=0;
 paintGovChips();
}
function paintGovChips(){
 const box=$('govChips'),current=$('governorateFilter').value;
 box.replaceChildren();
 const values=['',...[...$('governorateFilter').options].map(o=>o.value).filter(Boolean)];
 for(const value of values){
  const chip=el('button','gov-chip',value?govLabel(value):'الكل');chip.type='button';
  chip.setAttribute('aria-pressed',String(value===current));
  chip.addEventListener('click',()=>{setAutoPlaying(false,{announce:false});setGovernorate(value);$('tenderViewport').scrollTop=0;void refreshTenders();});
  box.append(chip);
 }
}
function updateFeedUI(){
 const gov=$('governorateFilter').value;
 $('feedCount').textContent=tenderMeta.total+' مناقصة'+(gov?' في '+govLabel(gov):'')+' · من منصة المناقصات مباشرة';
 const select=$('governorateFilter'), selected=select.value;
 const governors=tenderMeta.governorates||[];
 select.replaceChildren(new Option('كل المحافظات',''));
 for(const g of governors)select.add(new Option(govLabel(g),g));
 if(selected&&!governors.includes(selected))select.add(new Option(govLabel(selected),selected));
 select.value=selected;
 paintGovChips();
}
function daysBadge(item){
 const state=deadline(item),box=el('span','days '+(state.tone==='urgent'?'urgent':state.tone==='soon'?'soon':''));
 if(state.days===null){box.append(el('b','','—'),el('span','','بدون موعد'));return box;}
 if(state.days<0){box.append(el('b','','✕'),el('span','','انتهت'));return box;}
 box.append(el('b','',state.days===0?'اليوم':String(state.days)),el('span','',state.days===0?'آخر يوم':'يوم باقي'));
 return box;
}
function paintTenders(){
 const page={items:tenders,total:tenderMeta.total,page:tenderPage,
  pages:Math.max(1,Math.ceil(tenderMeta.total/25)),
  from:tenderMeta.total?(tenderPage-1)*25+1:0,
  to:Math.min(tenderMeta.total,tenderPage*25)};
 const container=$('tenders');container.replaceChildren();
 for(const [index,item] of page.items.entries()){
  const globalNumber=(tenderPage-1)*PAGE_SIZE+index+1;
  const state=deadline(item);
  const box=el('article','tender-card tone-'+state.tone);
  box.dataset.tenderId=item.id;
  box.dataset.tenderNumber=String(globalNumber);
  box.tabIndex=0;
  box.classList.toggle('tender-selected',selectedTenderId===item.id);
  const identity=el('div','tender-identity');
  identity.append(el('strong','tender-number','مناقصة '+globalNumber),el('code','tender-id',item.id),el('span','tender-gov',govLabel(item.governorate)));
  box.append(identity);
  box.append(el('h2','',item.title||'مناقصة'));
  box.append(el('p','',item.issuer||'جهة غير مذكورة'));
  const foot=el('div','tender-foot');
  foot.append(el('span','deadline-pill '+state.tone,state.label));
  // Clicking a tender uses its stable ID from the authenticated server list.
  const actions=el('div','tender-card-actions');
  const button=el('button','btn ghost tender-action','التفاصيل');button.type='button';
  const readButton=el('button','btn ghost tender-read','🔊');readButton.type='button';
  readButton.setAttribute('aria-label','قراءة مناقصة '+globalNumber+' بالعربية');
  readButton.addEventListener('click',e=>{e.stopPropagation();setAutoPlaying(false,{announce:false});readTender(item,globalNumber);});
  actions.append(readButton,button);foot.append(actions);box.append(foot);
  const open=()=>{setAutoPlaying(false,{announce:false});selectedTenderId=item.id;selectedTenderNumber=globalNumber;
   for(const c of container.children)c.classList.toggle('tender-selected',c===box);
   openDrawer(item,globalNumber);$('screenVoiceStatus').textContent='تفاصيل المناقصة '+globalNumber+' · '+item.id;};
  box.addEventListener('click',open);
  box.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open();}});
  container.append(box);
 }
 if(!page.total)container.append(el('p','muted','لا توجد نتائج مطابقة في البيانات التي تم تحميلها.'));
 renderTenderPagination(page);
}
function readTender(item,number){
 sayArabic(`${number?'مناقصة رقم '+number+'. ':''}${item.title||'بدون عنوان'}. الجهة ${item.issuer||'غير محددة'}. المحافظة ${govLabel(item.governorate)}. ${deadline(item).label}.`);
}
// Drawer: the full, server-provided fields of one tender. Show only received fields; no claimed analysis.
function openDrawer(item,number=0){
 if(!item)return;
 drawerReturnFocus=document.activeElement;
 $('drawerNumber').textContent=number?'مناقصة '+number:'مناقصة';
 $('drawerTitle').textContent=item.title||'مناقصة';
 $('drawerIssuer').textContent=item.issuer||'جهة غير مذكورة';
 const state=deadline(item),count=$('drawerCountdown');count.replaceChildren(daysBadge(item));
 count.append(el('div','',state.days!==null&&state.days>=0?'آخر موعد للتقديم: '+(item.closing_date||'—'):state.label));
 const fields=[
   ['الرقم',item.id],['المحافظة',govLabel(item.governorate)],['القطاع',item.sector],
   ['تاريخ الغلق',item.closing_date||'غير متوفر'],['المصدر',item.source_name||'غير مذكور'],
   ['التحقق من المصدر',sourceLabel(item)]
 ];
 const dl=$('drawerFields');dl.replaceChildren();
 for(const [label,value] of fields)dl.append(el('dt','',label),el('dd','',String(value||'غير متوفر')));
 const actions=$('drawerActions');actions.replaceChildren();
 const read=el('button','btn primary','🔊 اقرأها');read.type='button';read.addEventListener('click',()=>readTender(item,number));actions.append(read);
 const source=safeSourceLink(item);
 if(source){const a=el('a','btn ghost','↗ صفحة المنصة');a.href=source;a.target='_blank';a.rel='noopener noreferrer';actions.append(a);}
 const doc=safelyLinkedDocument(item);
 if(doc){const a=el('a','btn ghost','⇩ ملف المناقصة');a.href=doc;a.target='_blank';a.rel='noopener noreferrer';actions.append(a);}
 const copy=el('button','btn ghost','⧉ نسخ الرقم');copy.type='button';
 copy.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(item.id);copy.textContent='✓ انتسخ';}catch{copy.textContent='ما انتسخ';}});
 actions.append(copy);
 $('drawerNote').textContent='هذه بيانات قائمة المناقصات من الخادم، وليست دراسة أو موافقة رسمية.';
 $('drawerBackdrop').hidden=false;$('tenderDrawer').hidden=false;stopAutoLoop();
 $('drawerClose').focus({preventScroll:true});
}
function closeDrawer(){
 if($('tenderDrawer').hidden)return;
 $('tenderDrawer').hidden=true;$('drawerBackdrop').hidden=true;
 drawerReturnFocus?.focus?.({preventScroll:true});drawerReturnFocus=null;
 if(autoPlaying)startAutoLoop();
}
function renderTenderPagination(page){
 const nav=$('tenderPagination');
 nav.replaceChildren();
 nav.append(el('span','pager-status',`عرض ${page.from}–${page.to} من ${page.total} مناقصة مطابقة · صفحة ${page.page} من ${page.pages}`));
 if(page.pages<=1)return;
 const prev=el('button','btn ghost small','→ السابق');prev.type='button';prev.disabled=page.page===1;
 const next=el('button','btn ghost small','التالي ←');next.type='button';next.disabled=page.page===page.pages;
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
  $('tenderStatus').textContent=`الصفحة ${tenderPage}: ${tenders.length} مناقصة من أصل ${data.total}. البحث والتصفية على كل المصدر.`;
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
// Home summary: read the authenticated feed (a few server pages) and summarise it locally.
let dashboardItems=[],dashboardLoading=false;
async function loadDashboard(){
 if(!role||dashboardLoading)return;
 dashboardLoading=true;
 try{
  const items=[];let total=0;
  for(let page=0;page<6;page++){
   const data=await api.getTenderPage({page,pageSize:100});
   total=data.total;items.push(...data.items);
   if(items.length>=total||!data.items.length)break;
  }
  if(!role)return;
  dashboardItems=items;paintDashboard(total);
 }catch(e){
  $('soonList').replaceChildren(el('li','muted','تعذّر تحميل ملخص المناقصات: '+String(e?.message||'خطأ')));
  if(e instanceof AuthRequired)lock();
 }finally{dashboardLoading=false;}
}
function paintDashboard(total){
 const s=summarize(dashboardItems);
 $('statOpen').textContent=String(s.open);
 $('statTotal').textContent=total>dashboardItems.length?`أول ${dashboardItems.length} من ${total}`:'من المنصة مباشرة';
 $('statUrgent').textContent=String(s.urgent);$('statWeek').textContent=String(s.week);
 $('statKirkuk').textContent=String(s.governorates.find(g=>/كركوك|kirkuk/i.test(g.name))?.count??0);
 const soon=$('soonList');soon.replaceChildren();
 const list=closingSoon(dashboardItems,6);
 if(!list.length)soon.append(el('li','muted','ماكو مناقصات مفتوحة بموعد غلق معروف.'));
 for(const t of list){
  const li=el('li'),b=el('button','soon-item');b.type='button';
  b.append(daysBadge(t),el('span','soon-title',t.title||'مناقصة'),el('span','soon-meta',govLabel(t.governorate)+' · '+(t.issuer||'جهة غير مذكورة')));
  b.addEventListener('click',()=>openDrawer(t,0));
  li.append(b);soon.append(li);
 }
 const bars=$('govBars');bars.replaceChildren();
 const max=s.governorates[0]?.count||0;
 for(const g of s.governorates.slice(0,7)){
  const row=el('button','gov-bar');row.type='button';
  const track=el('span','track'),fill=el('span','fill');fill.style.width=barShare(g.count,max)+'%';track.append(fill);
  row.append(el('span','',govLabel(g.name)),track,el('b','',String(g.count)));
  row.addEventListener('click',async()=>{setView('tenders');setAutoPlaying(false,{announce:false});setGovernorate(govKey(g.name));await refreshTenders();});
  bars.append(row);
 }
 if(!s.governorates.length)bars.append(el('p','muted','—'));
}
for(const nav of [$('navigation'),$('bottomNav')])nav.addEventListener('click',e=>{const btn=e.target.closest('[data-view]');if(!btn)return;setView(btn.dataset.view);if(btn.dataset.view==='tenders'&&!tenders.length)void refreshTenders();});
$('mobileMenu').addEventListener('click',()=>document.querySelector('.sidebar').classList.toggle('open'));
$('promptForm').addEventListener('submit',e=>{e.preventDefault();const text=$('prompt').value;$('prompt').value='';autoGrow();void submit(text);});
const autoGrow=()=>{const t=$('prompt');t.style.height='auto';t.style.height=Math.min(160,t.scrollHeight)+'px';};
$('prompt').addEventListener('input',autoGrow);
$('prompt').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();$('promptForm').requestSubmit();}});
document.querySelectorAll('[data-prompt]').forEach(x=>x.addEventListener('click',()=>void submit(x.dataset.prompt)));
document.querySelectorAll('[data-cmd]').forEach(x=>x.addEventListener('click',()=>void submit(x.dataset.cmd)));
document.querySelectorAll('[data-goto]').forEach(x=>x.addEventListener('click',()=>{setView(x.dataset.goto);if(x.dataset.goto==='tenders'&&!tenders.length)void refreshTenders();}));
$('refreshTenders').addEventListener('click',()=>{void refreshTenders();void loadDashboard();});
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
$('tvMode').addEventListener('click',()=>setTvMode(true));
$('tvExit').addEventListener('click',()=>setTvMode(false));
$('drawerClose').addEventListener('click',closeDrawer);
$('drawerBackdrop').addEventListener('click',closeDrawer);
$('askPrint').addEventListener('click',()=>void submit('أريد طلب طباعة وثيقة محفوظة ومعتمدة، شنو الخطوة التالية؟'));
$('localFile').addEventListener('change',()=>{
 const file=$('localFile').files?.[0];if(!file){$('fileSummary').textContent='ما محدد ملف.';return;}
 const allowed=/\.(?:pdf|doc|docx|xls|xlsx)$/i.test(file.name),small=file.size<=20*1024*1024;
 $('fileSummary').textContent=allowed&&small?`${file.name} — ${(file.size/1048576).toFixed(2)} MB. ملف محلي فقط؛ لم يُرفع أو يُطبع.`:'صيغة غير مدعومة أو حجم يتجاوز 20MB. لم يتم رفع شيء.';
});
$('logout').addEventListener('click',async()=>{try{await api.logout();}finally{location.assign('/suhail-app/login.html');}});
$('themeToggle').addEventListener('click',()=>applyTheme({auto:'dark',dark:'light',light:'auto'}[themeChoice]));
for(const b of document.querySelectorAll('[data-theme-choice]'))b.addEventListener('click',()=>applyTheme(b.dataset.themeChoice));
function micStatus(message){
 $('micStatus').textContent=message;
 $('screenVoiceStatus').textContent=message;
 if($('avatarStatus')&&!isSpeaking)$('avatarStatus').textContent=message;
 $('deviceMicStatus').textContent=micRequested?'🎙 يسمع':'🎙 مطفي';
 for(const id of ['mic','screenMic']){
  $(id).classList.toggle('listening',micRequested);
  $(id).setAttribute('aria-pressed',String(micRequested));
 }
 $('screenMic').textContent=micRequested?'🎙 إيقاف الاستماع':'🎙 تشغيل الاستماع';
 $('activateOffice').textContent=micRequested?'🎙 إيقاف الاستماع':'🎙 فعّل سُهيل ورحّب بيّ';
}
function pauseRecognition(){
 if(micRestartTimer){clearTimeout(micRestartTimer);micRestartTimer=null;}
 const old=mic;mic=null;
 if(old){try{old.abort();}catch{}}
}
function stopListening(){
 micRequested=false;voiceArmedUntil=0;pauseRecognition();
 micStatus('المايك مطفي. تكدر تستخدم الأوامر الكتابية.');
 if(!isSpeaking)avatarState('idle');
}
function planRecognitionRestart(delay=750){
 if(!micRequested||!role||document.hidden||micRestartTimer||mic)return;
 micRestartTimer=setTimeout(()=>{micRestartTimer=null;runRecognition();},delay);
}
function runRecognition(){
 if(!micRequested||!role||document.hidden||mic)return;
 const available=voiceEnvironment();
 const Recognition=globalThis.SpeechRecognition||globalThis.webkitSpeechRecognition;
 if(!available.recognition||!available.secure){
  stopListening();notice('الاستماع يتطلب HTTPS (أو localhost) ومتصفح يدعم التعرف على العربية. الكتابة والأوامر المحلية شغّالة.');return;
 }
 let instance;
 try{instance=new Recognition();}catch{
  stopListening();notice('تعذر بدء محرّك التعرف الصوتي في هذا المتصفح.');return;
 }
 mic=instance;
 instance.lang=micLocale;
 instance.continuous=true;instance.interimResults=false;instance.maxAlternatives=1;
 instance.onstart=()=>{micFailures=0;avatarState(isSpeaking?'speaking':'listening');micStatus('دا أسمعك ('+micLocale+'). ناديني «سهيل» وبعدين گول الأمر.');};
 instance.onresult=e=>{
  for(let i=e.resultIndex;i<e.results.length;i++){
   if(!e.results[i].isFinal)continue;
   const words=String(e.results[i][0]?.transcript||'').trim();
   if(!words)continue;
   const now=Date.now(),normalized=normalizeSpeech(words);
   const withWake=isWakeWord(words);
   if(withWake)voiceArmedUntil=now+18000;
   if(!shouldHandleTranscript(words,{wakeRequired:now>voiceArmedUntil||isSpeaking,spokenText:speakingText,speaking:isSpeaking}))continue;
   if(normalized===lastVoiceCommand&&now-lastVoiceAt<1700)continue;
   lastVoiceCommand=normalized;lastVoiceAt=now;
   if(/^(?:يا\s+)?سهيل$/u.test(normalized)){micStatus('سامعك. آمرني خلال ثواني.');continue;}
   if(isSpeaking)stopSpokenResponse(); // Barge-in on compatible devices; speaker echo is filtered above.
   micStatus('سمعت الأمر: '+words);
   const action=classifyOfficeCommand(words);
   if(action)void handleScreenCommand(action);
   else void submit(words); // Company tools and sensitive approvals remain server-side.
  }
 };
 instance.onerror=e=>{
  if(mic!==instance)return;
  const error=String(e.error||'unknown');
  if(error==='language-not-supported'&&micLocale==='ar-IQ'){
   micLocale='ar-SA';micStatus('اللهجة العراقية مو مدعومة؛ أجرب التعرف باللغة العربية ar-SA.');return;
  }
  if(['not-allowed','service-not-allowed','audio-capture','language-not-supported'].includes(error)){
   stopListening();notice('تعذّر استخدام المايك أو اللغة العربية ('+error+'). افتح إعدادات الموقع واسمح للمايك، أو جرّب Chrome/Edge، واستخدم الكتابة كبديل.');return;
  }
  micFailures++;
  if(error==='network'&&micFailures>2){
   stopListening();notice('خدمة التعرف على الكلام متوقفة بسبب الشبكة. أكدر أشتغل بالأوامر المكتوبة إلى أن ترجع.');return;
  }
  micStatus('انقطاع الاستماع ('+error+'). راح أحاول الاسترجاع إذا يسمح المتصفح.');
 };
 instance.onend=()=>{
  if(mic!==instance)return;
  mic=null;
  if(micRequested&&role&&!document.hidden)planRecognitionRestart(Math.min(4500,700+micFailures*1000));
 };
 try{instance.start();}
 catch(e){
  mic=null;stopListening();
  notice('المتصفح منع تشغيل المايك. فعّل الإذن واضغط زر التشغيل من جديد. '+String(e?.name||''));
 }
}
function toggleListening({welcome=false}={}){
 if(micRequested){stopListening();return;}
 if(!role){notice('سجّل الدخول أولاً.');return;}
 const available=voiceEnvironment();
 if(!available.secure||!available.recognition){
  notice('الاستماع العربي غير متاح بهذا المتصفح/الاتصال. استخدم الأوامر الكتابية أو متصفح Chrome/Edge على HTTPS.');return;
 }
 micRequested=true;voiceActivated=true;voiceArmedUntil=0;micLocale='ar-IQ';micFailures=0;
 runRecognition();  // call directly from user click for browser gesture requirements
 if(welcome&&micRequested)sayArabic(role==='director'?'هلا بيك أستاذ حسين، نورت المكتب. آني سهيل، حاضر وياك. شتريد نسوي اليوم؟':role==='owner'?'هلا حارث، نورت المكتب. آني سهيل، حاضر وياك. شتريد نسوي اليوم؟':GREETING);
}
$('mic').addEventListener('click',()=>toggleListening());
$('screenMic').addEventListener('click',()=>toggleListening());
$('activateOffice').addEventListener('click',()=>toggleListening({welcome:true}));
document.addEventListener('visibilitychange',()=>{
 if(document.hidden){
  stopAutoLoop();
  if(micRequested){pauseRecognition();micStatus('الاستماع معلّق لأن التطبيق بالخلفية؛ المايك مو مفتوح.');}
 }else{
  if(autoPlaying)startAutoLoop();
  if(micRequested){micStatus('رجعت للواجهة. أحاول أرجع الاستماع…');planRecognitionRestart(400);}
  if(role){paintGreeting();void loadDashboard();}
 }
});
globalThis.addEventListener('online',()=>voiceEnvironment());
globalThis.addEventListener('offline',()=>voiceEnvironment());
let soundChecked=false; // After a sound check the chosen voice stays visible.
function fillSoundAdvice(box,d,edge,force){
 box.replaceChildren();box.classList.remove('ok');
 if(!d.supported){box.append('هالمتصفح ما يگدر يحچي. الرد يبقى مكتوب.');box.hidden=false;return;}
 if(!d.arabic.length){
  if(!d.total&&!force){box.hidden=true;return;} // Voices are still loading.
  box.append(el('strong','','ليش سُهيل ساكت؟'),' هالمتصفح ما بيه صوت عربي.');
  if(edge){
   const a=el('a','edge-link','افتح سُهيل بـ Microsoft Edge ←');a.href='microsoft-edge:'+location.href;
   box.append(el('br'),'الحل: Edge بيه صوت عراقي مجاني (باسل ورنا).',el('br'),a);
  }else box.append(el('br'),'نزّل صوت عربي من إعدادات الجهاز (تحويل النص إلى كلام) أو جرّب Microsoft Edge.');
  box.hidden=false;return;
 }
 if(!force){box.hidden=true;return;}
 box.classList.add('ok');box.append('🔊 صوت سُهيل: '+voiceLabel(d.selected));
 if(d.arabic.length>1){
  const pick=el('select','voice-pick');pick.setAttribute('aria-label','اختيار صوت سُهيل');
  for(const v of d.arabic){const o=el('option','',voiceLabel(v));o.value=v.name;o.selected=v.name===d.selected.name;pick.append(o);}
  pick.addEventListener('change',()=>{speech.setVoice(pick.value);sayArabic('هلا، هذا صوتي الجديد.');renderSoundAdvice();});
  box.append(el('br'),pick);
 }
 box.hidden=false;
}
function renderSoundAdvice({force=false}={}){
 if(force)soundChecked=true;else force=soundChecked;
 const d=speech.diagnose(),edge=edgeAdvice(navigator.userAgent);
 if(!d.supported)$('deviceSoundStatus').textContent='🔇 بدون صوت';
 else if(d.arabic.length)$('deviceSoundStatus').textContent='🔊 '+voiceLabel(d.selected);
 else if(d.total)$('deviceSoundStatus').textContent='🔇 ماكو صوت عربي';
 for(const id of ['soundAdvice','settingsSoundAdvice'])fillSoundAdvice($(id),d,edge,force);
}
function soundCheck(){
 speech.prime();
 const tone=playTestTone();
 renderSoundAdvice({force:true});
 $('screenVoiceStatus').textContent=tone?'إذا سمعت «تن تن» فالسماعات شغّالة. هسة أحچي جملة تجربة.':'أجرب صوت سُهيل.';
 avatarState('idle',$('screenVoiceStatus').textContent);
 setTimeout(()=>sayArabic('هلا بيك، آني سهيل. إذا تسمعني فالصوت تمام.'),650);
}
function sayArabic(text){
 if(!globalThis.speechSynthesis||!globalThis.SpeechSynthesisUtterance){
  $('screenVoiceStatus').textContent='النطق غير مدعوم بهذا المتصفح. التفاصيل موجودة كتابياً.';return;
 }
 const output=String(text||'').slice(0,1200);
 if(!output)return;
 stopSpokenResponse();
 speech.prime();
 speakingText=output;
 if(!speech.speak(output)){speakingText='';return;}
 speechJob=output;
}
if(globalThis.speechSynthesis){
 speechSynthesis.addEventListener?.('voiceschanged',()=>{voiceEnvironment();renderSoundAdvice();});
}
setTimeout(()=>renderSoundAdvice(),1500);
voiceEnvironment();
$('speak').addEventListener('click',()=>{
 if(!lastSpeech){notice('ماكو جواب نصي من سُهيل بعد.');return;}
 sayArabic(lastSpeech);
});
for(const id of ['screenSpeak','officeSound','settingsSound'])$(id).addEventListener('click',soundCheck);
$('screenHome').addEventListener('click',()=>setView('home'));
$('officeTenders').addEventListener('click',()=>void handleScreenCommand({type:'show_tenders'}));
$('officeFullscreen').addEventListener('click',()=>void officeFullscreen());
$('officeStop').addEventListener('click',()=>{stopSpokenResponse();stopListening();setAutoPlaying(false);});
function paintClock(){
 const now=new Date();
 const stamp=new Intl.DateTimeFormat('ar-IQ',{year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Baghdad'}).format(now);
 $('clock').textContent=new Intl.DateTimeFormat('ar-IQ',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Baghdad'}).format(now);
 $('feedClock').textContent=stamp;$('tvClock').textContent=stamp;
}
paintClock();setInterval(paintClock,30000);

// Quick command palette (Ctrl+K or "/"): the same local-first path as speech and the chat box.
const PALETTE_ITEMS=[
 ['سهيل افتحلي شاشة المناقصات','شاشة المناقصات'],['سهيل اعرض مناقصات كركوك','مناقصات كركوك'],
 ['سهيل اعرض مناقصات نينوى','مناقصات نينوى'],['سهيل اعرض مناقصات بغداد','مناقصات بغداد'],
 ['سهيل توقف','يوقف الكلام وحركة القائمة'],['سهيل كمل','يرجّع حركة القائمة'],
 ['شوفلي حالة اللابتوب','يسأل خادم الشركة'],['جيب المناقصات','بحث بالمحادثة'],
 ['#sound','🔈 فحص الصوت'],['#tv','📺 وضع العرض للمناقصات'],['#settings','⚙ الصوت والإعدادات']
];
let paletteReturnFocus=null;
function paintPalette(filter=''){
 const list=$('paletteList');list.replaceChildren();
 const q=normalizeSpeech(filter);
 const items=PALETTE_ITEMS.filter(([cmd,hint])=>!q||normalizeSpeech(cmd+' '+hint).includes(q));
 for(const [cmd,hint] of items.slice(0,8)){
  const li=el('li'),b=el('button','');b.type='button';
  b.append(el('span','',cmd.startsWith('#')?hint:'«'+cmd+'»'),el('small','',cmd.startsWith('#')?'':hint));
  b.addEventListener('click',()=>runPalette(cmd));
  li.append(b);list.append(li);
 }
 if(filter.trim()&&!items.length)list.append(el('li','muted small','Enter يرسلها لسُهيل كطلب.'));
}
function openPalette(){
 if(!role){notice('سجّل الدخول أولاً.');return;}
 paletteReturnFocus=document.activeElement;
 $('palette').hidden=false;$('paletteBackdrop').hidden=false;$('paletteInput').value='';paintPalette();
 $('paletteInput').focus();
}
function closePalette(){
 if($('palette').hidden)return;
 $('palette').hidden=true;$('paletteBackdrop').hidden=true;
 paletteReturnFocus?.focus?.({preventScroll:true});paletteReturnFocus=null;
}
function runPalette(cmd){
 closePalette();
 if(cmd==='#sound'){setView('settings');soundCheck();return;}
 if(cmd==='#tv'){setView('tenders');if(!tenders.length)void refreshTenders();setTvMode(true);return;}
 if(cmd==='#settings'){setView('settings');return;}
 void submit(cmd);
}
$('openPalette').addEventListener('click',openPalette);
$('railPalette').addEventListener('click',openPalette);
$('paletteBackdrop').addEventListener('click',closePalette);
$('paletteInput').addEventListener('input',e=>paintPalette(e.target.value));
$('paletteForm').addEventListener('submit',e=>{e.preventDefault();const v=$('paletteInput').value.trim();if(v)runPalette(v);});
document.addEventListener('keydown',e=>{
 const typing=/^(?:INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName||'');
 if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();$('palette').hidden?openPalette():closePalette();return;}
 if(e.key==='/'&&!typing&&$('palette').hidden){e.preventDefault();openPalette();return;}
 if(e.key==='Escape'){
  if(!$('palette').hidden){closePalette();return;}
  if(!$('tenderDrawer').hidden){closeDrawer();return;}
  if(document.body.classList.contains('tv')){setTvMode(false);return;}
 }
});
document.addEventListener('fullscreenchange',()=>{if(!document.fullscreenElement&&document.body.classList.contains('tv'))document.body.classList.remove('tv');});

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
setInterval(()=>{if(role&&!document.hidden)void loadDashboard();},5*60000);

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
applyTheme('auto');
void showSession().then(ok=>{
 if(ok){setView('home');setAutoPlaying(true,{announce:false});
  void refreshTenders();void loadDashboard();void loadMemory();void loadNotifications();
 }else{notice('سجل دخولك حتى تظهر خدمات الشركة.');}
});
