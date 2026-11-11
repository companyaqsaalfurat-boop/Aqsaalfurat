// سُهيل — واجهة الحچي: صورته بس، تسمع وتحچي. شاشة المناقصات (كانت وركر منفصل) صارت جوّاه.
// أوامر الشاشة محلية ومجانية؛ الباقي يروح لخادم الشركة بجلسة موثّقة وCSRF. ماكو تخزين بالمتصفح ولا innerHTML.
import {createApi,AuthRequired} from '/aqsa-live/src/api.mjs';
import {createSpeechController,edgeAdvice,playTestTone,NO_ARABIC_VOICE} from '/aqsa-live/src/voice.mjs';
import {presentationForTurn,sourceLabel} from './screen.mjs';
import {normalizeSpeech} from './local-controls.mjs';
import {classifyOfficeCommand,isWakeWord,shouldHandleTranscript} from './office-intents.mjs';
import {greeting} from './dashboard.mjs';
import {canSeeAllDevices,canSeeOwnDevices} from './devices-core.mjs';
import {insightModel,jobResultModel} from '/aqsa-live/src/insight.mjs';
import {boardStats,boardGroups,boardRows,tickerItems,stageCommand,countPhrase,searchPhrase,spokenSummary,MEMORY_GOVERNORATES,initialAutoScroll,scrollAdvance} from './board.mjs';
import {buildTenderHandoff} from './review-handoff.mjs';
import {createRealtimeVoice} from './realtime-voice.mjs';
import {createServerVoice} from './server-voice.mjs';
import {loadAiPreference} from './ai-preference.mjs';
import {hasCap} from './caps.mjs';

const $=id=>document.getElementById(id);
const api=createApi({useSessionCsrf:true});
// صوت الخادم (OpenAI) إذا مفعّل؛ غيره صوت المتصفح مثل قبل
const cloud=createServerVoice();
let realtimeReply=null,voiceReady=Promise.resolve();
const realtime=createRealtimeVoice({
 onState:state=>{isSpeaking=state==='speaking';face(state==='connecting'?'thinking':state);micStatus(state==='idle'?'المايك مطفي':state==='connecting'?'جاري ربط المحادثة المباشرة…':'محادثة مباشرة · دوس على سهيل حتى تطفي المايك');},
 onText:(text,says)=>caption(text,{says}),
 onCommand:async text=>{
  if(busy)return 'طلبك السابق بعده دا ينعالج. انتظر لحظة.';
  realtimeReply=[];
  try{await handle(text);return realtimeReply.join(' ').slice(0,1200)||'تم تحديث الشاشة.';}
  finally{realtimeReply=null;}
 },
 onError:code=>caption(code==='REALTIME_END_UNCONFIRMED'?'توقف المايك، لكن ما تأكد إنهاء الجلسة عند المزود.':'تعذّر ربط الصوت المباشر. جرّب مرة ثانية أو اكتبلي.')
});
function el(tag,cls,text){const x=document.createElement(tag);if(cls)x.className=cls;if(text!==undefined)x.textContent=String(text);return x;}
const ARM_MS=18000; // بعد ما يخلص سُهيل حچيه، تكدر تكمّل بدون ما تنادي «سهيل» من جديد
const FEED_PAGES=10, FEED_TTL=15*60000, SCROLL_PX_PER_S=22;
const notificationApi='/api/aqsa/v1/suhail/notifications';
let role='',capabilities=null,busy=false,conversationId=crypto.randomUUID(),lockTimer=null,syncedId='';
let mic=null,micRequested=false,micRestartTimer=null,micLocale='ar-IQ',micFailures=0,welcomed=false;
let voiceArmedUntil=0,isSpeaking=false,speakingText='',lastVoiceCommand='',lastVoiceAt=0,noVoiceWarned=false;
let feed=[],feedTotal=0,feedAt=0,feedLoading=null,results=null,filter={governorate:'',query:''},rows=[],selected=null;
let autoPlaying=false,autoFrame=0,autoFrameAt=0,autoEndAt=0,holdUntil=0,autoCarry=0;
let feedError='';
let unreadSeen=null;

// ---------- صورة سُهيل والكلام اللي تحتها ----------
const FACE_LABELS={idle:'سُهيل ينتظرك — دوس حتى يسمعك',listening:'سُهيل يسمعك',thinking:'سُهيل يفكر',speaking:'سُهيل يحچي'};
function face(state){
 const s=$('suhail');s.className='suhail is-'+state;s.setAttribute('aria-label',FACE_LABELS[state]||'سُهيل');
 const status=$('liveVoiceState');
 if(status)status.textContent=({idle:'جاهز للمحادثة',listening:'دا أسمعك الآن',thinking:'أراجع طلبك',speaking:'دا أرد عليك'})[state]||'جاهز للمحادثة';
}
let captionTimer=null;
function caption(text,{says=false}={}){
 if(captionTimer){clearTimeout(captionTimer);captionTimer=null;}
 const c=$('caption');c.replaceChildren(String(text||''));c.classList.toggle('says',says);
}
function restingCaption(){
 if(!role){caption('سجّل دخولك حتى أشتغل وياك.');return;}
 if(document.body.classList.contains('board-open')){caption('');return;}
 caption(micRequested?'سامعك… گول «سهيل» وبعدها أمرك':greeting(role)+' · دوس عليّ وأحچي');
}
const restLater=(ms=7000)=>{if(captionTimer)clearTimeout(captionTimer);captionTimer=setTimeout(restingCaption,ms);};

