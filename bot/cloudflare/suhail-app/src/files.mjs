import {fileProblem,sendOfficeFile,MAX_FILE_BYTES} from './file-workflow.mjs';
const $=id=>document.getElementById(id);
const pin=$('officePin'),state=$('sessionNotice'),feedback=$('feedback');
let authenticated=false,busy=false;
const recent=[];
const queued={inboxfile:[],printfile:[]};
function status(msg,error=false){feedback.textContent=msg;feedback.classList.toggle('bad',error);}
const labels={UNSUPPORTED_FILE_TYPE:'نوع الملف غير مدعوم بهذا القسم.',FILE_EXCEEDS_150MB:'هذا الملف أكبر من 150 ميغابايت.',EMPTY_FILE:'الملف فارغ.',UNSAFE_FILENAME:'اسم الملف غير آمن.',INVALID_FILE:'ملف غير صالح.'};
async function sessionCheck(){
 try{
  const response=await fetch('/api/aqsa/v1/session',{credentials:'same-origin',cache:'no-store'});
  if(!response.ok)throw Error('SESSION_REQUIRED');
  const data=await response.json();
  if(!['owner','director'].includes(data?.role)||!data?.company_id)throw Error('SESSION_REQUIRED');
  authenticated=true;state.textContent='✓ جلسة الشركة موثقة. إرسال الملفات يحتاج رمز المكتب أيضاً.';
 }catch{
  authenticated=false;state.replaceChildren();
  const message=document.createElement('span');message.textContent='يلزم تسجيل الدخول لسُهيل قبل إرسال ملفات الشركة. ';
  const a=document.createElement('a');a.href='/suhail-app/login.html';a.textContent='تسجيل الدخول';
  state.append(message,a);
 }
 render('inboxfile');render('printfile');
}
function render(mode){
 const id=mode==='inboxfile'?'inbox':'print',ul=$(id+'Queue');
 ul.replaceChildren();
 for(const [index,f] of queued[mode].entries()){
  const li=document.createElement('li');
  const text=document.createElement('span');text.textContent=`${f.name} — ${(f.size/1048576).toFixed(1)} MB`;
  const remove=document.createElement('button');remove.type='button';remove.textContent='×';remove.title='إزالة';
  remove.disabled=busy;remove.addEventListener('click',()=>{queued[mode].splice(index,1);if(mode==='printfile')$('printApproval').checked=false;render(mode);});
  li.append(text,remove);ul.append(li);
 }
 const enabled=!busy&&authenticated&&queued[mode].length>0;
 $(id+'Send').disabled=!(enabled&&(mode==='inboxfile'||$('printApproval').checked));
}
function paintReceipts(){
 const ul=$('jobReceipts');ul.replaceChildren();
 for(const item of recent.slice().reverse()){
  const li=document.createElement('li');
  const label=document.createElement('span');
  label.textContent=`${item.mode==='printfile'?'🖨️ طباعة':'📥 مراجعة'} — ${item.name} — ${item.status}`;
  li.append(label);ul.append(li);
 }
}
async function refreshJobs(){
 if(!authenticated||!pin.value.trim()){status('افتح جلسة سُهيل وأدخل رمز المكتب لفحص المهام.',true);return;}
 for(const item of recent){
  if(!item.id)continue;
  try{
   const answer=await officeApi(`/office/pc?id=${encodeURIComponent(item.id)}`);
   if(answer.pending)item.status='بعدها قيد المعالجة: '+(answer.state||'بانتظار الجهاز');
   else if(answer.ok===true)item.status=item.mode==='printfile'?
    'وكيل Windows أكّد انتهاء أمر الطباعة؛ تحقق من طابور الطابعة والورق.':
    'وكيل Windows أكّد انتهاء استلام الملف.';
   else item.status='فشل التنفيذ: '+(answer.error||'راجع لابتوب Windows');
  }catch(e){item.status='تعذر فحص الحالة: '+e.message;}
 }
 paintReceipts();
}
function appendFiles(mode,files){
 if(busy)return;
 if(mode==='printfile')$('printApproval').checked=false;
 for(const f of files){
  const problem=fileProblem(f,mode);
  if(problem){status(`${f.name}: ${labels[problem]||problem}`,true);continue;}
  if(queued[mode].length>=20){status('الحد الأقصى 20 ملفاً لكل دفعة.',true);break;}
  queued[mode].push(f);
 }
 render(mode);
}
function wire(id,mode){
 const input=$(id+'Files'),drop=$(id+'Drop');
 input.addEventListener('change',()=>{appendFiles(mode,[...input.files]);input.value='';});
 for(const event of ['dragover','dragenter'])drop.addEventListener(event,e=>{
  e.preventDefault();drop.classList.add('dragging');
 });
 for(const event of ['dragleave','drop'])drop.addEventListener(event,e=>{
  e.preventDefault();drop.classList.remove('dragging');
 });
 drop.addEventListener('drop',e=>appendFiles(mode,[...(e.dataTransfer?.files??[])]));
}
async function officeApi(path,options={}){
 const secret=pin.value.trim();
 if(!secret)throw Error('أدخل رمز المكتب أولاً.');
 const r=await fetch(path,{...options,credentials:'same-origin',cache:'no-store',
   headers:{...options.headers,'X-Office-Pin':secret}});
 let json;try{json=await r.json();}catch{}
 if(!r.ok||json?.ok===false){
  const e=new Error(r.status===401||r.status===403?'رمز المكتب غير صحيح أو الصلاحية مرفوضة.':
    r.status===429?'المحاولات كثيرة؛ جرّب بعد انتهاء الحظر.':
    (json?.error||`تعذر إرسال الطلب (HTTP ${r.status}).`));
  e.status=r.status;throw e;
 }
 return json;
}
async function send(mode){
 if(busy||!authenticated)return;
 if(!pin.value.trim()){status('أدخل رمز المكتب أولاً.',true);pin.focus();return;}
 const files=[...queued[mode]];
 if(!files.length)return;
 if(mode==='printfile'){
  if(!$('printApproval').checked)return;
  const names=files.map(f=>f.name).join('، ').slice(0,600);
  if(!confirm(`تأكيد إرسال ${files.length} ملف للطباعة على طابعة Windows الافتراضية؟\n${names}\n\nهذا أمر طباعة فعلي إذا جهاز التنفيذ متصل.`))return;
 }
 busy=true;render('inboxfile');render('printfile');
 const sent=[];
 try{
  for(const f of files){
   status(`جارٍ رفع ${f.name} (0%)…`);
   try{
    const outcome=await sendOfficeFile(f,mode,officeApi,{onProgress:p=>status(`جارٍ رفع ${f.name} (${p}%)…`)});
    sent.push(f);
    recent.push({id:outcome.jobId,mode,name:f.name,status:outcome.awaitingApproval?'ينتظر الموافقة':'تم تسجيل الطلب في الطابور'});
    paintReceipts();
    status(outcome.awaitingApproval?'تم إنشاء طلب ينتظر موافقة المالك.':
      mode==='inboxfile'?`انرسل ${f.name} لوارد المراجعة. رقم المهمة: ${outcome.jobId||'غير متوفر'}.`:
      `انرسل أمر طباعة ${f.name}. رقم المهمة: ${outcome.jobId||'غير متوفر'}. تحقق من نتيجة الطابعة على Windows.`);
   }catch(e){status(`تعذر إرسال ${f.name}: ${e.message}. افحص حالة المهام قبل إعادة طباعة الملف.`,true);break;}
  }
  queued[mode]=queued[mode].filter(f=>!sent.includes(f));
  if(mode==='printfile')$('printApproval').checked=false;
 }finally{busy=false;render('inboxfile');render('printfile');}
}
wire('inbox','inboxfile');wire('print','printfile');
$('inboxSend').addEventListener('click',()=>void send('inboxfile'));
$('printSend').addEventListener('click',()=>void send('printfile'));
$('printApproval').addEventListener('change',()=>render('printfile'));
$('refreshJobs').addEventListener('click',()=>void refreshJobs());
$('forgetPin').addEventListener('click',()=>{pin.value='';status('تم مسح الرمز من الصفحة.');});
window.addEventListener('pagehide',()=>{pin.value='';});
void sessionCheck();
