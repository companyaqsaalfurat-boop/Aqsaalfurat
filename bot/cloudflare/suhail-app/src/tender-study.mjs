// «ادرس مناقصة»: الـ PDF يروح لـ laptop_command على لابتوب حارث (target=factory، op=tender_study)،
// ومحرك المصنع (tender_engine.study) يرجّع دراسة للمراجعة. ما يبني ولا يطبع ولا يقرر.
const $=id=>document.getElementById(id);
const MAX=11*1024*1024;
let authenticated=false,busy=false,lastText='';
const say=(msg,bad=false)=>{$('status').textContent=msg;$('status').classList.toggle('bad',bad);};
const wait=ms=>new Promise(r=>setTimeout(r,ms));

async function sessionCheck(){
 try{
  const r=await fetch('/api/aqsa/v1/session',{credentials:'same-origin',cache:'no-store'});
  const d=r.ok?await r.json():null;
  if(d?.role!=='owner')throw Error('SESSION_REQUIRED');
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
async function study(){
 if(busy)return;
 if(!authenticated){say('سجّل دخول سُهيل أول.',true);return;}
 const file=$('pdfFile').files?.[0];
 if(!file){say('اختار ملف PDF.',true);return;}
 if(!/\.pdf$/i.test(file.name)||file.size>MAX){say('لازم PDF ولحد 11 ميغا.',true);return;}
 busy=true;$('studyGo').disabled=true;
 try{
  say('يرفع الملف للابتوب حارث…');
  const sent=await api('/office/pc',{method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({target:'factory',op:'tender_study',args:{name:file.name.slice(0,160),b64:toB64(await file.arrayBuffer())}})});
  if(!sent.id)throw Error('ما انسجل الطلب.');
  for(let i=0;i<150;i++){
   await wait(i<4?1500:3000);
   const a=await api('/office/pc?id='+encodeURIComponent(sent.id));
   if(a.pending){say(i>6?'بعدنا ننتظر لابتوب حارث… (لازم يكون شغّال وبرنامج المصنع يشتغل)':'لابتوب حارث يقرا الوثائق…');continue;}
   show(a.data||{});say('الدراسة جاهزة. راجع الأصل قبل قرار المدير.');return;
  }
  throw Error('لابتوب حارث ما رد.');
 }catch(e){say('تعذرت الدراسة: '+e.message,true);}
 finally{busy=false;$('studyGo').disabled=false;}
}
$('studyGo').addEventListener('click',()=>void study());
$('copyStudy').addEventListener('click',async()=>{try{await navigator.clipboard.writeText(lastText);say('انتسخت الدراسة.');}catch{say('ما گدرت أنسخ؛ حدّد النص بإيدك.',true);}});
void sessionCheck();