const speech=createSpeechController({synthesis:globalThis.speechSynthesis,Utterance:globalThis.SpeechSynthesisUtterance,
 onState:state=>{
  if(state==='speaking'){isSpeaking=true;face('speaking');return;}
  if(!isSpeaking)return;
  isSpeaking=false;speakingText='';voiceArmedUntil=Date.now()+ARM_MS;
  face(micRequested?'listening':'idle');restLater();
 },
 onError:message=>{
  isSpeaking=false;speakingText='';face(micRequested?'listening':'idle');
  if(message===NO_ARABIC_VOICE&&!noVoiceWarned){noVoiceWarned=true;explainNoVoice();}
 }});
function say(text){
 const output=String(text||'').trim().slice(0,1200);
 if(!output)return;
 if(realtimeReply){realtimeReply.push(output);caption(output,{says:true});return;}
 if(realtime.active){caption(output,{says:true});realtime.speak(output);return;}
 stopSpeech();caption(output,{says:true});
 if(cloud.enabled){
  speakingText=output;isSpeaking=true;face('speaking');
  const mine=()=>speakingText===output;
  cloud.speak(output,{onEnd:()=>{
   if(!mine())return;
   isSpeaking=false;speakingText='';voiceArmedUntil=Date.now()+ARM_MS;face(micRequested?'listening':'idle');restLater();
  }}).catch(()=>{if(!mine())return;isSpeaking=false;speakingText='';browserSay(output);});
  return;
 }
 browserSay(output);
}
function browserSay(output){
 if(!globalThis.speechSynthesis||!globalThis.SpeechSynthesisUtterance){restLater(12000);return;}
 speech.prime();speakingText=output;
 if(!speech.speak(output)){speakingText='';restLater(12000);}
}
function stopSpeech(){
 realtime.interrupt();
 cloud.stop();
 speech.stop();
 if(globalThis.speechSynthesis){try{speechSynthesis.cancel();}catch{}}
 isSpeaking=false;speakingText='';face(micRequested?'listening':'idle');
}
// ماكو صوت عربي بالمتصفح (شايع بـ Chrome على ويندوز): الكلام يبقى مكتوب، ونگول الحل.
function explainNoVoice(){
 const c=$('caption');c.append(el('br'),'ما عندي صوت عربي بهالمتصفح، فالرد مكتوب. ');
 if(edgeAdvice(navigator.userAgent)){const a=el('a','edge-link','افتحني بـ Microsoft Edge');a.href='microsoft-edge:'+location.href;c.append(a);}
 else c.append('نزّل صوت عربي من إعدادات الجهاز.');
}

// ---------- الجلسة ----------
function updateSessionUi(ready){
 $('sessionBadge').classList.toggle('ready',ready);
 $('sessionBadge').classList.toggle('locked',!ready);
 $('sessionText').textContent=ready?'جلسة موثّقة':'تحتاج تسجيل دخول';
 for(const button of document.querySelectorAll('[data-command], [data-action]'))button.disabled=!ready;
}
// رابط الأجهزة: للمالك «الأجهزة والسجل»، وللمدير «أجهزتي». الخادم يفرض الصلاحية؛ هذا تلميح عرض بس.
function showDevicesLink(caps){
 const link=$('devicesLink');link.hidden=!canSeeOwnDevices(caps);
 $('devicesLinkTitle').textContent=canSeeAllDevices(caps)?'الأجهزة والسجل':'أجهزتي';
 $('devicesLinkNote').textContent=canSeeAllDevices(caps)?'الأجهزة المتذكَّرة وسجل التدقيق (المالك)':'الأجهزة المتذكَّرة على حسابك';
}

async function showSession(){
 try{
  const s=await api.session();
  if(s.role!=='owner'&&s.role!=='director')throw new AuthRequired();
  role=s.role;capabilities=s.capabilities;$('ownerHealth').hidden=!hasCap(s,'admin.health');$('ownerCosts').hidden=!hasCap(s,'admin.ai.budget');$('ownerArchive').hidden=!hasCap(s,'op.archive');$('ownerRegister').hidden=!hasCap(s,'op.register');showDevicesLink(s.capabilities);voiceReady=Promise.all([cloud.check(),realtime.check()]);$('authWall').hidden=true;$('logout').hidden=false;$('controls').hidden=false;updateSessionUi(true);
  if(lockTimer)clearTimeout(lockTimer);
  // مؤقت المتصفح للراحة بس؛ الخادم هو المرجع. عند انتهاء الجلسة القصيرة نسأل الخادم مرة ثانية:
  // الجهاز المتذكَّر يرجع لحاله بدون رمز، وغيره يتقفل مثل قبل.
  lockTimer=setTimeout(()=>void showSession(),Math.max(1000,Number(s.expires_in||0)*1000));
  return true;
 }catch{lock();return false;}
}
function lock(){
 role='';capabilities=null;$('ownerHealth').hidden=true;$('ownerCosts').hidden=true;$('ownerArchive').hidden=true;$('ownerRegister').hidden=true;$('devicesLink').hidden=true;cloud.finish();stopListening();stopSpeech();closeBoard();if(lockTimer)clearTimeout(lockTimer);
 feed=[];feedTotal=0;feedAt=0;results=null;unreadSeen=null;
 $('authWall').hidden=false;$('logout').hidden=true;$('controls').hidden=true;updateSessionUi(false);face('idle');restingCaption();
}

