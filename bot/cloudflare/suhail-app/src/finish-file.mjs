/**
 * Suhail private document studio bridge.
 * Documents stay on this laptop. Only an explicitly consented paragraph can
 * use authenticated cloud wording; formatting uses the paired loopback service.
 * Human confirmation is required for every paid wording request.
 */
import {loadAiPreference} from './ai-preference.mjs';
function initFinishFile(){
 if(!document.getElementById("finishConnect"))return; // مركز الملفات يستورد هذا الملف بس؛ عناصر «خلّصلي الملف» ما موجودة فيه
const $=id=>document.getElementById(id);
const FONTS=new Set(['Arial','Tahoma','Traditional Arabic','Amiri','Noto Naskh Arabic','DejaVu Sans']);
let connected=false,capabilities=null,cloudCapabilities=null,active=false,approvedRewrite=null,lastSuggestedSource='',outputs=[];
const sourceInput=$('finishSource');
const box=$('finishStatus');
function show(text,bad=false){box.textContent=text;box.classList.toggle('bad',bad);}
function clearProposal(){
 approvedRewrite=null;lastSuggestedSource='';
 $('finishAiConsent').checked=false;$('finishAiResult').value='';
 $('finishAiResult').readOnly=true;$('finishAiApprove').disabled=true;
}
function refresh(){
 $('finishRun').disabled=active||!connected||!sourceInput.files.length;
 $('finishAiSuggest').disabled=active||!connected||!capabilities?.ai_configured||
  !$('finishAiConsent').checked||$('finishAiSource').value.trim().length<20;
}
const host=()=>{
 const n=Number($('finishPort').value);
 if(!Number.isSafeInteger(n)||n<1024||n>65535)throw Error('رقم المنفذ غير صحيح.');
 return `http://127.0.0.1:${n}`;
};
async function api(path,{method='GET',data}={}){
 const token=$('finishToken').value.trim();
 if(!/^[a-f0-9]{64}$/.test(token))throw Error('أدخل رمز الاقتران المحلي المكوّن من 64 خانة.');
 const response=await fetch(host()+path,{
  mode:'cors',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',method,
  headers:{'x-suhail-local-token':token,...(data?{'content-type':'application/json'}:{})},
  ...(data?{body:JSON.stringify(data)}:{})
 });
 let body;try{body=await response.json();}catch{}
 if(!response.ok)throw Error(body?.error||`LOCAL_HTTP_${response.status}`);
 return body;
}
function errorText(err){
 const raw=String(err?.message||err);
 const explanations={
  AI_NOT_CONFIGURED:'Claude API مو مضبوط على الاستوديو المحلي بعد. التنسيق يشتغل مجاناً.',
  AI_CONSENT_OR_TEXT_REQUIRED:'لازم توافق صراحة وتلصق فقرة طولها مناسب.',
  REWRITE_SOURCE_NOT_UNIQUE:'الفقرة الأصلية مو موجودة مرة واحدة بملف Word، ما راح أعدل النص تخميناً.',
  REWRITE_COMPLEX_PARAGRAPH:'الفقرة بيها تنسيق معقّد؛ خلي تعديلها يدوياً داخل Word.',
  DOCUMENT_FORMAT_BUSY:'المحرك مشغول بملف آخر.',
  LOCAL_TOKEN_REQUIRED:'رمز الاقتران غير صحيح أو تبدّل بعد إعادة تشغيل الاستوديو.',
  SITE_SCOPE_REFUSED:'رابط الموقع غير مصرح له بالوصول لهذا المسار.',
  INVALID_FORMAT_REQUEST:'خيارات التنسيق غير صالحة.',
  AI_PROVIDER_UNAVAILABLE:'تعذر الاتصال بخدمة الذكاء. لم يُطبّق أي تعديل.',
  AI_PROVIDER_REJECTED:'مزود الذكاء رفض الطلب؛ تأكد من المفتاح والنموذج والرصيد.',
  CLOUD_WORDING_UNAVAILABLE:'تعذر الوصول لخدمة الصياغة بالموقع. لم يُطبّق أي تعديل.',
  AI_PROVIDER_NOT_APPROVED:'الخدمة المختارة غير مفعلة. اختار خدمة متاحة من إعدادات الذكاء.',
  BUDGET_EXCEEDED:'وصلت ميزانية النص إلى حدها. التنسيق المحلي يبقى متاحاً.',
  WORDING_OUTPUT_INCOMPLETE:'الاقتراح انقطع لطول النص. جرّب فقرة أقصر وراجعها قبل الاعتماد.',
  WORDING_NUMERIC_FACTS_CHANGED:'الاقتراح غيّر أرقاماً، لذلك رُفض. النص الأصلي محفوظ.',
  DOCUMENT_FORMAT_FAILED:'تعذر تنسيق المستند، الأصل محفوظ.',
  INVALID_REWRITE:'النص المعدّل غير صالح.',
  REWRITE_DOCX_ONLY:'تعديل الصياغة متاح على Word فقط.'
 };
 if(err instanceof TypeError)return 'تعذر الوصول للمحرك المحلي. شغّل الاستوديو على نفس اللابتوب وراجع SUHAIL_SITE_ORIGIN وقيود المتصفح.';
 return explanations[raw]||raw;
}
async function encodeFile(file){
 if(!file||file.size>8*1048576||file.size===0||!/\.(docx|pdf)$/i.test(file.name))
  throw Error('اختر DOCX أو PDF من 1 بايت إلى 8MB.');
 const bytes=new Uint8Array(await file.arrayBuffer());
 const chunks=[];
 for(let i=0;i<bytes.length;i+=8192)chunks.push(String.fromCharCode(...bytes.subarray(i,i+8192)));
 return btoa(chunks.join(''));
}
function settings(){
 const font=$('finishFont').value;
 const size=Number($('finishSize').value),spacing=Number($('finishSpacing').value);
 const headings=$('finishHeadings').value;
 if(!FONTS.has(font)||![16,18,20,22].includes(size)||
   ![1.2,1.35,1.6].includes(spacing)||!['preserve','structured'].includes(headings))
  throw Error('خيارات التنسيق غير صالحة.');
 return {font,size,spacing,break_colon:$('finishBreak').checked,headings};
}
function bufferOf(b64){
 const data=atob(b64);const bytes=new Uint8Array(data.length);
 for(let i=0;i<data.length;i++)bytes[i]=data.charCodeAt(i);
 return bytes;
}
async function checkedBlob(artifact){
 const bytes=bufferOf(artifact.base64);
 if(bytes.length!==artifact.bytes)throw Error('FORMAT_OUTPUT_INTEGRITY_FAILED');
 const digest=await crypto.subtle.digest('SHA-256',bytes);
 const hash=[...new Uint8Array(digest)].map(c=>c.toString(16).padStart(2,'0')).join('');
 if(hash!==artifact.sha256)throw Error('FORMAT_OUTPUT_INTEGRITY_FAILED');
 const type=artifact.name.endsWith('.pdf')?'application/pdf':
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
 return new Blob([bytes],{type});
}
async function download(artifact){
 try{
  const blob=await checkedBlob(artifact),url=URL.createObjectURL(blob);
  const suffix=artifact.name.endsWith('.pdf')?'.pdf':'.docx';
  const stem=(sourceInput.files[0]?.name||'SUHAIL').replace(/\.[^.]+$/,'').replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').slice(0,70);
  const anchor=document.createElement('a');
  anchor.href=url;anchor.download=stem+'_FINISHED'+suffix;
  document.body.append(anchor);anchor.click();anchor.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
 }catch(e){show('حظر التحميل: '+errorText(e),true);}
}
function renderOutputs(result){
 const el=$('finishResults');el.replaceChildren();
 outputs=result.files||[];
 const p=document.createElement('p');
 p.textContent=result.counts?.pages_enlarged
  ?`تم تكبير ${result.counts.pages_enlarged} صفحة PDF بصرياً. لم يُعد تحرير نص PDF.`
  :`تم تنسيق ${result.counts?.paragraphs_formatted||0} فقرة؛ تغييرات الصياغة المعتمدة: ${result.counts?.approved_rewrites_applied||0}.`;
 el.append(p);
 for(const item of outputs){
  const btn=document.createElement('button');
  btn.type='button';btn.textContent=item.name.endsWith('.pdf')?'تنزيل PDF':'تنزيل Word';
  btn.addEventListener('click',()=>void download(item));el.append(btn);
 }
 if(result.warnings?.length){
  const w=document.createElement('p');
  w.textContent='تنبيهات: '+result.warnings.join('، ');
  el.append(w);
 }
 if(!outputs.some(x=>x.name.endsWith('.pdf'))){
  const p=document.createElement('p');p.textContent='ملف PDF مو متوفر من المحرك. ثبّت LibreOffice على الجهاز أو صدّره من Word.';el.append(p);
 }
}
async function sessionAllowed(){
 const r=await fetch('/api/aqsa/v1/session',{credentials:'same-origin',cache:'no-store'});
 if(!r.ok)return false;const data=await r.json();
 return ['owner','director'].includes(data?.role)&&!!data.company_id;
}
$('finishConnect').addEventListener('click',async()=>{
 try{
  if(!(await sessionAllowed()))throw Error('سجّل دخولك بصلاحية المدير أولاً.');
  capabilities=await api('/api/documents/capabilities');
  if(!capabilities?.format)throw Error('LOCAL_FORMAT_UNAVAILABLE');
  cloudCapabilities=await fetch('/api/aqsa/v1/suhail/ai/providers',{credentials:'same-origin',cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null);
  capabilities={...capabilities,ai_configured:capabilities.ai_configured||cloudCapabilities?.wording_enabled===true};
  connected=true;
  show('✓ اتصال آمن بمحرك المستندات على نفس اللابتوب. '+(capabilities.ai_configured?'الصياغة متاحة بعد موافقتك؛ إرسال الفقرة فقط.':'التنسيق متاح؛ الصياغة المدفوعة غير مفعّلة.'));
 }catch(e){connected=false;capabilities=null;show(errorText(e),true);}finally{refresh();}
});
$('finishDisconnect').addEventListener('click',()=>{
 connected=false;capabilities=null;$('finishToken').value='';clearProposal();
 show('تم قطع الاقتران. لا توجد ملفات مخزونة بالموقع.');refresh();
});
for(const id of ['finishPort','finishToken']){
 $(id).addEventListener('input',()=>{connected=false;capabilities=null;clearProposal();refresh();});
}
sourceInput.addEventListener('change',()=>{
 clearProposal();$('finishAiSource').value='';$('finishResults').replaceChildren();
 const pdf=/\.pdf$/i.test(sourceInput.files[0]?.name||'');
 for(const id of ['finishFont','finishSize','finishSpacing','finishBreak','finishHeadings'])
  $(id).disabled=pdf;
 refresh();
});
$('finishAiSource').addEventListener('input',()=>{clearProposal();refresh();});
$('finishAiConsent').addEventListener('change',refresh);
$('finishAiResult').addEventListener('input',()=>{
 approvedRewrite=null;
 show('تغيّر الاقتراح. راجعه واعتمد الصياغة مرة ثانية قبل تطبيقها على Word.');
});
$('finishAiClear').addEventListener('click',()=>{clearProposal();show('ألغي اقتراح الصياغة؛ المستند الأصلي بدون تغيير.');refresh();});
$('finishAiSuggest').addEventListener('click',async()=>{
 const text=$('finishAiSource').value.trim();
 if(!connected||!$('finishAiConsent').checked||text.length<20||text.length>1800)return;
 const chosen=loadAiPreference(['claude','openai','gemini'],undefined,'wording');
 if(cloudCapabilities?.wording_enabled&&chosen&&!cloudCapabilities.wording_available?.includes(chosen)){show(errorText(Error('AI_PROVIDER_NOT_APPROVED')),true);return;}
 if(!window.confirm('راح تنرسل الفقرة المكتوبة فقط لخدمة الذكاء المختارة، وتُحسب من ميزانية النص. توافق؟'))return;
 approvedRewrite=null;$('finishAiApprove').disabled=true;
 active=true;refresh();show('جاري طلب اقتراح صياغة واحد…');
 try{
  let result;
  if(cloudCapabilities?.wording_enabled){
   const session=await fetch('/api/aqsa/v1/session',{credentials:'same-origin',cache:'no-store'}).then(r=>r.json());
   let response;try{response=await fetch('/api/aqsa/v1/suhail/wording/suggest',{method:'POST',credentials:'same-origin',cache:'no-store',
    headers:{'content-type':'application/json','x-aqsa-csrf':session.csrf_token},
    body:JSON.stringify({request_id:crypto.randomUUID(),purpose:'wording_only',text,consent:'I_APPROVE_PAID_AI_REQUEST',...(chosen?{provider:chosen}:{})})});}
   catch{throw Error('CLOUD_WORDING_UNAVAILABLE');}
   result=await response.json();if(!response.ok)throw Error(result.error||'CLOUD_WORDING_UNAVAILABLE');
  }else result=await api('/api/documents/ai/suggest',{method:'POST',data:{purpose:'wording_only',consent:'I_APPROVE_PAID_AI_REQUEST',text}});
  lastSuggestedSource=text;
  $('finishAiResult').value=result.suggestion;
  $('finishAiResult').readOnly=false;
  $('finishAiApprove').disabled=false;
  show('وصل الاقتراح. راجع الحقائق والأرقام والمعنى، بعدها اختار اعتماد الصياغة. ما تغيّر أي ملف.');
 }catch(e){show(errorText(e),true);}
 finally{active=false;refresh();}
});
$('finishAiApprove').addEventListener('click',()=>{
 const source=lastSuggestedSource,replacement=$('finishAiResult').value.trim();
 if(!source||!replacement||!sourceInput.files[0]||!/\.docx$/i.test(sourceInput.files[0].name))
  return show('اعتماد الصياغة متاح على ملف DOCX فقط.',true);
 if(!window.confirm('راجعت النص والأرقام والالتزامات وتوافق على تطبيق هذا التغيير على نسخة Word جديدة فقط؟'))return;
 approvedRewrite={source,replacement};
 show('✓ تم اعتماد اقتراح الصياغة. اضغط «رتّب الملف» لإنتاج Word جديد مع التغيير؛ الأصل ما يتغيّر.');
});
$('finishForm').addEventListener('submit',async event=>{
 event.preventDefault();
 if(active||!connected)return;
 active=true;refresh();$('finishResults').replaceChildren();
 show('جاري ترتيب النسخة على جهازك. ماكو إرسال لأي مزود AI…');
 try{
  if(!(await sessionAllowed()))throw Error('انتهت جلسة المدير. سجّل دخولك مرة أخرى.');
  const file=sourceInput.files[0],base64=await encodeFile(file);
  const result=await api('/api/documents/format',{method:'POST',data:{
   name:file.name,base64,...($('finishRecipe').value==='custom'?{settings:settings()}:{recipe_id:$('finishRecipe').value}),
   ...(approvedRewrite?{rewrite:approvedRewrite,approve_rewrite:true}:{})
  }});
  renderOutputs(result);
  show('✓ نسخة جديدة جاهزة للتنزيل. راجعها في Word أو PDF قبل أي اعتماد أو طباعة.');
 }catch(e){show(errorText(e),true);}
 finally{active=false;refresh();}
});
const STORE='suhail_finish_style_v1';
try{
 const values=JSON.parse(localStorage.getItem(STORE)||'null');
 if(values&&FONTS.has(values.font)&&[16,18,20,22].includes(values.size)&&
    [1.2,1.35,1.6].includes(values.spacing)&&['preserve','structured'].includes(values.headings)){
  $('finishFont').value=values.font;$('finishSize').value=String(values.size);
  $('finishSpacing').value=String(values.spacing);$('finishHeadings').value=values.headings;
  $('finishBreak').checked=values.break_colon===true;
 }
}catch{}
$('finishSavePreset').addEventListener('click',()=>{
 try{localStorage.setItem(STORE,JSON.stringify(settings()));
  show('✓ حفظت خيارات التنسيق فقط للمرة الجاية؛ بدون الملف أو الرمز أو نص الصياغة.');}
 catch(e){show('تعذر حفظ خياراتك بهذا المتصفح.',true);}
});
window.addEventListener('pagehide',()=>{$('finishToken').value='';connected=false;outputs=[];clearProposal();});
refresh();
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',initFinishFile,{once:true});
else initFinishFile();
