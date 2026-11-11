import {hasCap} from './caps.mjs';
// «ادرس مناقصة»: الـ PDF يروح لـ laptop_command على لابتوب حارث (target=factory، op=tender_study)،
// ومحرك المصنع (tender_engine.study) يرجّع دراسة للمراجعة. ما يبني ولا يطبع ولا يقرر.
const $=id=>document.getElementById(id);
const MAX=11*1024*1024;
let authenticated=false,busy=false,lastText='',currentCondensed=null,csrf='',lastJobId='',evidenceSource='';
const say=(msg,bad=false)=>{$('status').textContent=msg;$('status').classList.toggle('bad',bad);};
const wait=ms=>new Promise(r=>setTimeout(r,ms));

async function sessionCheck(){
 try{
  const r=await fetch('/api/aqsa/v1/session',{credentials:'same-origin',cache:'no-store'});
  const d=r.ok?await r.json():null;
  if(!hasCap(d,'op.tenders.study'))throw Error('SESSION_REQUIRED');
  authenticated=true;csrf=d.csrf_token||'';$('sessionNotice').textContent='✓ جلسة موثقة. الدراسة تحتاج رمز المكتب أيضاً.';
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
 lastJobId=String(sent.id);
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
   void indexEvidence(data);
   say(data.complete?'ملخص جاهز للمراجعة. ما انصرف أي مبلغ ذكاء.':'الملخص ناقص؛ راجع الصفحات المصوّرة أول.',!data.complete);
  }else{
   show(data);say('الدراسة بالقواعد جاهزة؛ راجع الأصل قبل قرار المدير.');
  }
 }catch(e){say('تعذرت المهمة: '+e.message,true);}
 finally{busy=false;$('studyGo').disabled=false;$('condenseGo').disabled=false;}
}
const PAID_ERRORS={TENDER_BUDGET_EXCEEDED:'وصلت المناقصة سقف كلفتها الشهري؛ ما انصرف شي.',
 TENDER_BUDGET_CAPS_INVALID:'إعداد سقف المناقصة غلط بالخادم؛ الاستدعاء المدفوع موقوف لحد ما ينصلح.',
 TENDER_BUDGET_UNAVAILABLE:'سجل الكلفة غير متاح؛ الاستدعاء المدفوع موقوف.'};