// ---------- السمع ----------
function micStatus(text){$('deviceMicStatus').textContent=text;}
function canListen(){
 return !!(globalThis.SpeechRecognition||globalThis.webkitSpeechRecognition)&&globalThis.isSecureContext===true;
}
function showTyping(reason){
 $('controls').hidden=false;
 if(reason)caption(reason);
 setTimeout(()=>$('typeInput').focus({preventScroll:true}),30);
}
function pauseRecognition(){
 if(micRestartTimer){clearTimeout(micRestartTimer);micRestartTimer=null;}
 const old=mic;mic=null;if(old){try{old.abort();}catch{}}
}
function stopListening(){
 realtime.stop();
 micRequested=false;voiceArmedUntil=0;pauseRecognition();micStatus('المايك مطفي');
 if(!isSpeaking)face('idle');
}
function planRestart(delay=750){
 if(!micRequested||!role||document.hidden||micRestartTimer||mic)return;
 micRestartTimer=setTimeout(()=>{micRestartTimer=null;runRecognition();},delay);
}
function runRecognition(){
 if(!micRequested||!role||document.hidden||mic)return;
 const Recognition=globalThis.SpeechRecognition||globalThis.webkitSpeechRecognition;
 let instance;
 try{instance=new Recognition();}catch{stopListening();showTyping('المتصفح ما شغّل السمع. اكتبلي.');return;}
 mic=instance;instance.lang=micLocale;instance.continuous=true;instance.interimResults=false;instance.maxAlternatives=1;
 instance.onstart=()=>{micFailures=0;if(!isSpeaking)face('listening');micStatus('سُهيل يسمعك');};
 instance.onresult=e=>{
  for(let i=e.resultIndex;i<e.results.length;i++){
   if(!e.results[i].isFinal)continue;
   const words=String(e.results[i][0]?.transcript||'').trim();if(!words)continue;
   const now=Date.now(),normalized=normalizeSpeech(words);
   if(isWakeWord(words))voiceArmedUntil=now+ARM_MS;
   // صوت سُهيل نفسه من السماعات ما ينحسب أمر
   if(!shouldHandleTranscript(words,{wakeRequired:now>voiceArmedUntil||isSpeaking,spokenText:speakingText,speaking:isSpeaking}))continue;
   if(normalized===lastVoiceCommand&&now-lastVoiceAt<1700)continue;
   lastVoiceCommand=normalized;lastVoiceAt=now;
   if(/^(?:يا\s+)?سهيل$/u.test(normalized)){if(isSpeaking)stopSpeech();face('listening');caption('سامعك، آمرني');continue;}
   if(isSpeaking)stopSpeech();
   void handle(words);
  }
 };
 instance.onerror=e=>{
  if(mic!==instance)return;
  const error=String(e.error||'unknown');
  if(error==='language-not-supported'&&micLocale==='ar-IQ'){micLocale='ar-SA';return;}
  if(['not-allowed','service-not-allowed','audio-capture','language-not-supported'].includes(error)){
   stopListening();showTyping('ما گدرت أفتح المايك. اسمح للمايك من إعدادات الموقع، أو اكتبلي.');return;
  }
  micFailures++;
  if(error==='network'&&micFailures>2){stopListening();showTyping('خدمة السمع مقطوعة. اكتبلي لحد ما ترجع.');}
 };
 instance.onend=()=>{
  if(mic!==instance)return;mic=null;
  if(micRequested&&role&&!document.hidden)planRestart(Math.min(4500,700+micFailures*1000));
 };
 try{instance.start();}catch{mic=null;stopListening();showTyping('المتصفح منع المايك. اكتبلي.');}
}
function welcome(){
 say(role==='director'?'هلا بيك أستاذ حسين، نورت المكتب. آني سهيل، حاضر وياك. شتريد نسوي اليوم؟':
  'هلا حارث، نورت المكتب. آني سهيل، حاضر وياك. شتريد نسوي اليوم؟');
}
// دوسة = يسمعك لحد ما تسكت، والنص يروح لنفس طريق الأوامر. ماكو كلمة «سهيل» لازمة.
async function cloudListen(){
 stopSpeech();face('listening');caption('سامعك… احچي، ولمّا تسكت أفهمك');micStatus('سُهيل يسمعك');
 let words='';
 try{words=await cloud.listen();}
 catch(e){
  face('idle');micStatus('المايك مطفي');
  if(e?.name==='NotAllowedError'||e?.name==='SecurityError'){showTyping('ما گدرت أفتح المايك. اسمح للمايك من إعدادات الموقع، أو اكتبلي.');return;}
  caption('ما وصلني الصوت. دوس عليّ وعيد، أو اكتبلي.');
  return;
 }
 micStatus('المايك مطفي');
 if(!role)return;
 if(!words){face('idle');caption('ما سمعت شي. دوس عليّ واحچي.');return;}
 face('thinking');caption('«'+words+'»');
 await handle(words);
}
async function toggleListening(){
 await voiceReady;
 if(!role){location.assign('/suhail-app/login.html');return;}
 if(realtime.enabled){
  if(realtime.active){realtime.stop();restingCaption();return;}
  stopSpeech();cloud.finish();pauseRecognition();micRequested=false;welcomed=true;
  void realtime.start().catch(e=>{face('idle');micStatus('المايك مطفي');caption('ما گدرت أشغّل المحادثة المباشرة. تأكد من إذن المايك ورصيد API، أو اكتبلي.');});return;
 }
 if(cloud.canRecord()){
  cloud.prime();
  if(cloud.recording){cloud.finish();return;}
  if(!welcomed&&!isSpeaking){welcomed=true;welcome();return;}
  void cloudListen();return;
 }
 if(isSpeaking){stopSpeech();return;}
 if(micRequested){stopListening();restingCaption();return;}
 if(!canListen()){
  if(!welcomed){welcomed=true;welcome();}
  showTyping('هالمتصفح ما يدعم السمع بالعربي. اكتبلي، وآني أحچيلك.');return;
 }
 micRequested=true;micLocale='ar-IQ';micFailures=0;voiceArmedUntil=Date.now()+ARM_MS;
 runRecognition(); // من ضغطة المستخدم مباشرة حتى المتصفح يسمح بالمايك
 if(!welcomed){welcomed=true;welcome();}else{face('listening');restingCaption();}
}

