import {createApi,AuthRequired} from '/aqsa-live/src/api.mjs';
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
 $('messages').replaceChildren();$('tenders').replaceChildren();$('jobInfo').hidden=true;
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
let tenders=[];
function paintTenders(){
 const q=$('tenderFilter').value.trim().toLocaleLowerCase('ar');
 const rows=tenders.filter(t=>[t.title,t.issuer,t.governorate,t.sector,t.id].some(x=>String(x||'').toLocaleLowerCase('ar').includes(q))).slice(0,80);
 const container=$('tenders');container.replaceChildren();
 for(const item of rows){
  const box=el('article','tender-card');
  box.append(el('small','',String(item.governorate||'غير محدد')+' · '+String(item.closing_date||'بدون موعد')));
  box.append(el('h2','',item.title||'مناقصة'));
  box.append(el('p','',item.issuer||'جهة غير مذكورة'));
  const button=el('button','secondary','اسأل سُهيل عنها');
  button.type='button';button.addEventListener('click',()=>{void submit('احچيلي عن المناقصة رقم '+String(item.id||''));});
  box.append(button);container.append(box);
 }
 if(!rows.length)container.append(el('p','soft-note','لا توجد نتائج مطابقة في البيانات التي تم تحميلها.'));
}
async function refreshTenders(){
 if(!role)return;
 $('refreshTenders').disabled=true;$('tenderStatus').textContent='جاري جلب المناقصات من الخادم...';
 try {
  const result=await api.getTenders();
  tenders=Array.isArray(result.items)?result.items:[];
  $('tenderStatus').textContent='تم تحميل '+tenders.length+' مناقصة من المصدر. نعرض أول 80 مطابقة للبحث.';
  paintTenders();
 }catch(e){
  tenders=[];$('tenders').replaceChildren();$('tenderStatus').textContent='تعذّر جلب المناقصات: '+String(e.message||'خطأ');
  if(e instanceof AuthRequired)lock();
 }finally{$('refreshTenders').disabled=false;}
}
$('navigation').addEventListener('click',e=>{const btn=e.target.closest('[data-view]');if(!btn)return;setView(btn.dataset.view);if(btn.dataset.view==='tenders'&&!tenders.length)void refreshTenders();});
$('mobileMenu').addEventListener('click',()=>document.querySelector('.sidebar').classList.toggle('open'));
$('promptForm').addEventListener('submit',e=>{e.preventDefault();const text=$('prompt').value;$('prompt').value='';void submit(text);});
document.querySelectorAll('[data-prompt]').forEach(x=>x.addEventListener('click',()=>void submit(x.dataset.prompt)));
$('refreshTenders').addEventListener('click',()=>void refreshTenders());
$('tenderFilter').addEventListener('input',paintTenders);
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
$('clock').textContent=new Intl.DateTimeFormat('ar-IQ',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Baghdad'}).format(new Date());
void showSession().then(ok=>{if(ok){setView('chat');}else{notice('سجل دخولك حتى تظهر خدمات الشركة.');}});
