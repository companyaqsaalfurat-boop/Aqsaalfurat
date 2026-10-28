import './finish-file.mjs';
import {mountDriveBrowser} from './drive-browser.mjs';
import {fileProblem,sendOfficeFile,MAX_FILE_BYTES} from './file-workflow.mjs';
import {documentProblem,documentFingerprint,makeRoundtripRecord,roundtripComparison,roundtripReceipt} from './document-roundtrip.mjs';
import {studyReference,queueStudy} from './tender-study-flow.mjs';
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
 render('inboxfile');render('printfile');roundtripRender();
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
  label.textContent=`${item.mode==='printfile'?'🖨️ طباعة':item.mode==='tender_study'?'📋 دراسة':'📥 مراجعة'} — ${item.name} — ${item.status}`;
  li.append(label);
  if(item.receipt&&!item.studyQueued){
   const button=document.createElement('button');button.type='button';button.textContent='ادرس المناقصة';
   button.disabled=busy;button.addEventListener('click',async()=>{
    if(busy)return;busy=true;button.disabled=true;
    try{const result=await queueStudy(item.receipt,officeApi);item.studyQueued=true;
     recent.push({id:result.id,mode:'tender_study',name:item.name,status:'بالطابور، افحص الحالة لاحقاً'});
     status('انطلبت الدراسة على اللابتوب. قرار المدير مطلوب قبل بناء أي حزمة.');
    }catch(e){status('تعذر طلب الدراسة: '+e.message,true);}finally{busy=false;paintReceipts();}
   });li.append(button);
  }
  if(item.studyText){const pre=document.createElement('pre');pre.textContent=item.studyText;li.append(pre);}
  ul.append(li);
 }
}
async function refreshJobs(){
 if(!authenticated||!pin.value.trim()){status('افتح جلسة سُهيل وأدخل رمز المكتب لفحص المهام.',true);return;}
 for(const item of recent){
  if(!item.id)continue;
  try{
   const answer=await officeApi(`/office/pc?id=${encodeURIComponent(item.id)}`);
   if(answer.pending)item.status='بعدها قيد المعالجة: '+(answer.state||'بانتظار الجهاز');
   else if(answer.ok===true){
    if(item.mode==='tender_study'){
     item.status=answer.data?.status==='human_review_required'?'الدراسة جاهزة للمراجعة؛ قرار المدير مطلوب.':
      'الملف غير مقروء أو نموذجه غير مدعوم؛ يحتاج مراجعة بشرية.';
     item.studyText=typeof answer.data?.study_text==='string'?answer.data.study_text:'';
    }else if(item.mode==='inboxfile'){
     const ref=studyReference(item.name,answer.data);
     item.receipt=ref?answer.data:null;
     item.status='وكيل Windows أكّد انتهاء استلام الملف.';
    }else item.status='وكيل Windows أكّد انتهاء أمر الطباعة؛ تحقق من طابور الطابعة والورق.';
   }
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

/* External Word/PDF round trip: no secret or office file saved in browser storage. */
const documentState={versions:[],actions:[],epoch:0,calculating:false};
function roundtripStatus(message,error=false){
 const item=$('roundtripStatus');item.textContent=message;item.classList.toggle('bad',error);
}
function currentDocument(){return documentState.versions.at(-1)||null;}
function downloadFile(file){
 const url=URL.createObjectURL(file),a=document.createElement('a');
 a.href=url;a.download=file.name;a.hidden=true;document.body.append(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),60000);
}
function previewPdf(file){
 if(!file||!file.name.toLowerCase().endsWith('.pdf'))return;
 const url=URL.createObjectURL(file),link=document.createElement('a');
 link.href=url;link.target='_blank';link.rel='noopener noreferrer';link.hidden=true;
 document.body.append(link);link.click();link.remove();
 roundtripStatus('انفتح طلب معاينة PDF. إذا جهازك ما يدعمها نزّله وافتحه بتطبيق PDF.');
 setTimeout(()=>URL.revokeObjectURL(url),120000);
}
function roundtripRender(){
 const orig=documentState.versions[0],edited=documentState.versions.at(-1);
 const hasEdited=documentState.versions.length>1,locked=busy||documentState.calculating;
 $('roundtripOriginalName').textContent=orig?`${orig.file.name} — ${(orig.file.size/1048576).toFixed(2)} MB`:'ما اخترت ملف بعد.';
 $('roundtripEditedName').textContent=hasEdited?`${edited.file.name} — نسخة ${edited.record.version}`:'عدّل الملف خارج الموقع، واحفظه، ثم ارفعه هنا.';
 $('roundtripDownloadOriginal').disabled=!orig||locked;
 $('roundtripSaveOriginal').disabled=!orig||locked||!authenticated;
 $('roundtripEdited').disabled=!orig||locked;
 $('roundtripOriginal').disabled=locked;
 $('roundtripDownloadEdited').disabled=!hasEdited||locked;
 $('roundtripPreview').disabled=!hasEdited||locked||edited.record.format!=='pdf';
 $('roundtripSaveEdited').disabled=!hasEdited||locked||!authenticated;
 $('roundtripPrint').disabled=!hasEdited||locked||!authenticated||!$('roundtripApproval').checked;
 $('roundtripReceipt').disabled=!orig||locked;
 const comparison=hasEdited?roundtripComparison(orig.record,edited.record):null;
 $('roundtripCompare').textContent=!comparison?'ماكو نسخة معدّلة للمقارنة.':
  `الأصل: ${orig.record.sha256.slice(0,16)}… | المعدّل: ${edited.record.sha256.slice(0,16)}…\n`+
  (comparison.identical?'النسختان متطابقتان بايتياً.':'الملف المعدّل مختلف عن الأصل من ناحية المحتوى الثنائي.')+
  ` فرق الحجم: ${comparison.sizeDelta>=0?'+':''}${comparison.sizeDelta} بايت.`+
  (comparison.formatChanged?' تنبيه: صيغة الملف تغيرت.':'');
 const ul=$('roundtripVersions');ul.replaceChildren();
 for(const version of documentState.versions){
  const li=document.createElement('li'),span=document.createElement('span'),btn=document.createElement('button');
  span.textContent=`${version.record.version===0?'الأصل':`تعديل ${version.record.version}`} · ${version.record.name} · ${version.record.sha256.slice(0,12)}…`;
  btn.textContent='تنزيل';btn.disabled=locked;btn.addEventListener('click',()=>downloadFile(version.file));
  li.append(span,btn);ul.append(li);
 }
}
async function roundtripAdd(file,isOriginal){
 const problem=documentProblem(file);
 if(problem){
  const labels={UNSUPPORTED_DOCUMENT_TYPE:'الاستوديو يقبل Word وPDF فقط.',FILE_EXCEEDS_150MB:'الملف تجاوز 150 ميغابايت.',EMPTY_FILE:'الملف فارغ.',UNSAFE_FILENAME:'اسم الملف غير آمن.'};
  roundtripStatus(labels[problem]||`رفض الملف: ${problem}`,true);return;
 }
 if(busy||documentState.calculating)return;
 if(!isOriginal&&!documentState.versions.length){roundtripStatus('اختار الأصل أولاً.',true);return;}
 if(isOriginal&&documentState.versions.length&&!confirm('راح تبدأ مستند جديد، والنسخ داخل الصفحة الحالية تختفي. تأكد أنك نزّلت النسخ المهمة أو أرسلتها لوارد الشركة.'))return;
 const epoch=++documentState.epoch;
 documentState.calculating=true;roundtripRender();
 roundtripStatus(`جارٍ حساب بصمة سلامة ${file.name}…`);
 try{
  const digest=await documentFingerprint(file);
  if(epoch!==documentState.epoch)return;
  if(isOriginal){documentState.versions=[];documentState.actions=[];}
  const version=documentState.versions.length;
  documentState.versions.push({file,record:makeRoundtripRecord(file,digest,version)});
  $('roundtripApproval').checked=false;
  roundtripStatus(version===0?'الأصل جاهز للتنزيل والتعديل.':'رجعت النسخة المعدّلة. افتحها وراجعها قبل أمر الطباعة.');
 }catch(e){roundtripStatus(`تعذّر فحص الملف: ${e.message}`,true);}
 finally{documentState.calculating=false;roundtripRender();}
}
async function roundtripTransfer(operation){
 const isOriginal=operation==='original',isPrint=operation==='print';
 const version=isOriginal?documentState.versions[0]:currentDocument();
 if(!version||busy||documentState.calculating||!authenticated)return;
 if(!pin.value.trim()){roundtripStatus('أدخل رمز المكتب أولاً.',true);pin.focus();return;}
 if(isPrint){
  if(documentState.versions.length<2||!$('roundtripApproval').checked)return;
  if(!confirm(`راح ينرسل ملف «${version.file.name}» إلى طابعة Windows بعد موافقتك.\nتأكدت أنه الملف المعدّل الصحيح؟`))return;
 }else if(!confirm(`إرسال ${isOriginal?'الأصل':'المعدّل'} «${version.file.name}» إلى وارد المراجعة على لابتوب Windows، بدون طباعة؟`))return;
 busy=true;render('inboxfile');render('printfile');roundtripRender();
 const mode=isPrint?'printfile':'inboxfile';
 try{
  const result=await sendOfficeFile(version.file,mode,officeApi,{
   onProgress:p=>roundtripStatus(`جارٍ إرسال ${version.file.name}: ${p}%`)
  });
  documentState.actions.push({version:version.record.version,operation:mode,
   jobId:result.jobId,at:new Date().toISOString()});
  recent.push({id:result.jobId,mode,name:version.file.name,
   status:result.awaitingApproval?'ينتظر الموافقة':'تم تسجيل الطلب؛ تحقق من تنفيذه على Windows'});
  paintReceipts();
  roundtripStatus(`تم تسجيل ${isPrint?'طلب الطباعة':'طلب الاستلام'} برقم ${result.jobId||'غير متوفر'}. استلام المهمة ليس إثبات طباعة أو حفظ على القرص.`);
  if(isPrint)$('roundtripApproval').checked=false;
 }catch(e){roundtripStatus(`فشل الإرسال: ${e.message}. افحص المهام على Windows قبل إعادة إرسال الطباعة.`,true);}
 finally{busy=false;render('inboxfile');render('printfile');roundtripRender();}
}
$('roundtripOriginal').addEventListener('change',e=>{
 const file=e.target.files?.[0];e.target.value='';if(file)void roundtripAdd(file,true);
});
$('roundtripEdited').addEventListener('change',e=>{
 const file=e.target.files?.[0];e.target.value='';if(file)void roundtripAdd(file,false);
});
$('roundtripDownloadOriginal').addEventListener('click',()=>{const v=documentState.versions[0];if(v)downloadFile(v.file);});
$('roundtripDownloadEdited').addEventListener('click',()=>{const v=currentDocument();if(documentState.versions.length>1)downloadFile(v.file);});
$('roundtripPreview').addEventListener('click',()=>{if(documentState.versions.length>1)previewPdf(currentDocument().file);});
$('roundtripSaveOriginal').addEventListener('click',()=>void roundtripTransfer('original'));
$('roundtripSaveEdited').addEventListener('click',()=>void roundtripTransfer('edited'));
$('roundtripPrint').addEventListener('click',()=>void roundtripTransfer('print'));
$('roundtripApproval').addEventListener('change',roundtripRender);
$('roundtripReset').addEventListener('click',()=>{
 if(busy||documentState.calculating)return;
 if(documentState.versions.length&&!confirm('بدء مستند جديد؟ احفظ الملفات المهمة أولاً؛ لا يوجد أرشيف سحابي للنسخ في هذه الصفحة.'))return;
 documentState.epoch++;documentState.versions=[];documentState.actions=[];
 $('roundtripApproval').checked=false;roundtripStatus('ابدأ باختيار ملف جديد.');roundtripRender();
});
$('roundtripReceipt').addEventListener('click',()=>{
 if(!documentState.versions.length)return;
 const json=JSON.stringify(roundtripReceipt(documentState.versions,documentState.actions),null,2)+'\n';
 const blob=new Blob([json],{type:'application/json'});
 downloadFile(new File([blob],'SUHAIL_DOCUMENT_REVISIONS.json',{type:'application/json'}));
});
roundtripRender();

// Google Drive files join existing R9 workflows in memory; nothing auto-uploads/prints.
mountDriveBrowser({onImport:async(file,mode)=>{
 if(mode==='original'){
  const previousCount=documentState.versions.length;
  await roundtripAdd(file,true);
  if(!documentState.versions.length||documentState.versions[0]?.file!==file){
   throw new Error('IMPORT_REJECTED_BY_FILE_POLICY');
  }
 }else{
  const oldCount=queued.inboxfile.length;
  appendFiles('inboxfile',[file]);
  if(queued.inboxfile.length===oldCount)throw new Error('IMPORT_REJECTED_BY_FILE_POLICY');
 }
}});