// «↩ رجوع»: يطلع من أي حالة (السمع، الحچي، الشاشة، المناقصة المحددة بالخادم) ويبدي محادثة جديدة.
function goHome(){
 stopListening();stopSpeech();closeBoard();
 conversationId=crypto.randomUUID();syncedId='';selected=null;results=null;
 $('typeInput').value='';restingCaption();
}

// ---------- الأوامر ----------
async function handle(text){
 const command=String(text||'').trim();
 if(!command||command.length>1200||!role)return;
 const local=classifyOfficeCommand(command)||stageCommand(command);
 // أوامر الشاشة والصوت محلية: صفر استدعاءات ذكاء اصطناعي
 if(local)return runLocal(local);
 return submit(command);
}
// الشاشة صفحة لحالها (منقولة من young-mode)، والأمر ينتقل لها ويه طلبه.
function openTenderScreen(params={}){
 const query=new URLSearchParams(params).toString();
 location.assign('/suhail-app/tenders.html'+(query?'?'+query:''));
}
async function runLocal(c){
 switch(c.type){
  case 'stop':stopSpeech();setAuto(false);restingCaption();return;
  case 'pause':setAuto(false);return;
  case 'resume':setAuto(true);return;
  case 'show_home':closeBoard();say('حاضر.');return;
  case 'show_tenders':openTenderScreen();return;
  case 'filter_governorate':openTenderScreen({gov:MEMORY_GOVERNORATES[c.governorate]||c.governorate});return;
  case 'open':openTenderScreen({open:c.number});return;
  case 'open_selected':if(selected)openRow(selected.number,{speak:true});else say('حددلي المناقصة برقمها، مثلاً «افتح مناقصة 2».');return;
  case 'read_selected':if(selected)readRow(selected);else say('ماكو مناقصة مفتوحة. گول «افتح مناقصة» ورقمها.');return;
  case 'deadline_selected':say(selected?selected.due.label:'ماكو مناقصة مفتوحة بعد.');return;
  case 'download_selected':say(selected&&documentLinks(selected.tender).length?'رابط الملف موجود بالتفاصيل على الشاشة.':'ماكو ملف أصلي متاح بالبيانات، وما أنزّل ملف غير موثّق.');return;
  case 'print_selected':say('الطباعة ما تصير بالصوت. تحتاج موافقة المدير من التلغرام.');return;
  case 'fullscreen':toggleFullscreen();return;
  case 'sound_check':{const tone=playTestTone();setTimeout(()=>say('هلا بيك، آني سهيل. إذا تسمعني فالصوت تمام.'),tone?650:0);return;}
  case 'notifications':await readNotifications();return;
 }
}
const turn=(text,action=null)=>{
 const chosen=action?null:loadAiPreference(['claude','openai','gemini']);
 return api.turn({request_id:crypto.randomUUID(),conversation_id:conversationId,text,client:'aqsa-live',
  ...(action?{action}:{}),...(chosen?{ai_provider:chosen,ai_mode:'single'}:{})});
};
// طلبات تحتاج مناقصة محددة عند الخادم (حللها، احسب الكلفة، جهّز…)
const NEEDS_SELECTION=/(?:حلل|تحليل|تفاصيل|اشرح|تكلف|كلف|سعر|احسب|جهز|حضر|رتب|ندخل|تخويل|تمديد|موردين|مستندات|وثائق)/u;
async function submit(text){
 if(busy)return;
 if(!await showSession()){say('انتهت الجلسة، سجّل دخولك من جديد.');return;}
 busy=true;face('thinking');caption('…');
 try{
  if(NEEDS_SELECTION.test(normalizeSpeech(text)))await ensureServerSelection();
  const r=await turn(text);
  const result=presentationForTurn(r);
  if(result.kind==='tender_list'){syncedId='';await showResults(result.items,result.total);}
  else if(result.kind==='idle')closeBoard();
  // ماكو بطاقات: تفاصيل النتيجة (التحليل، الكلفة، الحالة) تنقرا بعد جواب الخادم
  const details=result.kind==='tender_list'||result.kind==='idle'?'':spokenSummary(insightModel(r.data));
  say(String(r.speech_text||'ما وصلني رد من الخادم.')+(details?' '+details:''));
  if(r.job?.job_id)watchJob(r.job.job_id);
 }catch(e){
  if(e instanceof AuthRequired){lock();return;}
  say('ما گدرت أوصل لخادم الشركة. جرّب مرة ثانية.');
 }finally{busy=false;if(!isSpeaking)face(micRequested?'listening':'idle');}
}
// المناقصة المفتوحة بالشاشة لازم يعرفها الخادم حتى «حللها» تشتغل عليها. الخادم يقبل بس مناقصة طلعت ببحث
// بنفس المحادثة، فإذا ما طالعة: بحث صامت بقطعة من عنوانها، وبعدين تحديدها. ماكو حچي ولا شي ينحفظ.
async function ensureServerSelection(){
 const t=selected?.tender;
 if(!t||syncedId===t.id)return;
 try{
  if(!results?.items?.some(x=>x.id===t.id)){
   const phrase=searchPhrase(t.title)||searchPhrase(t.issuer);
   if(!phrase)return;
   const found=await turn('دور مناقصات '+phrase);
   if(!(found?.data?.items||[]).some(x=>x?.id===t.id))return;
  }
  const opened=await turn('افتح المناقصة المحددة',{type:'open_tender',tender_id:t.id});
  if(opened?.data?.kind==='get_tender_details')syncedId=t.id;
 }catch(e){if(e instanceof AuthRequired)throw e;}
}
const JOB_DONE={completed:'خلصت المهمة',failed:'المهمة ما كملت',cancelled:'المهمة انلغت'};
function watchJob(id){
 const poll=async()=>{
  if(!role)return;
  try{
   const j=await api.job(id);
   if(JOB_DONE[j.state]){const m=jobResultModel(j);say(JOB_DONE[j.state]+(m?.title?': '+m.title:'')+'.');return;}
   setTimeout(poll,6000);
  }catch(e){if(e instanceof AuthRequired)lock();}
 };
 setTimeout(poll,4000);
}
async function readNotifications(){
 try{
  const response=await fetch(notificationApi+'?limit=5',{credentials:'same-origin',cache:'no-store'});
  if(response.status===401){lock();return;}
  if(response.status===503){say('صندوق الإشعارات مو مفعّل على الخادم بعد.');return;}
  if(!response.ok)throw new Error('notifications');
  const payload=await response.json();
  const unread=(Array.isArray(payload.items)?payload.items:[]).filter(x=>x&&x.read_at===null);
  if(!unread.length){say('ماكو إشعارات جديدة.');return;}
  say(`عندك ${unread.length} إشعار. `+unread.map(x=>String(x.text||'إشعار عمل').slice(0,160)).join('. '));
 }catch{say('ما گدرت أقرأ الإشعارات هسة.');}
}
async function checkNotifications(){
 if(!role)return;
 try{
  const r=await fetch(notificationApi+'/unread-count',{credentials:'same-origin',cache:'no-store'});
  if(!r.ok)return;
  const {unread}=await r.json();
  if(!Number.isSafeInteger(unread))return;
  if(unreadSeen!==null&&unread>unreadSeen&&welcomed&&!isSpeaking&&!busy)say(`عندك إشعار جديد. گول «شنو الإشعارات».`);
  unreadSeen=unread;
 }catch{}
}

