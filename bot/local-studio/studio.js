import {initVaultUi} from './vault-ui.mjs';
import {voiceReadIntent,localStatusSentence} from './voice-readonly.mjs';
// Browser is a client of the isolated local service. No cloud endpoints.
const $=id=>document.getElementById(id);
const token=new URLSearchParams(location.hash.replace(/^#/, '')).get('token')||'';
// Retain the local bearer token in the fragment. Native anchor clicks would
// replace '#token=...' with '#review' / '#runs' and break the next page reload.
document.querySelectorAll('.sidebar a[href^="#"]').forEach(link=>{
  link.addEventListener('click',event=>{
    event.preventDefault();
    const section=link.getAttribute('href').slice(1);
    if(['commands','review','runs','formatter','vault'].includes(section))document.getElementById(section)?.scrollIntoView();
  });
});
const message={
 'PIPELINE_REFUSED_NEEDS_LOCAL_REVIEW':'محرك المناقصات رفض المعالجة. راجع الملف الأصلي والقالب ومطابقة البنود ثم جرّب من جديد.',
 'MISSING_SOURCE':'ناقص واحد أو أكثر من مستندات source_files.',
 'HANDOFF_CONTEXT_MISMATCH':'ملف التسليم لا يطابق الشركة أو رقم المناقصة في INPUT.json، أو تنسيقه غير صالح. لا يمكن متابعة المعالجة.',
 'SOURCE_DIGEST_MISMATCH':'بصمة المستند لا تطابق ملف الإدخال.',
 'INVALID_PRICE_SCHEDULE':'جدول الأسعار لا يخص المناقصة أو الشركة المحددة، أو صيغته غير صحيحة.',
 'REVIEW_ALREADY_RUNNING':'توجد مراجعة قيد التشغيل. انتظر اكتمالها.',
 'LOCAL_TOKEN_REQUIRED':'رمز جلسة الاستوديو المحلي غير موجود أو انتهى. افتح الرابط من نافذة التشغيل.',
 'LOCAL_ORIGIN_REQUIRED':'الطلب مرفوض لأنه ليس من صفحة الاستوديو المحلية.',
 'INVALID_REVIEW_PACKAGE':'راجع ملفات الإدخال والنموذج المختار.',
 'NOT_A_DOCX_TEMPLATE':'القالب ليس ملف DOCX صحيحاً.',
 'SOURCE_BUDGET_EXCEEDED':'حجم المرفقات أكبر من الحد المحلي.',
 'LOCAL_REVIEW_FAILED':'تعذر تشغيل المراجعة محلياً؛ تحقق من تثبيت Python وملحقات المستندات.',
 'REVIEW_CANCELLED':'أُلغيت المراجعة بناءً على طلبك، ولم تُسلّم مسودة.',
 'REVIEW_NOT_CANCELLABLE':'المهمة انتهت أو يجري إيقافها بالفعل.',
 'ARTIFACT_INTEGRITY_FAILED':'ملف الناتج تغيّر بعد إنشائه؛ التحميل محجوب لحمايتك. احذف المراجعة وأعد تشغيلها.',
 'REQUEST_ID_CONFLICT':'معرّف المهمة مستخدم لطلب مختلف. تأكد من المدخلات وأعد فتح الصفحة إذا تريد تبدأ مهمة جديدة.',
 'INVALID_REQUEST_ID':'معرّف المهمة غير صالح.',
 'PIPELINE_TIMEOUT':'تجاوز محرك المراجعة مهلة التنفيذ.',
 'EVIDENCE_RECEIPT_REVIEW_ONLY.json':'إيصال سلامة محلي مع بصمات الملفات' ,
};
let isRunning=false,pendingRequestId=null;
const api=async(path,options={})=>{
 const response=await fetch(path,{...options,headers:{'x-suhail-local-token':token,...options.headers}});
 let result=null;
 if((response.headers.get('content-type')||'').includes('application/json'))result=await response.json();
 if(!response.ok)throw new Error(message[result?.error]||result?.error||`HTTP ${response.status}`);
 return result??response;
};
const showError=t=>{$('error').textContent=t;$('error').classList.toggle('hidden',!t);};
async function asBase64(file){
 const bytes=new Uint8Array(await file.arrayBuffer());
 if(bytes.byteLength>25*1024*1024)throw new Error('حجم المرفق الواحد يتجاوز 25 ميغابايت.');
 let text='';
 for(let i=0;i<bytes.length;i+=8192)text+=String.fromCharCode(...bytes.subarray(i,i+8192));
 return btoa(text);
}
function safeText(element,value){element.textContent=String(value??'');}
async function getData(){
 const file=$('inputFile').files[0],template=$('templateFile').files[0],
  prices=$('pricingFile').files[0],handoffFile=$('handoffFile').files[0];
 if(!file||!template)throw new Error('اختر ملف الإدخال وقالب القسم الرابع.');
 if(file.size>3*1024*1024||template.size>5*1024*1024)throw new Error('ملف الإدخال أو القالب أكبر من الحد المسموح.');
 const input=JSON.parse(await file.text());
 if(handoffFile&&handoffFile.size>12000)throw new Error('ملف التسليم أكبر من الحد المتوقع.');
 const handoff=handoffFile?JSON.parse(await handoffFile.text()):undefined;
 if(handoff&&(handoff.tender?.id!==input.tender?.id||handoff.company_id!==input.company?.id))
  throw new Error('رقم المناقصة أو الشركة في ملف التسليم لا يطابق INPUT.json.');
 const source=Array.from($('sourceFiles').files),references=input.source_files;
 if(!Array.isArray(references)||references.length!==source.length)
  throw new Error('عدد المرفقات ما يطابق source_files داخل INPUT.json.');
 if(source.reduce((n,f)=>n+f.size,0)>27*1024*1024)
  throw new Error('مجموع المرفقات يتجاوز 27 ميغابايت.');
 const uploaded=source.map(f=>f.name);
 for(const doc of references){
  if(!uploaded.includes(doc.path))throw new Error('الملف الناقص: '+doc.path);
 }
 const files=[];
 for(const f of source)files.push({name:f.name,base64:await asBase64(f)});
 return {input,files,template:await asBase64(template),form_type:$('formType').value,
   pricing:prices?JSON.parse(await prices.text()):null,...(handoff?{handoff}:{})};
}
const labels={
 'PART4_PRICE_PROPOSAL_DRAFT.docx':'تنزيل مسودة Word غير معتمدة',
 'SUMMARY_REVIEW_ONLY.json':'نتيجة المراجعة',
 'STAGE2_EVIDENCE.json':'دليل المصادر والبصمات',
 'STAGE2_RECONCILED.json':'مطابقة بنود الكميات',
 'PART4_PRICE_PROPOSAL_AUDIT.json':'تدقيق الأسعار',
 'PROPOSED_PRICING_TEMPLATE_UNAPPROVED.json':'قالب إدخال أسعار مقترحة',
 'FACTORY_HANDOFF_REVIEW_ONLY.json':'تسليم للمراجعة فقط',
 'API_ROUTER_BOUNDARY_DISABLED.json':'حالة الربط الخارجي المعطّل',
 'EVIDENCE_RECEIPT_REVIEW_ONLY.json':'إيصال محلي لبصمات المصدر والمخرجات',
 'TENDER_REQUIREMENTS_REVIEW_ONLY.json':'R18 — الشروط المحتملة مع صفحة أو فقرة المصدر',
 'TENDER_INDEPENDENT_AUDIT_REVIEW_ONLY.json':'R18 — تقرير المدقق المستقل ونواقص المراجعة'
};
function render(jobs){
 const root=$('results');root.replaceChildren();$('empty').classList.toggle('hidden',jobs.length>0);
 for(const job of jobs.slice().reverse()){
  const panel=document.createElement('article');panel.className='result';
  const h=document.createElement('h3');safeText(h,'مراجعة '+job.id.slice(0,8));panel.append(h);
  const status=document.createElement('div');status.className='status'+(job.state==='refused'?' fail':'');
  safeText(status,job.state==='cancelled'?'أُلغيت المراجعة — لا توجد مخرجات قابلة للتسليم':
    job.state==='cancelling'?'جارٍ إيقاف العمليات المحلية…':job.state==='completed'?'اكتملت المعالجة المحلية — ليست موافقة رسمية':
    job.state==='refused'?'المراجعة مرفوضة — لم تُنتج مستندات معتمدة':'جارٍ تحليل المصادر…');
  panel.append(status);
  const phaseNames={waiting:'بانتظار بدء المراجعة',preparing_inputs:'حفظ الملفات محلياً',
   running_offline_pipeline:'المحرك يفحص ويولّد المخرجات',verifying_artifacts:'فحص سلامة المخرجات',
   stopping_pipeline:'إيقاف المحرك',stopped_by_user:'أُلغيت دون تسليم',review_failed:'فشلت المراجعة',
   review_ready:'الملفات جاهزة للمراجعة البشرية'};
  const phase=document.createElement('p');phase.className='phase';
  safeText(phase,phaseNames[job.phase]||job.phase||'');panel.append(phase);
  if(job.events?.length){
   const history=document.createElement('details');history.className='history';
   const head=document.createElement('summary');safeText(head,'سجل مراحل التنفيذ ('+job.events.length+')');history.append(head);
   const timeline=document.createElement('ol');
   for(const step of job.events){
    const row=document.createElement('li');
    const time=new Date(step.at).toLocaleTimeString('ar-IQ');
    safeText(row,time+' — '+(phaseNames[step.phase]||step.phase));
    timeline.append(row);
   }
   history.append(timeline);panel.append(history);
  }
  if(job.error){const e=document.createElement('p');safeText(e,message[job.error]||job.error);panel.append(e);}
  if(job.summary){
   const metrics=document.createElement('div');metrics.className='metrics';
   for(const [title,value] of [['المناقصة',job.summary.tender_id],['المنشأة',job.summary.company_id],
     ['البنود المطابقة',`${job.summary.matched_boq_rows}/${job.summary.total_boq_rows}`],
     ['المرفقات',job.summary.source_documents]]){
    const span=document.createElement('span');safeText(span,`${title}: ${value}`);metrics.append(span);
   }
   panel.append(metrics);
   if(job.summary.requirements_review){
    const r=job.summary.requirements_review;
    const tenderGate=document.createElement('div');
    tenderGate.className='preflight-warning';
    tenderGate.setAttribute('role','status');
    safeText(tenderGate,`R18 — فحص الشروط: ${r.possible_clauses} مقطعاً محتملاً · ${r.topics_not_observed} محوراً لم يظهر بنص مقروء · ${r.source_warnings} تحذيراً من المصدر · ${r.blocking_links} خللاً يحتاج مراجعة بربط المستندات. النتيجة: للمراجعة البشرية فقط، ولا تثبت أهلية الشركة. نزّل تقرير الشروط وتقرير المدقق أدناه.`);
    panel.append(tenderGate);
   }
   const msg=document.createElement('p');
   safeText(msg,job.summary.result==='word_draft_created_requires_human_review'?
     'أُنتجت مسودة Word قابلة للتنزيل. الأسعار غير معتمدة ولا توجد إجراءات طباعة أو إرسال.':
     'المصادر غير كافية أو غير متطابقة. لم تُنتج مسودة Word، راجع تقرير النواقص.');
   panel.append(msg);
   const issues=[...(job.summary.missing_inputs||[]),...(job.summary.issues||[])];
   if(issues.length){const p=document.createElement('p');
     safeText(p,'نواقص/تنبيهات (راجع ملفات JSON للتفاصيل): '+JSON.stringify(issues).slice(0,1200));panel.append(p);}
  }
  const actions=document.createElement('div');actions.className='downloads';
  if(job.state==='running'||job.state==='queued'){
   const cancel=document.createElement('button');cancel.type='button';cancel.className='danger';
   safeText(cancel,'إلغاء المراجعة الجارية');
   cancel.addEventListener('click',async()=>{
    if(!confirm('إيقاف المهمة الحالية؟ لا يمكن استرجاع المعالجة الملغاة.'))return;
    cancel.disabled=true;
    try{await api('/api/reviews/'+job.id+'/cancel',{method:'POST'});await refresh();}
    catch(e){showError(e.message);cancel.disabled=false;}
   });
   actions.append(cancel);
  }
  if(job.state==='cancelling'){
   const stopping=document.createElement('span');safeText(stopping,'جارٍ إيقاف العمليات…');actions.append(stopping);
  }
  if(job.state==='completed'&&job.files?.includes('PART4_PRICE_PROPOSAL_DRAFT.docx')){
   const direct=document.createElement('button');direct.type='button';direct.className='primary';
   safeText(direct,'✦ نسّق مسودة المناقصة الآن — بدون إعادة رفع');
   direct.addEventListener('click',async()=>{
    direct.disabled=true;showError('');
    document.getElementById('formatter')?.scrollIntoView({behavior:'smooth'});
    formatMessage('جارٍ فحص سلامة المسودة وتنسيقها محلياً…');
    try{
     const result=await api('/api/reviews/'+job.id+'/format',{
      method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({recipe_id:$('draftRecipe').value})});
     showFormatResult(result,'docx');
    }catch(error){
     formatMessage(formatHints[String(error.message)]||error.message,true);
    }finally{direct.disabled=false;}
   });
   actions.append(direct);
  }
  if(job.state==='completed'){
   const verify=document.createElement('button');verify.type='button';
   safeText(verify,'فحص سلامة الملفات الآن');
   verify.addEventListener('click',async()=>{
    try{
     const r=await api('/api/reviews/'+job.id+'/verify');
     if(r.verified)alert(`✓ ${r.checked} ملفات سليمة محلياً. هذا ليس إثباتاً لأصالة المصدر.`);
     else showError('تم رصد تغيير في ملفات الناتج: '+r.altered.join('، '));
    }catch(e){showError(e.message);}
   });
   actions.append(verify);
  }
  if(job.state==='completed'){
   const manifest=document.createElement('button');manifest.type='button';
   safeText(manifest,'تنزيل سجل المهمة للمراجعة (بدون مرفقات)');
   manifest.addEventListener('click',async()=>{
    try{
     const result=await api('/api/reviews/'+job.id+'/manifest');
     const blob=new Blob([JSON.stringify(result,null,2)+'\n'],{type:'application/json'});
     const url=URL.createObjectURL(blob),link=document.createElement('a');
     link.href=url;link.download='SUHAIL_REVIEW_WORKFLOW_MANIFEST.json';
     document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
    }catch(e){showError(e.message);}
   });
   actions.append(manifest);
  }
  for(const filename of job.files||[]){
   if(!labels[filename]&&filename!=='STAGE1_REVIEW.json')continue;
   const button=document.createElement('button');button.type='button';button.className=filename.endsWith('.docx')?'primary':'';
   safeText(button,labels[filename]||filename);
   button.addEventListener('click',async()=>{
    try{
     const res=await api('/api/reviews/'+job.id+'/files/'+filename);
     const blob=await res.blob(),url=URL.createObjectURL(blob),link=document.createElement('a');
     link.href=url;link.download=filename;document.body.append(link);link.click();link.remove();
     setTimeout(()=>URL.revokeObjectURL(url),30000);
    }catch(e){showError(e.message);}
   });actions.append(button);
  }
  if(job.state!=='running'&&job.state!=='queued'){
   const del=document.createElement('button');del.type='button';safeText(del,'حذف المراجعة وملفاتها المحلية');
   del.addEventListener('click',async()=>{
    if(!confirm('حذف بيانات هذه المراجعة من مجلد الاستوديو المحلي؟'))return;
    try{await api('/api/reviews/'+job.id,{method:'DELETE'});await refresh();}catch(e){showError(e.message);}
   });actions.append(del);
  }
  panel.append(actions);root.append(panel);
 }
}
async function checkOfficeReadiness(){
 const area=$('officeReadiness');
 area.textContent='دا أفحص أدوات Word والمناقصات المحلية…';
 try{
  const p=await api('/api/office/preflight');
  const flags=[p.review_ready?'✓ محرك المناقصات: مكتباته متوفرة':'✕ محرك المناقصات: ناقصة مكتبات',
   p.formatter_ready?'✓ تنسيق Word: متوفر':'✕ تنسيق Word: غير جاهز',
   p.pdf_preview_available?'✓ تحويل Word إلى PDF: متوفر':'! تحويل PDF غير متوفر؛ استعمل Word'];
  area.textContent=flags.join(' | ')+ ' — الطابعة والمصادر الحقيقية تحتاج فحصاً منفصلاً.';
  area.className=p.review_ready&&p.formatter_ready?'preflight-good':'preflight-warning';
 }catch(e){
  area.textContent='تعذر فحص أدوات اللابتوب: '+e.message;
  area.className='preflight-warning';
 }
}
$('checkOffice').addEventListener('click',checkOfficeReadiness);
async function refresh(){
 if(!token){$('connection').textContent='الرابط يحتاج رمز جلسة محلية';$('connection').className='pill bad';return;}
 try{
  const listing=await api('/api/reviews');
  const detailed=await Promise.all(listing.items.map(j=>api('/api/reviews/'+j.id)));
  render(detailed);$('connection').textContent='● استوديو محلي متصل';$('connection').className='pill';
 }catch(e){$('connection').textContent='تعذر الاتصال بالاستوديو';$('connection').className='pill bad';showError(e.message);}
}
$('reviewForm').addEventListener('submit',async e=>{
 e.preventDefault();if(isRunning)return;isRunning=true;$('runButton').disabled=true;showError('');
 $('progress').classList.remove('hidden');$('progressText').textContent='جارٍ رفع الملفات إلى الخادم المحلي وتشغيل التدقيق…';
 try{
  const body=await getData();
  // Preserve this key if the network fails before we receive an acknowledgement.
  pendingRequestId ||= crypto.randomUUID();
  const job=await api('/api/reviews',{method:'POST',
   headers:{'Content-Type':'application/json','x-suhail-request-id':pendingRequestId},
   body:JSON.stringify(body)});
  pendingRequestId=null;
  for(let i=0;i<65;i++){
   await new Promise(resolve=>setTimeout(resolve,1000));
   const current=await api('/api/reviews/'+job.id);
   await refresh();
   if(current.state==='completed'){break;}
   if(current.state==='refused'||current.state==='cancelled')throw new Error(message[current.error]||current.error||'المعالجة لم تكتمل.');
   if(i===64)throw new Error('المعالجة مستمرة: استخدم تحديث النتائج لمعرفة حالتها.');
  }
 }catch(e){showError(e.message);}finally{
  $('progress').classList.add('hidden');$('runButton').disabled=false;isRunning=false;
 }
});
$('refresh').addEventListener('click',()=>{void refresh();});
void refresh();

// Optional, user-activated voice recognition for read-only status questions.
// Browser recognition may use a vendor service; never promise offline speech processing.
const voiceButton=$('voiceStatus'),voiceMessage=$('voiceStatusText');
const Recognition=globalThis.SpeechRecognition||globalThis.webkitSpeechRecognition;
if(!Recognition){
 voiceButton.disabled=true;
 safeText(voiceMessage,'المتصفح ما يدعم التعرف الصوتي. زر تحديث النتائج والواجهة النصية يشتغلن بدون صوت.');
}else{
 let activeRecognizer=null;
 voiceButton.addEventListener('click',()=>{
  if(activeRecognizer){activeRecognizer.stop();return;}
  const recognizer=new Recognition();
  activeRecognizer=recognizer;
  recognizer.lang='ar-IQ';recognizer.interimResults=false;recognizer.continuous=false;
  voiceButton.textContent='إيقاف الاستماع';
  safeText(voiceMessage,'أسمع سؤالك عن حالة المراجعة أو النتائج…');
  recognizer.onresult=async event=>{
   const text=event.results?.[0]?.[0]?.transcript??'';
   const intent=voiceReadIntent(text);
   try{
    if(intent==='status'){
     const listing=await api('/api/reviews');
     safeText(voiceMessage,'سمعت: '+text+' — '+localStatusSentence(listing.items));
    }else if(intent==='results'){
     await refresh();
     safeText(voiceMessage,'سمعت: '+text+' — حدثت النتائج أدناه. تگدر تراجع الملفات بنفسك.');
    }else if(intent==='unsafe'){
     safeText(voiceMessage,'سمعت: '+text+' — الأوامر التنفيذية ما تتنفذ بالصوت هنا. استخدم زر الموافقة اليدوي المناسب.');
    }else{
     safeText(voiceMessage,'سمعت: '+text+' — اگدر أجاوب عن حالة المراجعة أو أحدث النتائج فقط.');
    }
   }catch(e){safeText(voiceMessage,'تعذر قراءة الحالة: '+e.message);}
  };
  recognizer.onerror=e=>safeText(voiceMessage,'التعرف الصوتي تعطل أو الإذن مرفوض: '+(e.error||'غير معروف')+'. استخدم الواجهة النصية.');
  recognizer.onend=()=>{activeRecognizer=null;voiceButton.textContent='اسأل عن حالة المراجعة بالصوت';};
  try{recognizer.start();}
  catch{activeRecognizer=null;voiceButton.textContent='اسأل عن حالة المراجعة بالصوت';safeText(voiceMessage,'تعذر تشغيل الميكروفون. استخدم الواجهة النصية.');}
 });
}


// R11 — local one-click document typography. No AI provider requests.
const formatHints={
 INVALID_FORMAT_REQUEST:'إعدادات التنسيق غير صالحة.',
 INVALID_DOCUMENT_SIGNATURE:'الملف مو PDF أو Word حقيقي.',
 PDF_SCANNED_OR_NO_TEXT:'هذا PDF مصوّر أو ما يحتوي نصاً كافياً. احتفظ بالأصل واستخدم Word الأصلي، أو اطلب معالجة OCR منفصلة.',
 PDF_WITH_IMAGES_NEEDS_ORIGINAL_DOCX:'هذا PDF يحتوي صوراً؛ التحويل المبسط ممكن يفقدهن. استخدم Word الأصلي حتى نحافظ على الصور.',
 PDF_LAYOUT_UNSUPPORTED:'تخطيط PDF معقد. ما راح نعيد بناءه بشكل ممكن يضيّع التفاصيل. استخدم Word الأصلي.',
 PDF_ENCRYPTED_OR_TOO_MANY_PAGES:'الـPDF مشفّر أو أكثر من 40 صفحة، أو غير صالح.',
 PDF_INTERACTIVE_ANNOTATED_UNSUPPORTED:'هذا PDF يحتوي توقيعاً أو تعليقات أو روابط تفاعلية، والتكبير قد يلغيها؛ استخدم الأصل.',
 PDF_WITH_ATTACHMENTS_UNSUPPORTED:'هذا PDF يحتوي مرفقات داخلية. ما راح نغيّره حتى لا تضيع المرفقات.',
 DOCX_ARCHIVE_TOO_LARGE:'ملف Word مضغوط بصورة غير طبيعية؛ تم رفضه حمايةً لجهازك.',
 INVALID_DOCX:'تعذّر فتح ملف Word. تأكد أنه DOCX صالح.',
 FILE_TOO_LARGE:'الملف أكبر من 8MB.',
 LIBREOFFICE_NOT_INSTALLED_PDF_UNAVAILABLE:'الـPDF مو متوفر لأن LibreOffice مو مثبت. تگدر تنزل Word وتفتحه ببرنامجك وتحفظه PDF.',
 DOCUMENT_FORMAT_BUSY:'عملية تنسيق ثانية شغّالة. جرّب بعد اكتمالها.',
 DOCUMENT_FORMAT_FAILED:'فشل التنسيق المحلي. ما تغير ملفك الأصلي.'
};
const formatForm=$('formatForm');
let formatResults=[];
const formatMessage=(text,isError=false)=>{
 const area=$('formatError');
 area.textContent=isError?text:'';
 area.classList.toggle('hidden',!isError);
 $('formatStatus').textContent=isError?'':text;
 $('formatStatus').classList.toggle('hidden',isError||!text);
};
function downloadFormatted(file){
 const bytes=Uint8Array.from(atob(file.base64),c=>c.charCodeAt(0));
 const type=file.name.endsWith('.pdf')?'application/pdf':
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
 const url=URL.createObjectURL(new Blob([bytes],{type}));
 const a=document.createElement('a');a.href=url;a.download=file.name;
 document.body.append(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function showFormatResult(result,sourceType){
 $('formatResults').replaceChildren();
 formatResults=result.files||[];
 formatMessage('');
  const heading=document.createElement('p');
  heading.textContent=sourceType==='pdf'
   ?`تم تكبير محتوى ${result.counts?.pages_enlarged||0} صفحة مع الحفاظ على تخطيطها، بدون AI.`
   :`تم تنسيق ${result.counts?.paragraphs_formatted||0} فقرة وإضافة ${result.counts?.line_breaks_added||0} فاصل سطر، بدون AI.`;
  $('formatResults').append(heading);
  for(const item of formatResults){
   const download=document.createElement('button');download.type='button';
   download.textContent=item.name.endsWith('.pdf')?'تنزيل PDF للمعاينة':'تنزيل Word للتعديل';
   download.addEventListener('click',()=>downloadFormatted(item));
   $('formatResults').append(download);
   if(item.name.endsWith('.docx')){
    const save=document.createElement('button');save.type='button';
    save.textContent='احفظ Word في سجل المراجعة';
    save.addEventListener('click',async()=>{
     save.disabled=true;vaultUI.status('جارٍ حفظ Word المنسّق…');
     try{
      const saved=await api('/api/office/vault',{method:'POST',
       headers:{'content-type':'application/json'},
       body:JSON.stringify({name:item.name,base64:item.base64,source:'formatted'})});
      await vaultUI.refresh(saved.id);
      $('vault').scrollIntoView({behavior:'smooth'});
      vaultUI.status('✓ انحفظ Word. نزّله، عدّله، وارفع النسخة الجديدة بنفس السجل.');
     }catch(e){vaultUI.status(e.message,true);}finally{save.disabled=false;}
    });
    $('formatResults').append(save);
   }
  }
  if(result.warnings?.length){
   const warning=document.createElement('p');warning.className='format-warning';
   warning.textContent=result.warnings.map(x=>({
    PDF_VISUAL_ENLARGEMENT_ONLY_FONTS_UNCHANGED:'في PDF تم تكبير الصفحة بصرياً فقط؛ لم يتغير نوع الخط أو فواصل النص.', 
    PDF_ALREADY_FILLS_PAGE:'الصفحة الأصلية مملوءة بالمحتوى؛ قد تكون الزيادة بسيطة.', 
    COMPLEX_RUN_COLON_SKIPPED:'تم تجنب تعديل نص داخل عنصر Word معقّد حفاظاً على الصور والحقول.',
    PDF_REFLOWED_LAYOUT_MAY_DIFFER:'تحذير: PDF أعيد بناؤه وقد تختلف صفحاته، افحص الناتج قبل الاستخدام.', 
    PDF_SOURCE_LAYOUT_NOT_PRESERVED:'صور أو تخطيط PDF الأصلي ما يُضمن الحفاظ عليه.',
    LIBREOFFICE_NOT_INSTALLED_PDF_UNAVAILABLE:'تحتاج LibreOffice حتى يطلع PDF؛ Word متاح للتنزيل.',
    PDF_CONVERSION_FAILED:'تحويل PDF تعذر؛ استخدم ملف Word الناتج.',
    SPLIT_STYLE_RUN_COLON_SKIPPED:'بعض علامات :- موزعة عبر تنسيقات مختلفة، وتم تجاوزها دون تغيير النص.'
   })[x]||x).join(' ');
   $('formatResults').append(warning);
  }
}
formatForm.addEventListener('submit',async event=>{
 event.preventDefault();
 const file=$('formatSource').files[0],button=$('formatButton');
 if(!file)return;
 $('formatResults').replaceChildren();
 formatResults=[];
 if(file.size>8*1024*1024 || !/\.(pdf|docx)$/i.test(file.name)){
  formatMessage('اختر Word أو PDF صحيح بحجم أقل من 8MB.',true);return;
 }
 button.disabled=true;formatMessage('جارٍ تنسيق المستند على جهازك…');
 try{
  const settings={font:$('formatFont').value,size:Number($('formatSize').value),
   spacing:Number($('formatSpacing').value),break_colon:$('formatBreak').checked};
  const result=await api('/api/documents/format',{method:'POST',
   headers:{'content-type':'application/json'},
   body:JSON.stringify({name:file.name,base64:await asBase64(file),settings})});
  showFormatResult(result,/\.pdf$/i.test(file.name)?'pdf':'docx');
 }catch(error){
  const code=String(error.message||'DOCUMENT_FORMAT_FAILED');
  formatMessage(formatHints[code]||code,true);
 }finally{button.disabled=false;}
});

$('formatSource').addEventListener('change',()=>{
 const pdf=/\.pdf$/i.test($('formatSource').files[0]?.name||'');
 for(const id of ['formatFont','formatSize','formatSpacing','formatBreak']){
  $(id).disabled=pdf;
 }
});

// Only style preferences are stored, never document contents, filenames or API keys.
const styleStorageKey='suhail_document_typography_prefs_v1';
try {
 const settings=JSON.parse(localStorage.getItem(styleStorageKey)||'null');
 if(settings&&['Arial','Tahoma','Traditional Arabic','Amiri','Noto Naskh Arabic','DejaVu Sans'].includes(settings.font) &&
    [16,18,20,22].includes(settings.size) && [1.2,1.35,1.6].includes(settings.spacing)){
  $('formatFont').value=settings.font;
  $('formatSize').value=String(settings.size);
  $('formatSpacing').value=String(settings.spacing);
  $('formatBreak').checked=settings.break_colon===true;
  $('formatPresetNote').textContent='تم استرجاع التنسيق المفضل المحفوظ على هذا الجهاز.';
 }
}catch{}
$('saveFormatPreset').addEventListener('click',()=>{
 const prefs={font:$('formatFont').value,size:Number($('formatSize').value),
  spacing:Number($('formatSpacing').value),break_colon:$('formatBreak').checked};
 try{
  localStorage.setItem(styleStorageKey,JSON.stringify(prefs));
  $('formatPresetNote').textContent='✓ تم حفظ التنسيق. راح يرجع تلقائياً بالمرة الجاية — بدون AI.';
 }catch{
  $('formatPresetNote').textContent='تعذر حفظ الإعدادات في هذا المتصفح؛ تظل العملية الحالية شغالة.';
 }
});

// R16 command planner: words are not authority. Only confirmed structured fields
// are passed to the local, deterministic document factory.
let activeCommandPlan=null,activeCommandRequestId=null;
const commandErrorCode={
 COMMAND_TEXT_INVALID:'اكتب طلباً واضحاً بين 5 و1500 حرف.',
 COMMAND_PLAN_EXPIRED:'انتهت صلاحية خطة التنفيذ. حلل الطلب من جديد.',
 COMMAND_FIELDS_REQUIRED:'راجِع جميع حقول الكتاب قبل الإنشاء.',
 LETTER_FIELDS_REQUIRED:'يلزم اسم جهة وموضوع ونص كتاب واضح.',
 COMMAND_ALREADY_RUNNING:'مهمة أخرى قيد التنفيذ، انتظر حتى تكتمل.',
 COMMAND_REQUEST_CONFLICT:'تغيرت حقول المهمة بعد إرسالها. حلل الطلب من جديد.',
 COMMAND_WORD_GENERATION_FAILED:'تعذر إنشاء Word محلياً. افحص Python ومكتبة python-docx.',
 COMMAND_ARTIFACT_CHANGED:'ملف المسودة تغير على القرص؛ التنزيل محجوب.',
 COMMAND_CONFIRMATION_REQUIRED:'تحتاج تأكيد صريح لإنشاء مسودة المراجعة.',
 COMMAND_NOT_EXECUTABLE:'الطلب الحالي يحتاج مصادر/توضيح؛ لا يمكن تنفيذه ككتاب.'
};
const commandMessage=(text,isError=false)=>{
 $('commandMessage').textContent=text;
 $('commandMessage').className=isError?'error':'hint';
};
const commandFailure=e=>commandMessage(commandErrorCode[e.message]||e.message,true);
async function refreshCommands(){
 try{
  const data=await api('/api/commands/jobs');
  const container=$('commandJobs');
  container.replaceChildren();
  for(const job of data.items.slice().reverse()){
   const box=document.createElement('article');box.className='result';
   const label=document.createElement('strong');
   label.textContent='مسودة كتاب '+job.id.slice(0,8)+' — '+({
     queued:'بالانتظار',running:'جاري إنشاء Word',completed:'جاهزة للمراجعة',
     refused:'تعذر الإنشاء'})[job.state];
   box.append(label);
   if(job.state==='refused'){
    const p=document.createElement('p');
    p.textContent=commandErrorCode[job.error]||job.error||'خطأ غير معروف';box.append(p);
   }
   if(job.state==='completed'){
    const buttons=document.createElement('div');buttons.className='downloads';
    const download=document.createElement('button');download.type='button';download.textContent='تنزيل Word للتعديل';
    download.addEventListener('click',async()=>{
     download.disabled=true;
     try{
      const resp=await api('/api/commands/jobs/'+job.id+'/word');
      const url=URL.createObjectURL(await resp.blob());
      const a=document.createElement('a');a.href=url;a.download='LETTER_DRAFT_REVIEW_ONLY.docx';
      document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
     }catch(e){commandFailure(e);}finally{download.disabled=false;}
    });
    const format=document.createElement('button');format.type='button';format.textContent='نسّق Word وPDF إذا متوفر';
    format.addEventListener('click',async()=>{
     format.disabled=true;commandMessage('جارٍ تجهيز ملف Word وPDF محلياً…');
     try{
      const result=await api('/api/commands/jobs/'+job.id+'/format',{
       method:'POST',headers:{'content-type':'application/json'},
       body:JSON.stringify({recipe_id:'aqsa-letter-preserve-v1'})});
      showFormatResult(result,'docx');
      $('formatter').scrollIntoView({behavior:'smooth'});
      commandMessage('اكتمل التنسيق. نزل النسخة من قسم Word / PDF وراجعها قبل الاستخدام.');
     }catch(e){commandFailure(e);}finally{format.disabled=false;}
    });
    const save=document.createElement('button');save.type='button';
    save.textContent='احفظ الأصل في سجل النسخ';
    save.addEventListener('click',async()=>{
     save.disabled=true;commandMessage('جارٍ حفظ المسودة الأصلية…');
     try{
      const saved=await api('/api/office/vault',{method:'POST',
       headers:{'content-type':'application/json'},body:JSON.stringify({command_id:job.id})});
      await vaultUI.refresh(saved.id);
      $('vault').scrollIntoView({behavior:'smooth'});
      commandMessage('انحفظ الأصل. تعديل Word القادم ينحفظ كنسخة جديدة، مو فوق الأصل.');
     }catch(e){commandFailure(e);}finally{save.disabled=false;}
    });
    buttons.append(download,format,save);box.append(buttons);
   }
   container.append(box);
  }
 }catch(e){commandFailure(e);}
}
$('commandPlanForm').addEventListener('submit',async event=>{
 event.preventDefault();
 const button=$('commandPlanButton');button.disabled=true;
 activeCommandPlan=null;activeCommandRequestId=null;
 $('commandFields').classList.add('hidden');
 commandMessage('جارٍ تحليل الطلب محلياً…');
 try{
  const result=await api('/api/commands/plan',{
   method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify({prompt:$('commandPrompt').value})});
  activeCommandPlan=result;
  if(result.intent==='official_letter_draft'){
   $('commandFields').classList.remove('hidden');
   $('commandRecipient').value=result.fields.recipient||'';
   $('commandSubject').value=result.fields.subject||'';
   $('commandBody').value=result.fields.body||'';
   $('commandConsent').checked=false;
   $('commandPlanDescription').textContent=result.missing.length?
    'البيانات الناقصة: '+result.missing.join('، '):
    'عرفت نوع المهمة. راجع الحقول قبل تأكيد إنشاء المسودة.';
   commandMessage('خطة: كتاب رسمي للمراجعة. لن يبدأ الإنشاء إلا بموافقتك.');
  }else if(result.intent==='tender_review'){
   commandMessage('هذه مهمة دراسة مناقصة، مو إنشاء كتاب. ارفع INPUT.json والمصادر والقالب في قسم المناقصات تحت. لا توجد موافقة تلقائية على الدخول.');
   document.getElementById('review').scrollIntoView({behavior:'smooth'});
  }else commandMessage('الطلب يحتاج توضيح: '+result.missing.join('، '),true);
 }catch(e){commandFailure(e);}finally{button.disabled=false;}
});
$('commandExecuteForm').addEventListener('submit',async event=>{
 event.preventDefault();
 if(activeCommandPlan?.intent!=='official_letter_draft')return;
 const button=$('commandExecuteButton');button.disabled=true;
 const fields={recipient:$('commandRecipient').value,subject:$('commandSubject').value,body:$('commandBody').value};
 if(!activeCommandRequestId)activeCommandRequestId=crypto.randomUUID();
 try{
  const job=await api('/api/commands/execute',{
   method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify({plan_id:activeCommandPlan.plan_id,
    request_id:activeCommandRequestId,confirmation:'CREATE_REVIEW_DRAFT_ONLY',fields})});
  commandMessage('بدأ إنشاء المسودة محلياً. ماكو طباعة أو إرسال.');
  for(let i=0;i<100;i++){
   const current=await api('/api/commands/jobs/'+job.id);
   if(['completed','refused'].includes(current.state)){
    await refreshCommands();
    commandMessage(current.state==='completed'?
      '✓ اننشأت مسودة Word محلية. نزّلها وراجع النص ثم نسّقها للـPDF.':
      commandErrorCode[current.error]||current.error,current.state==='refused');
    break;
   }
   await new Promise(done=>setTimeout(done,200));
  }
 }catch(e){commandFailure(e);}
 finally{button.disabled=false;}
});
void refreshCommands();

const vaultUI=initVaultUi({api,$,asBase64});
