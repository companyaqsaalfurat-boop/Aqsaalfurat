import {createApi,AuthRequired} from '/aqsa-live/src/api.mjs';
import {presentationForTurn,sourceLabel,deadline} from './screen.mjs';
const $=id=>document.getElementById(id);
const api=createApi({useSessionCsrf:true});
let role='',messageBusy=false,mic=null,lastSpeech='',conversationId=crypto.randomUUID();
let activeJob=null,jobTimer=null,lockTimer=null;
const getAllowed = (r)=>r==='owner'||r==='director';
const clearJobs=()=>{if(jobTimer){clearTimeout(jobTimer);jobTimer=null;}activeJob=null;};
const notice=msg=>{const n=$('notice');n.textContent=msg;n.hidden=!msg;};
function lock(){
 clearJobs();if(lockTimer)clearTimeout(lockTimer);
 role='';$('roleBadge').textContent='غير مسجل';$('connection').textContent='غير متصل';
 $('messages').replaceChildren();$('tenders').replaceChildren();$('tenderPagination').replaceChildren();$('jobInfo').hidden=true;
 $('screenResult').hidden=true;$('broadcastTrack').textContent='تحتاج جلسة موثّقة لعرض المناقصات';
 $('memoryStatus').textContent='سجّل الدخول لعرض التفضيل المحفوظ';
 $('notificationItems').replaceChildren();$('notificationCount').textContent='—';
 $('notificationStatus').textContent='سجّل الدخول حتى تظهر إشعارات حسابك';
 tenders=[];tenderPage=1;tenderMeta={total:0,governorates:[]};broadcastPage=0;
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
}
async function submit(text){
 const command=String(text||'').trim();
 if(!command||command.length>1200||messageBusy||!role)return;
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
let broadcastPage=0,broadcastBusy=false;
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
// Rotate actual server pages rather than permanently displaying only the first 20.
// Bounded DOM and one 20-row response at a time, independent of the main search.
async function refreshBroadcast(){
 if(!role||broadcastBusy||document.hidden)return;
 broadcastBusy=true;
 try{
  const data=await api.getTenderPage({page:broadcastPage,pageSize:20});
  if(!role)return;
  if(data.total===0){$('broadcastTrack').textContent='لا توجد مناقصات في المصدر الحالي';broadcastPage=0;return;}
  if(!data.items.length){broadcastPage=0;return;}
  const track=$('broadcastTrack');track.replaceChildren();
  for(const t of data.items)track.append(el('span','',t.governorate+' · '+t.title.slice(0,90)+' · '+deadline(t).label));
  track.setAttribute('aria-label',`مناقصات ${broadcastPage*20+1} إلى ${Math.min(data.total,(broadcastPage+1)*20)} من ${data.total}`);
  broadcastPage=data.next_page===null?0:data.next_page;
 }catch(e){
  $('broadcastTrack').textContent='تعذّر تحديث شريط المناقصات من الخادم';
  if(e instanceof AuthRequired)lock();
 }finally{broadcastBusy=false;}
}
function paintTenders(){
 const page={items:tenders,total:tenderMeta.total,page:tenderPage,
  pages:Math.max(1,Math.ceil(tenderMeta.total/25)),
  from:tenderMeta.total?(tenderPage-1)*25+1:0,
  to:Math.min(tenderMeta.total,tenderPage*25)};
 const container=$('tenders');container.replaceChildren();
 for(const item of page.items){
  const box=el('article','tender-card');
  box.append(el('small',deadline(item).tone==='urgent'?'deadline-urgent':'',
   String(item.governorate||'غير محدد')+' · '+deadline(item).label));
  box.append(el('h2','',item.title||'مناقصة'));
  box.append(el('p','',item.issuer||'جهة غير مذكورة'));
  // Clicking a tender uses its stable ID from the authenticated server list.
  // Show only received fields; do not claim a verified full analysis or completed job.
  const button=el('button','secondary','عرض بيانات المناقصة');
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
    details.hidden=!details.hidden;button.textContent=details.hidden?'عرض بيانات المناقصة':'إخفاء البيانات';
  });
  box.append(button,details);container.append(box);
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
 const go=target=>{tenderPage=target;void refreshTenders({reset:false});nav.scrollIntoView({behavior:'smooth',block:'nearest'});};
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
   page:tenderPage-1,pageSize:25,query:$('tenderFilter').value.trim(),
   governorate:$('governorateFilter').value,signal:controller.signal
  });
  if(sequence!==tenderGeneration||!role)return;
  if(data.total>0&&!data.items.length&&tenderPage>1){
   tenderPage=1;return await refreshTenders();
  }
  tenders=data.items;
  tenderMeta={total:data.total,governorates:Array.isArray(data.governorates)?data.governorates:[]};
  $('tenderStatus').textContent=`تم تحميل ${tenders.length} مناقصة بالصفحة ${tenderPage} من أصل ${data.total} نتيجة مطابقة. البحث والتصفية يُنفّذان بالخادم على كل المصدر.`;
  updateFeedUI();paintTenders();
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
 tenderPage=1;
 if(tenderSearchTimer)clearTimeout(tenderSearchTimer);
 tenderSearchTimer=setTimeout(()=>void refreshTenders(),350);
}
$('navigation').addEventListener('click',e=>{const btn=e.target.closest('[data-view]');if(!btn)return;setView(btn.dataset.view);if(btn.dataset.view==='tenders'&&!tenders.length)void refreshTenders();});
$('mobileMenu').addEventListener('click',()=>document.querySelector('.sidebar').classList.toggle('open'));
$('promptForm').addEventListener('submit',e=>{e.preventDefault();const text=$('prompt').value;$('prompt').value='';void submit(text);});
document.querySelectorAll('[data-prompt]').forEach(x=>x.addEventListener('click',()=>void submit(x.dataset.prompt)));
$('refreshTenders').addEventListener('click',()=>{void refreshTenders();void refreshBroadcast();});
$('tenderFilter').addEventListener('input',searchTendersDebounced);
$('governorateFilter').addEventListener('change',searchTendersDebounced);
$('askPrint').addEventListener('click',()=>void submit('أريد طلب طباعة وثيقة محفوظة ومعتمدة، شنو الخطوة التالية؟'));
$('localFile').addEventListener('change',()=>{
 const file=$('localFile').files?.[0];if(!file){$('fileSummary').textContent='ما محدد ملف.';return;}
 const allowed=/\.(?:pdf|doc|docx|xls|xlsx)$/i.test(file.name),small=file.size<=20*1024*1024;
 $('fileSummary').textContent=allowed&&small?`${file.name} — ${(file.size/1048576).toFixed(2)} MB. ملف محلي فقط؛ لم يُرفع أو يُطبع.`:'صيغة غير مدعومة أو حجم يتجاوز 20MB. لم يتم رفع شيء.';
});
$('logout').addEventListener('click',async()=>{try{await api.logout();}finally{location.assign('/suhail-app/login.html');}});
$('mic').addEventListener('click',()=>{
 if(mic){mic.abort();mic=null;$('mic').classList.remove('listening');$('micStatus').textContent='المايك مطفي';return;}
 const Recognition=globalThis.SpeechRecognition||globalThis.webkitSpeechRecognition;
 if(!Recognition||!globalThis.isSecureContext){notice('التعرف الصوتي مو مدعوم بهذا المتصفح أو يحتاج HTTPS. استخدم الكتابة.');return;}
 const instance=new Recognition();mic=instance;instance.lang='ar-IQ';instance.continuous=false;instance.interimResults=false;
 $('mic').classList.add('listening');$('micStatus').textContent='دا أسمعك...';
 instance.onresult=e=>{const s=e.results?.[0]?.[0]?.transcript;if(s){$('prompt').value=s;void submit(s);}};
 instance.onerror=e=>notice('تعذّر التعرف على الصوت: '+String(e.error||''));
 instance.onend=()=>{if(mic===instance)mic=null;$('mic').classList.remove('listening');$('micStatus').textContent='المايك مطفي';};
 try{instance.start();}catch{instance.onend();notice('ما اشتغل الميكروفون؛ جرّب الكتابة.');}
});
$('speak').addEventListener('click',()=>{
 if(!lastSpeech||!globalThis.speechSynthesis||!globalThis.SpeechSynthesisUtterance){notice('ماكو جواب جاهز للقراءة أو المتصفح لا يدعم الصوت.');return;}
 speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(lastSpeech.slice(0,1200));u.lang='ar-IQ';u.rate=.95;
 speechSynthesis.speak(u);
});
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
setInterval(()=>{if(role)void refreshBroadcast();},60000);
void showSession().then(ok=>{if(ok){setView('tenders');void refreshBroadcast();void refreshTenders();void loadMemory();void loadNotifications();}else{notice('سجل دخولك حتى تظهر خدمات الشركة.');}});