// ---------- شاشة المناقصات ----------
const boardShown=()=>!$('board').hidden;
async function loadFeed({force=false}={}){
 if(!role)return;
 if(!force&&feed.length&&Date.now()-feedAt<FEED_TTL)return;
 if(feedLoading)return feedLoading;
 feedLoading=(async()=>{
  try{
   const items=[];let total=0;
   for(let page=0;page<FEED_PAGES;page++){
    const data=await api.getTenderPage({page,pageSize:100});
    items.push(...data.items);total=data.total;
    if(items.length>=data.total||!data.items.length)break;
   }
   feed=items;feedTotal=total;feedAt=Date.now();feedError='';
   $('bError').hidden=true;
   $('feedConnection').textContent='المصدر متصل · البيانات المعروضة من خادم الشركة';
  }catch(e){
   if(e instanceof AuthRequired){lock();return;}
   feedError='تعذّر الاتصال بمصدر المناقصات. المعلومات القديمة — إن وجدت — قد تكون غير محدّثة. جرّب التحديث.';
   $('bError').textContent=feedError;$('bError').hidden=false;
   $('feedConnection').textContent='المصدر غير متاح حالياً';
  }
  finally{feedLoading=null;}
 })();
 return feedLoading;
}
async function openBoard(){
 document.body.classList.add('board-open');$('board').hidden=false;caption('');
 await loadFeed();if(!boardShown())return;paintBoard();setAuto(initialAutoScroll(!!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches));
}
function closeBoard(){
 if(document.fullscreenElement===$('board'))void document.exitFullscreen?.().catch(()=>{});
 closeDetail();$('board').hidden=true;document.body.classList.remove('board-open');stopAuto();
 results=null;selected=null;if(role)restingCaption();
}
async function showResults(items,total){
 results={items,total};filter={governorate:'',query:''};closeDetail();selected=null;await openBoard();
}
function paintBoard(){
 const source=results?results.items:feed;
 rows=boardRows(source,filter);
 rows=rows.filter(x=>!$('bColor').value||x.tender.rating?.color===$('bColor').value);
 // Sort only the actually retrieved source rows. Re-number after sorting so
 // speech selection and keyboard selection always refer to the same row.
 const order=$('bSort').value;
 if(order==='title')rows.sort((a,b)=>a.tender.title.localeCompare(b.tender.title,'ar')||a.number-b.number);
 else if(order==='governorate')rows.sort((a,b)=>a.tender.governorate.localeCompare(b.tender.governorate,'ar')||a.number-b.number);
 rows=rows.map((r,i)=>({...r,number:i+1}));
 const s=boardStats(feed);
 $('sOpen').textContent=s.open;$('sKirkuk').textContent=s.kirkuk;$('sWeek').textContent=s.week;$('sUrgent').textContent=s.urgent;
 const govs=$('bGovs');govs.replaceChildren();
 for(const g of [{name:'',count:s.open},...boardGroups(feed)]){
  const b=el('button','b-gov');b.type='button';b.setAttribute('aria-pressed',String(!results&&filter.governorate===g.name));
  b.append(el('span','',g.name||'الكل'),el('b','',g.count));
  b.addEventListener('click',()=>{results=null;filter={...filter,governorate:g.name};paintBoard();holdAuto();});
  govs.append(b);
 }
 $('bTitle').textContent=results?`نتائج طلبك (${results.total})`:`${filter.governorate||'كل المحافظات'} (${rows.length})`;
 // إذا المصدر أكبر من اللي انحمّل نگولها صراحة، ما نخفي العدد
 $('bUpdated').textContent=(feedTotal>feed.length?`أول ${feed.length} من ${feedTotal} · `:'')+(feedAt?'آخر تحديث '+clockText(new Date(feedAt)):'');
 const list=$('bRows');list.replaceChildren();
 for(const row of rows){
  const li=el('li','b-row tone-'+row.due.tone);li.dataset.tenderId=row.tender.id;li.tabIndex=0;
  li.classList.toggle('selected',selected?.tender.id===row.tender.id);
  const body=el('div','b-body');
  if(row.tender.rating){const label={green:'🟢',yellow:'🟡',red:'🔴'}[row.tender.rating.color];if(label)body.append(el('span','b-gov-tag',label+' '+(row.tender.rating.reasons?.[0]||'')));}
  body.append(el('span','b-gov-tag'+(row.kirkuk?' kirkuk':''),row.tender.governorate),el('span','b-title',row.tender.title),el('span','b-issuer',row.tender.issuer||'جهة غير مذكورة'));
  const due=el('div','b-due');due.append(el('b','',row.due.label),el('small','',row.tender.closing_date||''));
  li.append(el('span','b-num',row.number),body,due);
  const open=()=>openRow(row.number,{speak:false});
  li.addEventListener('click',open);
  li.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open();}});
  list.append(li);
 }
 if(!rows.length)list.append(el('li','b-empty',feedError?'البيانات غير متاحة الآن؛ أعد المحاولة عند عودة الاتصال.':feedAt||results?'ماكو مناقصات مطابقة.':'بانتظار وصول المناقصات من الخادم…'));
 const ticker=$('bTicker');ticker.replaceChildren();
 for(const line of tickerItems(boardRows(feed))) ticker.append(el('span','',line));
}
function openRow(number,{speak}){
 const row=rows[number-1];
 if(!row){say(`ماكو مناقصة رقم ${number} بالقائمة الحالية.`);return;}
 selected=row;
 for(const li of $('bRows').children)li.classList.toggle('selected',li.dataset.tenderId===row.tender.id);
 $('bRows').children[number-1]?.scrollIntoView({behavior:'smooth',block:'center'});
 showDetail(row);
 if(speak)readRow(row);
}
function readRow(row){
 say(`مناقصة رقم ${row.number}. ${row.tender.title}. ${row.tender.governorate}. الجهة ${row.tender.issuer||'غير مذكورة'}. ${row.due.label}.`);
}
function documentLinks(item){
 const links=[];
 const add=(label,raw)=>{try{const u=new URL(String(raw||''));if(u.protocol==='https:'&&!u.username&&!u.password)links.push([label,u.href]);}catch{}};
 add('↗ صفحة المنصة',item.source_url);
 for(const key of ['document_url','attachment_url','file_url'])add('⇩ ملف المناقصة',item[key]);
 return links;
}
function showDetail(row){
 const item=row.tender;
 $('dNum').textContent='مناقصة '+row.number;$('dTitle').textContent=item.title;
 $('dIssuer').textContent=item.issuer||'جهة غير مذكورة';$('dDue').textContent=row.due.label+(item.closing_date?' · '+item.closing_date:'');
 const fields=[['المحافظة',item.governorate],['الرقم',item.id],['القطاع',item.sector],['المصدر',item.source_name||'غير مذكور'],['التحقق من المصدر',sourceLabel(item)]];
 const dl=$('dFields');dl.replaceChildren();
 for(const [k,v] of fields)dl.append(el('dt','',k),el('dd','',v||'غير متوفر'));
 const links=$('dLinks');links.replaceChildren();
 for(const [label,href] of documentLinks(item)){const a=el('a','',label);a.href=href;a.target='_blank';a.rel='noopener noreferrer';links.append(a);}
 $('dHandoffStatus').textContent='ملف تسليم للمراجعة فقط؛ لا يحتوي المرفقات ولا يثبت أصالة المصدر.';
 $('bDetail').hidden=false;
}
async function exportSelectedHandoff(){
 const button=$('dHandoff'),status=$('dHandoffStatus');
 if(!selected){status.textContent='اختار مناقصة من القائمة أولاً.';return;}
 button.disabled=true;status.textContent='أتحقق من جلسة الشركة…';
 try{
  const session=await api.session();
  if(!session.company_id)throw new Error('ماكو شركة محددة في الجلسة.');
  const handoff=buildTenderHandoff(selected.tender,session.company_id);
  const blob=new Blob([JSON.stringify(handoff,null,2)+'\n'],{type:'application/json'});
  const url=URL.createObjectURL(blob);
  try{
   const a=document.createElement('a');a.href=url;a.download='SUHAIL_TENDER_HANDOFF.json';
   document.body.append(a);a.click();a.remove();
  }finally{setTimeout(()=>URL.revokeObjectURL(url),30000);}
  status.textContent='نزل ملف التسليم. افتح الاستوديو المحلي وارفعه مع INPUT.json والمرفقات والقالب. لا توجد موافقة رسمية.';
 }catch(e){status.textContent='تعذر إنشاء ملف التسليم: '+(e?.message||'تحقق من الاتصال والجلسة.');}
 finally{button.disabled=false;}
}
function closeDetail(){$('bDetail').hidden=true;}