const usd=micros=>'$'+(micros/1e6).toFixed(micros<10000?4:2);
// نفس الملف = نفس رقم المناقصة، فالسقف الشهري للمناقصة يتراكم صح (رقم عشوائي كل مرة يفشّل السقف).
async function tenderIdFor(file){
 const d=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
 return 'h-'+[...new Uint8Array(d)].slice(0,8).map(b=>b.toString(16).padStart(2,'0')).join('');
}
function estimateText(est){
 if(est.cached)return 'الجواب محفوظ من قبل: الكلفة صفر.';
 return `الكلفة المتوقعة بين ${usd(est.estimate_micros_min)} و${usd(est.estimate_micros_max)} (${est.model}).`+
  (est.would_exceed_tender_cap?`\nتنبيه: هذا يتجاوز سقف المناقصة الشهري (${usd(est.tender_cap_micros)})، فالخادم راح يرفضه.`:'');
}
async function paidCondensedStudy(){
 if(busy||!currentCondensed)return;
 busy=true;$('sendCondensedGo').disabled=true;
 try{
  const file=selectedPdf();
  const base={tender_id:await tenderIdFor(file),name:file.name,task:'new_study',
   pdf_base64:toB64(await file.arrayBuffer()),condensed:currentCondensed};
  const post=body=>api('/api/aqsa/v1/suhail/documents/study',{method:'POST',
   headers:{'Content-Type':'application/json'},body:JSON.stringify({request_id:crypto.randomUUID(),...base,...body})});
  say('جارٍ حساب الكلفة المتوقعة (بدون صرف)…');
  const est=await post({dry_run:true});
  // Never spend API budget merely because the user generated a local summary.
  if(!window.confirm(`راح ينرسل الملخص النصي إلى Claude وتُحسب كلفة حسب الاستعمال.\n${estimateText(est)}\nلازم تراجع أصل الدعوة. توافق؟`)){
   say('انلغى الإرسال؛ ما انصرف شي.');return;
  }
  say('جارٍ تدقيق البصمة والميزانية ثم دراسة الملخص…');
  const data=await post({consent:'I_APPROVE_PAID_AI_REQUEST'});
  if(data.ok===false)throw Error(data.reason||'تعذر تشغيل الذكاء ضمن الميزانية.');
  show(data.study||{});
  say('دراسة الملخص وصلت؛ ما تخوّل بناء الحزمة بدون قرار المدير.');
 }catch(e){say('تعذرت الدراسة المدفوعة: '+(PAID_ERRORS[e.message]||e.message),true);}
 finally{busy=false;$('sendCondensedGo').disabled=false;}
}
// ---- ذاكرة الأدلة (EVIDENCE-MEMORY): فهرسة الملخص بالصفحة والسؤال بالقواعد. مطفية بالخادم = القسم يبقى مخفي.
async function evidenceApi(path,options={}){
 const r=await fetch(path,{...options,credentials:'same-origin',cache:'no-store',
  headers:{...options.headers,...(options.method==='POST'?{'Content-Type':'application/json','X-Aqsa-Csrf':csrf}:{})}});
 let body;try{body=await r.json();}catch{}
 if(!r.ok)throw Object.assign(Error(body?.error||('HTTP '+r.status)),{code:body?.error,status:r.status});
 return body;
}
async function indexEvidence(data){
 $('evidenceCard').hidden=true;evidenceSource='';
 if(!data?.evidence||!lastJobId||!csrf)return;
 try{
  const r=await evidenceApi('/api/aqsa/v1/evidence/ingest',{method:'POST',body:JSON.stringify({job_id:lastJobId})});
  evidenceSource=r.source_sha256;
  $('evidenceMeta').textContent=`انفهرست ${r.facts} حقيقة من ${r.pages} صفحة.`+(r.complete?'':' تنبيه: بالوثيقة صفحات غير مقروءة.');
  $('evidenceAnswers').replaceChildren();
  $('evidenceCard').hidden=false;
 }catch(e){if(e.code!=='EVIDENCE_DISABLED')say('الملخص جاهز، بس فهرسة الأدلة تعذرت: '+e.message,true);}
}
function answerItem(a){
 const li=document.createElement('li');
 li.className=a.kind==='ai_suggestion'?'evidence-ai':'evidence-doc';
 const head=document.createElement('strong');
 head.textContent=`${a.label} — ${a.display}${a.verified?' ✓ معتمد':''}`;
 const quote=document.createElement('blockquote');
 quote.textContent=a.quote;          // نص الوثيقة بيانات: textContent بس
 li.append(head,quote);
 if(!a.verified){
  const ok=document.createElement('button');ok.type='button';ok.textContent='اعتمد بعد مراجعة الأصل';
  ok.addEventListener('click',async()=>{
   try{await evidenceApi('/api/aqsa/v1/evidence/approve',{method:'POST',body:JSON.stringify({fact_id:a.fact_id})});
    ok.remove();head.textContent+=' ✓ معتمد';}
   catch(e){say('ما انعتمدت: '+(e.status===403?'ما عندك صلاحية الاعتماد.':e.message),true);}
  });
  li.append(ok);
 }
 return li;
}
async function askEvidence(){
 const q=$('evidenceQ').value.trim();
 if(!q||!evidenceSource)return;
 try{
  const r=await evidenceApi('/api/aqsa/v1/evidence/ask?source='+encodeURIComponent(evidenceSource)+'&q='+encodeURIComponent(q));
  $('evidenceAnswers').replaceChildren(...r.answers.map(answerItem));
  $('evidenceMeta').textContent=r.reason==='NO_RULE_FOR_QUESTION'?'القواعد ما تعرف هذا السؤال. جرّب: شروط الدفع، مدة التنفيذ، الغرامات، التأمينات، السيولة، العمل المماثل.'
   :r.reason==='NOT_FOUND_IN_DOCUMENT'?'ما لكيت هذا بالوثيقة بالقواعد؛ راجع الأصل.':`${r.answers.length} جواب من الوثيقة. راجع الصفحة بالأصل قبل أي قرار.`;
 }catch(e){say('تعذر السؤال: '+e.message,true);}
}
$('evidenceAsk').addEventListener('click',()=>void askEvidence());
$('evidenceQ').addEventListener('keydown',e=>{if(e.key==='Enter')void askEvidence();});
$('studyGo').addEventListener('click',()=>void study());
$('condenseGo').addEventListener('click',()=>void study('tender_condense'));
$('sendCondensedGo').addEventListener('click',()=>void paidCondensedStudy());
$('pdfFile').addEventListener('change',()=>{
 currentCondensed=null;evidenceSource='';$('evidenceCard').hidden=true;
 $('sendCondensedGo').hidden=true;
});
$('copyStudy').addEventListener('click',async()=>{try{await navigator.clipboard.writeText(lastText);say('انتسخت الدراسة.');}catch{say('ما گدرت أنسخ؛ حدّد النص بإيدك.',true);}});
void sessionCheck();
