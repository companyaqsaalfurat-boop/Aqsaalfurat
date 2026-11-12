// الواجهة القديمة: كتابة وأزرار بس. الصوت انلغى كامل بقرار حارث (2026-11-12)، والواجهة كلها تتقاعد عند «حوّل» (V3-8).
// أوامر الشاشة محلية ومجانية؛ الباقي يروح لخادم الشركة بجلسة موثّقة وCSRF. ماكو تخزين بالمتصفح ولا innerHTML.
import {createApi,AuthRequired} from '/aqsa-live/src/api.mjs';
import {presentationForTurn,sourceLabel} from './screen.mjs';
import {normalizeSpeech} from './local-controls.mjs';
import {classifyOfficeCommand} from './office-intents.mjs';
import {greeting} from './dashboard.mjs';
import {canSeeAllDevices,canSeeOwnDevices} from './devices-core.mjs';
import {insightModel,jobResultModel} from '/aqsa-live/src/insight.mjs';
import {boardStats,boardGroups,boardRows,tickerItems,stageCommand,countPhrase,searchPhrase,spokenSummary,MEMORY_GOVERNORATES,initialAutoScroll,scrollAdvance} from './board.mjs';
import {buildTenderHandoff} from './review-handoff.mjs';
import {loadAiPreference} from './ai-preference.mjs';
import {hasCap} from './caps.mjs';

const $=id=>document.getElementById(id);
const api=createApi({useSessionCsrf:true});
function el(tag,cls,text){const x=document.createElement(tag);if(cls)x.className=cls;if(text!==undefined)x.textContent=String(text);return x;}
const FEED_PAGES=10, FEED_TTL=15*60000, SCROLL_PX_PER_S=22;
const notificationApi='/api/aqsa/v1/suhail/notifications';
let role='',capabilities=null,busy=false,conversationId=crypto.randomUUID(),lockTimer=null,syncedId='';
let welcomed=false,isSpeaking=false; // isSpeaking يبقى false دائماً: ماكو صوت
let feed=[],feedTotal=0,feedAt=0,feedLoading=null,results=null,filter={governorate:'',query:''},rows=[],selected=null;
let autoPlaying=false,autoFrame=0,autoFrameAt=0,autoEndAt=0,holdUntil=0,autoCarry=0;
let feedError='';
let unreadSeen=null;

// ---------- صورة سُهيل والكلام اللي تحتها ----------
const FACE_LABELS={idle:'سُهيل — دوس حتى تكتب طلبك',listening:'سُهيل يسمعك',thinking:'سُهيل يفكر',speaking:'سُهيل يحچي'};
function face(state){
 const s=$('suhail');s.className='suhail is-'+state;s.setAttribute('aria-label',FACE_LABELS[state]||'سُهيل');
 const status=$('liveVoiceState');
 if(status)status.textContent=({thinking:'أراجع طلبك'})[state]||'جاهز';
}
let captionTimer=null;
function caption(text,{says=false}={}){
 if(captionTimer){clearTimeout(captionTimer);captionTimer=null;}
 const c=$('caption');c.replaceChildren(String(text||''));c.classList.toggle('says',says);
}
function restingCaption(){
 if(!role){caption('سجّل دخولك حتى أشتغل وياك.');return;}
 if(document.body.classList.contains('board-open')){caption('');return;}
 caption(greeting(role)+' · اكتب طلبك أو دوس زر');
}
const restLater=(ms=7000)=>{if(captionTimer)clearTimeout(captionTimer);captionTimer=setTimeout(restingCaption,ms);};

function say(text){
 const output=String(text||'').trim().slice(0,1200);
 if(!output)return;
 caption(output,{says:true});restLater(12000);
}
function stopSpeech(){face('idle');}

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
  role=s.role;capabilities=s.capabilities;$('ownerHealth').hidden=!hasCap(s,'admin.health');$('ownerCosts').hidden=!hasCap(s,'admin.ai.budget');$('ownerArchive').hidden=!hasCap(s,'op.archive');$('ownerRegister').hidden=!hasCap(s,'op.register');showDevicesLink(s.capabilities);$('authWall').hidden=true;$('logout').hidden=false;$('controls').hidden=false;updateSessionUi(true);
  if(lockTimer)clearTimeout(lockTimer);
  // مؤقت المتصفح للراحة بس؛ الخادم هو المرجع. عند انتهاء الجلسة القصيرة نسأل الخادم مرة ثانية:
  // الجهاز المتذكَّر يرجع لحاله بدون رمز، وغيره يتقفل مثل قبل.
  lockTimer=setTimeout(()=>void showSession(),Math.max(1000,Number(s.expires_in||0)*1000));
  return true;
 }catch{lock();return false;}
}
function lock(){
 role='';capabilities=null;$('ownerHealth').hidden=true;$('ownerCosts').hidden=true;$('ownerArchive').hidden=true;$('ownerRegister').hidden=true;$('devicesLink').hidden=true;stopSpeech();closeBoard();if(lockTimer)clearTimeout(lockTimer);
 feed=[];feedTotal=0;feedAt=0;results=null;unreadSeen=null;
 $('authWall').hidden=false;$('logout').hidden=true;$('controls').hidden=true;updateSessionUi(false);face('idle');restingCaption();
}

// ---------- الكتابة (الصوت انلغى 2026-11-12) ----------
function showTyping(reason){
 $('controls').hidden=false;
 if(reason)caption(reason);
 setTimeout(()=>$('typeInput').focus({preventScroll:true}),30);
}
function openTyping(){
 if(!role){location.assign('/suhail-app/login.html');return;}
 if(!welcomed){welcomed=true;say(greeting(role)+' · اكتب طلبك هنا أو دوس زر.');}
 showTyping();
}

// «↩ رجوع»: يطلع من أي حالة (السمع، الحچي، الشاشة، المناقصة المحددة بالخادم) ويبدي محادثة جديدة.
function goHome(){
 stopSpeech();closeBoard();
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
  case 'print_selected':say('الطباعة ما تصير من هنا. تحتاج موافقة المدير من التلغرام.');return;
  case 'fullscreen':toggleFullscreen();return;
  case 'sound_check':say('الصوت انلغى. الرد يطلع مكتوب هنا.');return;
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
 }finally{busy=false;if(!isSpeaking)face('idle');}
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
$('suhail').addEventListener('click',openTyping);
$('typeBox').addEventListener('submit',e=>{e.preventDefault();const t=$('typeInput').value;$('typeInput').value='';void handle(t);});
$('homeBtn').addEventListener('click',goHome);
$('logout').addEventListener('click',async()=>{try{await api.logout();}finally{location.assign('/suhail-app/login.html');}});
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
 if(document.hidden){stopAuto();}
 else{if(autoPlaying)startAuto();if(role)void loadFeed().then(()=>{if(boardShown())paintBoard();});}
});
paintClock();setInterval(paintClock,15000);
setInterval(()=>{if(role&&boardShown())void loadFeed({force:true}).then(paintBoard);},FEED_TTL);
setInterval(()=>void checkNotifications(),60000);
void showSession().then(ok=>{
 restingCaption();
 if(ok){void loadFeed();void checkNotifications();}
});