// القائمة تمشي لحالها ببطء، وتوكف لمّا تلمسها أو تفتح مناقصة
function setAuto(on){
 const reduced=!!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
 on=on&&!reduced;autoPlaying=on;stopAuto();
 const b=$('bAuto');b.setAttribute('aria-pressed',String(on));
 b.textContent=reduced?'التمرير متوقف حسب إعداد تقليل الحركة':autoPlaying?'إيقاف التمرير التلقائي':'تشغيل التمرير التلقائي';
 if(autoPlaying)startAuto();
}
function holdAuto(ms=6000){holdUntil=Date.now()+ms;}
function stopAuto(){if(autoFrame)cancelAnimationFrame(autoFrame);autoFrame=0;autoFrameAt=0;autoCarry=0;autoEndAt=0;}
function startAuto(){
 if(autoFrame||!autoPlaying||!boardShown()||document.hidden||globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;
 autoFrameAt=0;autoFrame=requestAnimationFrame(step);
}
function step(ts){
 autoFrame=0;
 if(!autoPlaying||!boardShown()||document.hidden)return;
 const v=$('bViewport');
 if(!autoFrameAt)autoFrameAt=ts;
 const dt=Math.min(65,ts-autoFrameAt);autoFrameAt=ts;
 if(Date.now()>holdUntil&&$('bDetail').hidden&&v.scrollHeight>v.clientHeight+1){
  const max=v.scrollHeight-v.clientHeight;
  if(v.scrollTop<max-2){const advance=scrollAdvance(autoCarry,dt,SCROLL_PX_PER_S);autoCarry=advance.carry;v.scrollTop=Math.min(max,v.scrollTop+advance.pixels);autoEndAt=0;}
  else if(!autoEndAt)autoEndAt=ts;
  else if(ts-autoEndAt>2500){autoEndAt=0;autoCarry=0;v.scrollTop=0;}
 }
 autoFrame=requestAnimationFrame(step);
}
const clockText=d=>new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Asia/Baghdad'}).format(d);
function paintClock(){
 const now=new Date();
 $('bClock').textContent=clockText(now);
 $('homeClock').textContent=clockText(now);
 $('todayDate').textContent=new Intl.DateTimeFormat('ar-IQ',{day:'numeric',month:'long',year:'numeric',timeZone:'Asia/Baghdad'}).format(now);
 $('bDate').textContent=new Intl.DateTimeFormat('ar-IQ',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'Asia/Baghdad'}).format(now);
}
function toggleFullscreen(){
 if(!document.fullscreenElement&&document.documentElement.requestFullscreen)document.documentElement.requestFullscreen().catch(()=>say('المتصفح منع ملء الشاشة.'));
 else if(document.fullscreenElement)document.exitFullscreen?.().catch(()=>{});
}

