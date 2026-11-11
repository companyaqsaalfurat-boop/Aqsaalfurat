import {hasCap} from './caps.mjs';
// «ادرس مناقصة»: الـ PDF يروح لـ laptop_command على لابتوب حارث (target=factory، op=tender_study)،
// ومحرك المصنع (tender_engine.study) يرجّع دراسة للمراجعة. ما يبني ولا يطبع ولا يقرر.
const $=id=>document.getElementById(id);
const MAX=11*1024*1024;
let authenticated=false,busy=false,lastText='',currentCondensed=null;
const say=(msg,bad=false)=>{$('status').textContent=msg;$('status').classList.toggle('bad',bad);};
const wait=ms=>new Promise(r=>setTimeout(r,ms));

async function sessionCheck(){
 try{
  const r=await fetch('/api/aqsa/v1/session',{credentials:'same-origin',cache:'no-store'});
  const d=r.ok?await r.json():null;
  if(!hasCap(d,'op.tenders.study'))throw Error('SESSION_REQUIRED');
  authenticated=true;$('sessionNotice').textContent='✓ جلسة موثقة. الدراسة تحتاج رمز المكتب أيضاً.';
 }catch{
  $('sessionNotice').textContent='دراسة المناقصات لحارث بس: سجّل دخول سُهيل أول.';
 }
}
async function api(path,options={}){
 const pin=$('officePin').value.trim();
 if(!pin)throw Error('أدخل رمز المكتب أولاً.');
 const r=await fetch(path,{...options,credentials:'same-origin',cache:'no-store',headers:{...options.headers,'X-Office-Pin':pin}});
 let json;try{json=await r.json();}catch{}
 if(!r.ok||json?.ok===false)throw Error(r.status===401||r.status===403?'رمز المكتب غير صحيح أو الصلاحية مرفوضة.':(json?.error||`تعذر الطلب (HTTP ${r.status}).`));
 return json;
}
function toB64(buf){
 const u=new Uint8Array(buf);let bin='';
 for(let i=0;i<u.length;i+=0x8000)bin+=String.fromCharCode.apply(null,u.subarray(i,i+0x8000));
 return btoa(bin);
}
function show(data){
 $('resultCard').hidden=false;
 const supported=data.status==='human_review_required';
 $('resultMeta').textContent=(supported?`نموذج معروف (${data.recipe_id})`:'نموذج غير معروف أو PDF غير مقروء؛ يحتاج دراسة Claude')+` · ${data.source?.name||''}`;
 lastText=typeof data.study_text==='string'?data.study_text:'';
 $('studyText').textContent=lastText||'ماكو نص دراسة.';
 $('missingList').replaceChildren(...(data.missing_information||[]).map(m=>{const li=document.createElement('li');li.textContent='• '+m;return li;}));
}
function selectedPdf(){
 if(!authenticated)throw Error('سجّل دخول سُهيل أول.');
 const file=$('pdfFile').files?.[0];
 if(!file||!file.name.toLowerCase().endsWith('.pdf')||file.size>MAX)throw Error('اختار PDF حجمه لحد 11 ميغا.');
 return file;
}
async function factoryJob(op,file,args={}){
 const sent=await api('/office/pc',{method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({target:'factory',op,args:{name:file.name.slice(0,160),b64:toB64(await file.arrayBuffer()),...args}})});
 if(!sent.id)throw Error('ما انسجل الطلب.');
 for(let i=0;i<150;i++){
  await wait(i<4?1500:3000);
  const a=await api('/office/pc?id='+encodeURIComponent(sent.id));
  if(a.pending){say('بانتظار لابتوب حارث حتى يكمل المهمة…');continue;}
  if(a.state==='failed'||a.error||a.data?.error)throw Error(a.error||a.data?.error||'فشلت المهمة');
  return a.data||{};
 }
 throw Error('لابتوب حارث ما رد.');
}
function condensedView(data){
 currentCondensed=data.complete&&data.condensed?data.condensed:null;
 $('sendCondensedGo').hidden=!currentCondensed;
 $('resultCard').hidden=false;
 const saving=data.stats?.saved_pct_approx;
 $('resultMeta').textContent=`ملخص محلي · التوفير التقديري ${Number.isFinite(saving)?saving+'%':'غير محسوب'} · ${
  data.complete?'القراءة مكتملة نصياً':'الملف يحوي صفحات غير مقروءة'}`;
 lastText=data.summary_preview||'الملخص محفوظ على لابتوب حارث.';
 $('studyText').textContent=lastText;
 const warnings=[...(data.missing_ocr_pages?.length?[`صفحات تحتاج OCR: ${data.missing_ocr_pages.join('، ')}`]:[]),
  ...(data.preview_truncated?['المعاينة مختصرة؛ النسخة الكاملة محفوظة بالمسار المبين أدناه.']:[]),
  ...(data.summary?['مسار الملخص: '+data.summary]:[]),
  ...(data.fields_file?['مسار الحقول: '+data.fields_file]:[]),
  ...(!data.condensed?['الملخص كبير للاستدعاء المباشر من الواجهة. راجع الملف الكامل على اللابتوب.']:[])];
 $('missingList').replaceChildren(...warnings.map(message=>{const li=document.createElement('li');li.textContent='• '+message;return li;}));
}
async function study(op='tender_study'){
 if(busy)return;
 busy=true;$('studyGo').disabled=true;$('condenseGo').disabled=true;
 try{
  const file=selectedPdf();
  currentCondensed=null;$('sendCondensedGo').hidden=true;
  say(op==='tender_condense'?'جاري التكثيف محلياً على لابتوب حارث…':'جاري دراسة المناقصة بالقواعد…');
  const data=await factoryJob(op,file,op==='tender_condense'?{kind:'general',ocr:'none'}:{});
  if(op==='tender_condense'){
   condensedView(data);
   say(data.complete?'ملخص جاهز للمراجعة. ما انصرف أي مبلغ ذكاء.':'الملخص ناقص؛ راجع الصفحات المصوّرة أول.',!data.complete);
  }else{
   show(data);say('الدراسة بالقواعد جاهزة؛ راجع الأصل قبل قرار المدير.');
  }
 }catch(e){say('تعذرت المهمة: '+e.message,true);}
 finally{busy=false;$('studyGo').disabled=false;$('condenseGo').disabled=false;}
}
async function paidCondensedStudy(){
 if(busy||!currentCondensed)return;
 // Never spend API budget merely because the user generated a local summary.
 if(!window.confirm('راح ينرسل الملخص النصي إلى Claude وتُحسب كلفة حسب الاستعمال. لازم تراجع أصل الدعوة. توافق؟'))return;
 busy=true;$('sendCondensedGo').disabled=true;
 try{
  const file=selectedPdf();
  say('جارٍ تدقيق البصمة والميزانية ثم دراسة الملخص…');
  const data=await api('/api/aqsa/v1/suhail/documents/study',{method:'POST',
   headers:{'Content-Type':'application/json'},
   body:JSON.stringify({request_id:crypto.randomUUID(),tender_id:'h-'+Date.now(),name:file.name,
    task:'new_study',pdf_base64:toB64(await file.arrayBuffer()),
    consent:'I_APPROVE_PAID_AI_REQUEST',condensed:currentCondensed})});
  if(data.ok===false)throw Error(data.reason||'تعذر تشغيل الذكاء ضمن الميزانية.');
  show(data.study||{});
  say('دراسة الملخص وصلت؛ ما تخوّل بناء الحزمة بدون قرار المدير.');
 }catch(e){say('تعذرت الدراسة المدفوعة: '+e.message,true);}
 finally{busy=false;$('sendCondensedGo').disabled=false;}
}
$('studyGo').addEventListener('click',()=>void study());
$('condenseGo').addEventListener('click',()=>void study('tender_condense'));
$('sendCondensedGo').addEventListener('click',()=>void paidCondensedStudy());
$('pdfFile').addEventListener('change',()=>{
 currentCondensed=null;
 $('sendCondensedGo').hidden=true;
});
$('copyStudy').addEventListener('click',async()=>{try{await navigator.clipboard.writeText(lastText);say('انتسخت الدراسة.');}catch{say('ما گدرت أنسخ؛ حدّد النص بإيدك.',true);}});
void sessionCheck();
