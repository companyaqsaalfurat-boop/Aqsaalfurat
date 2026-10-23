// Browser is a client of the isolated local service. No cloud endpoints.
const $=id=>document.getElementById(id);
const token=new URLSearchParams(location.hash.replace(/^#/, '')).get('token')||'';
// Retain the local bearer token in the fragment. Native anchor clicks would
// replace '#token=...' with '#review' / '#runs' and break the next page reload.
document.querySelectorAll('.sidebar a[href^="#"]').forEach(link=>{
  link.addEventListener('click',event=>{
    event.preventDefault();
    const section=link.getAttribute('href').slice(1);
    if(section==='review'||section==='runs')document.getElementById(section)?.scrollIntoView();
  });
});
const message={
 'PIPELINE_REFUSED_NEEDS_LOCAL_REVIEW':'محرك المناقصات رفض المعالجة. راجع الملف الأصلي والقالب ومطابقة البنود ثم جرّب من جديد.',
 'MISSING_SOURCE':'ناقص واحد أو أكثر من مستندات source_files.',
 'SOURCE_DIGEST_MISMATCH':'بصمة المستند لا تطابق ملف الإدخال.',
 'INVALID_PRICE_SCHEDULE':'جدول الأسعار لا يخص المناقصة أو الشركة المحددة، أو صيغته غير صحيحة.',
 'REVIEW_ALREADY_RUNNING':'توجد مراجعة قيد التشغيل. انتظر اكتمالها.',
 'LOCAL_TOKEN_REQUIRED':'رمز جلسة الاستوديو المحلي غير موجود أو انتهى. افتح الرابط من نافذة التشغيل.',
 'LOCAL_ORIGIN_REQUIRED':'الطلب مرفوض لأنه ليس من صفحة الاستوديو المحلية.',
 'INVALID_REVIEW_PACKAGE':'راجع ملفات الإدخال والنموذج المختار.',
 'NOT_A_DOCX_TEMPLATE':'القالب ليس ملف DOCX صحيحاً.',
 'SOURCE_BUDGET_EXCEEDED':'حجم المرفقات أكبر من الحد المحلي.',
 'LOCAL_REVIEW_FAILED':'تعذر تشغيل المراجعة محلياً؛ تحقق من تثبيت Python وملحقات المستندات.',
};
let isRunning=false;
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
 const file=$('inputFile').files[0],template=$('templateFile').files[0],prices=$('pricingFile').files[0];
 if(!file||!template)throw new Error('اختر ملف الإدخال وقالب القسم الرابع.');
 if(file.size>3*1024*1024||template.size>5*1024*1024)throw new Error('ملف الإدخال أو القالب أكبر من الحد المسموح.');
 const input=JSON.parse(await file.text());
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
   pricing:prices?JSON.parse(await prices.text()):null};
}
const labels={
 'PART4_PRICE_PROPOSAL_DRAFT.docx':'تنزيل مسودة Word غير معتمدة',
 'SUMMARY_REVIEW_ONLY.json':'نتيجة المراجعة',
 'STAGE2_EVIDENCE.json':'دليل المصادر والبصمات',
 'STAGE2_RECONCILED.json':'مطابقة بنود الكميات',
 'PART4_PRICE_PROPOSAL_AUDIT.json':'تدقيق الأسعار',
 'PROPOSED_PRICING_TEMPLATE_UNAPPROVED.json':'قالب إدخال أسعار مقترحة',
 'FACTORY_HANDOFF_REVIEW_ONLY.json':'تسليم للمراجعة فقط',
 'API_ROUTER_BOUNDARY_DISABLED.json':'حالة الربط الخارجي المعطّل'
};
function render(jobs){
 const root=$('results');root.replaceChildren();$('empty').classList.toggle('hidden',jobs.length>0);
 for(const job of jobs.slice().reverse()){
  const panel=document.createElement('article');panel.className='result';
  const h=document.createElement('h3');safeText(h,'مراجعة '+job.id.slice(0,8));panel.append(h);
  const status=document.createElement('div');status.className='status'+(job.state==='refused'?' fail':'');
  safeText(status,job.state==='completed'?'اكتملت المعالجة المحلية — ليست موافقة رسمية':
    job.state==='refused'?'المراجعة مرفوضة — لم تُنتج مستندات معتمدة':'جارٍ تحليل المصادر…');
  panel.append(status);
  if(job.error){const e=document.createElement('p');safeText(e,message[job.error]||job.error);panel.append(e);}
  if(job.summary){
   const metrics=document.createElement('div');metrics.className='metrics';
   for(const [title,value] of [['المناقصة',job.summary.tender_id],['المنشأة',job.summary.company_id],
     ['البنود المطابقة',`${job.summary.matched_boq_rows}/${job.summary.total_boq_rows}`],
     ['المرفقات',job.summary.source_documents]]){
    const span=document.createElement('span');safeText(span,`${title}: ${value}`);metrics.append(span);
   }
   panel.append(metrics);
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
  const body=await getData(),job=await api('/api/reviews',{method:'POST',
   headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  for(let i=0;i<65;i++){
   await new Promise(resolve=>setTimeout(resolve,1000));
   const current=await api('/api/reviews/'+job.id);
   await refresh();
   if(current.state==='completed'){break;}
   if(current.state==='refused')throw new Error(message[current.error]||current.error||'المعالجة لم تكتمل.');
   if(i===64)throw new Error('المعالجة مستمرة: استخدم تحديث النتائج لمعرفة حالتها.');
  }
 }catch(e){showError(e.message);}finally{
  $('progress').classList.add('hidden');$('runButton').disabled=false;isRunning=false;
 }
});
$('refresh').addEventListener('click',()=>{void refresh();});
void refresh();