// ---------- الربط ----------
// The quick actions use the exact same real command path as voice and typing.
for(const button of document.querySelectorAll('[data-command]')){
 button.addEventListener('click',()=>{
  if(!role)return;
  void handle(button.dataset.command);
 });
}
for(const button of document.querySelectorAll('[data-action]')){
 button.addEventListener('click',()=>{
  if(!role)return;
  const action=button.dataset.action;
  if(action==='home')goHome();
  else if(action==='board')void handle('اعرض المناقصات');
  else if(action==='notifications')void handle('شنو الاشعارات');
 });
}
$('bSort').addEventListener('change',()=>{paintBoard();holdAuto();});
$('bColor').addEventListener('change',()=>{paintBoard();holdAuto();});
$('bAuto').addEventListener('click',()=>setAuto(!autoPlaying));
$('bRefresh').addEventListener('click',async()=>{
 if(!role)return;
 const button=$('bRefresh');button.disabled=true;button.textContent='جاري التحديث…';
 try{await loadFeed({force:true});if(boardShown())paintBoard();}
 finally{button.disabled=false;button.textContent='↻ تحديث';}
});
$('suhail').addEventListener('click',toggleListening);
$('typeBox').addEventListener('submit',e=>{e.preventDefault();const t=$('typeInput').value;$('typeInput').value='';void handle(t);});
$('homeBtn').addEventListener('click',goHome);
$('logout').addEventListener('click',async()=>{realtime.stop();try{await api.logout();}finally{location.assign('/suhail-app/login.html');}});
$('bClose').addEventListener('click',closeBoard);
$('bFullscreen').addEventListener('click',async()=>{
 try{
  if(document.fullscreenElement===$('board'))await document.exitFullscreen();
  else if(!document.fullscreenElement)await $('board').requestFullscreen();
 }catch{$('feedConnection').textContent='المتصفح ما سمح بملء الشاشة؛ المرصد يبقى ظاهر بحجم النافذة.';}
});
document.addEventListener('fullscreenchange',()=>{
 const active=document.fullscreenElement===$('board'),button=$('bFullscreen');
 button.setAttribute('aria-pressed',String(active));
 button.setAttribute('aria-label',active?'إنهاء ملء الشاشة':'عرض المناقصات بملء الشاشة');
 button.querySelector('span').textContent=active?'إنهاء ملء الشاشة':'ملء الشاشة';
});
$('dClose').addEventListener('click',closeDetail);
$('dHandoff').addEventListener('click',()=>{if(role)void exportSelectedHandoff();});
let searchTimer=null;
$('bSearch').addEventListener('input',()=>{if(searchTimer)clearTimeout(searchTimer);searchTimer=setTimeout(()=>{filter={...filter,query:$('bSearch').value};paintBoard();},250);});
for(const ev of ['wheel','touchstart','pointerdown','keydown'])$('bViewport').addEventListener(ev,()=>holdAuto(),{passive:true});
document.addEventListener('keydown',e=>{
 const typing=/^(?:INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName||'');
 if(e.key==='/'&&!typing&&role){e.preventDefault();showTyping();return;}
 if(e.key==='Escape'){
  if(!$('bDetail').hidden){closeDetail();return;}
  if(boardShown()){closeBoard();return;}
  if(isSpeaking)stopSpeech();
 }
});
document.addEventListener('visibilitychange',()=>{
 if(document.hidden){realtime.stop();stopAuto();if(micRequested)pauseRecognition();}
 else{if(autoPlaying)startAuto();if(micRequested)planRestart(400);if(role)void loadFeed().then(()=>{if(boardShown())paintBoard();});}
});
globalThis.addEventListener('pagehide',()=>realtime.stop());
paintClock();setInterval(paintClock,15000);
setInterval(()=>{if(role&&boardShown())void loadFeed({force:true}).then(paintBoard);},FEED_TTL);
setInterval(()=>void checkNotifications(),60000);
void showSession().then(ok=>{
 restingCaption();
 if(ok){void loadFeed();void checkNotifications();}
});
