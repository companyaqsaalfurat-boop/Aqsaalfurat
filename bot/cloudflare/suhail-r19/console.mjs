// Browser console is pilot-only and requires the existing AQSA LIVE owner session.
export const consoleHtml = `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>سُهيل R19 | انتقال ملفات المكتب</title>
<style>
:root{font-family:system-ui,"Segoe UI",sans-serif;color:#173943;background:#eff7f4}
*{box-sizing:border-box}body{margin:0;padding:24px}main{max-width:930px;margin:auto}
header{display:flex;align-items:center;justify-content:space-between;gap:15px}
a{color:#1c5d61}h1{font-size:clamp(24px,4vw,36px)}p{line-height:1.9;color:#547178}
section{background:#fff;border:1px solid #d0e5dc;border-radius:20px;padding:24px;margin:20px 0;box-shadow:0 12px 40px #205b4b12}
label{display:block;font-weight:600;margin:16px 0 5px}input,textarea{width:100%;border:1px solid #accbc3;border-radius:10px;padding:12px;font:inherit;color:#173943;background:#f9fdfa}
textarea{min-height:144px;resize:vertical}button,.link{display:inline-block;background:#24665f;color:#fff;border:0;border-radius:10px;padding:13px 17px;font:inherit;margin:10px 0 4px;cursor:pointer}
button:disabled,.link.disabled{opacity:.4;pointer-events:none}#status,#message{white-space:pre-wrap;overflow-wrap:anywhere}
#status{background:#f2f8f6;border-radius:12px;padding:12px}#message{min-height:26px}
.warn{border-inline-start:4px solid #b18c4b;padding-inline-start:12px}footer{font-size:13px}
</style></head><body><main><header><div><small>شركة أقصى الفرات · نسخة تجريبية محلية/مرحلية</small><h1>سُهيل R19 — رحلة المسودة</h1></div><a href="/suhail-app/">العودة لسُهيل</a></header>
<p class="warn">هذا الطابور التجريبي مخصص لمسودات الكتب فقط. لا يقبل تقديم عطاءات، ولا يصدر رقم كتاب رسمي، ولا يرسل للطابعة تلقائياً. لازم تفحص Word بنفسك قبل الإذن بنقله لجهاز الطباعة.</p>
<section><h2>1. إنشاء مسودة على لابتوب المراجعة</h2>
<form id="letter"><label for="recipient">إلى الجهة</label><input id="recipient" minlength="3" maxlength="160" required autocomplete="off">
<label for="subject">الموضوع</label><input id="subject" minlength="4" maxlength="180" required autocomplete="off">
<label for="body">نص الكتاب المعتمد للمسودة (بدون تخمين)</label><textarea id="body" minlength="10" maxlength="3000" required></textarea>
<button id="send">إضافة مهمة مراجعة</button></form></section>
<section><h2>2. حالة المهمة والتحميل</h2><p id="status">لم تُنشأ مهمة بعد.</p>
<button type="button" id="refresh" disabled>تحديث الحالة</button> <a class="link disabled" id="download" href="#" download>تنزيل Word للمراجعة</a>
<div><label><input id="verified" type="checkbox" style="width:auto"> راجعت ملف Word وتأكدت من محتواه وبصمته، وأوافق فقط على نقله لجهاز الطباعة (بدون طباعة)</label>
<button type="button" id="approve" disabled>اعتماد النقل لجهاز الطباعة</button></div>
</section><p id="message" role="status" aria-live="polite"></p><footer>R19 Pilot — لا يوجد رفع إنتاجي أو إرسال خارجي في هذا النموذج.</footer></main>
<script type="module" src="/api/aqsa/v1/r19/console.js"></script></body></html>`;
export const consoleJs = `
const $=id=>document.getElementById(id);
let csrf='',job=null;
const msg=(text)=>{$('message').textContent=text;};
async function api(path,method='GET',data){
 const r=await fetch('/api/aqsa/v1/'+path,{method,credentials:'same-origin',headers:{
 ...(method==='POST'?{'x-aqsa-csrf':csrf,'content-type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})});
 const v=await r.json();if(!r.ok)throw Error(v.error||'REQUEST_FAILED');return v;
}
function render(){
 if(!job)return;
 $('status').textContent='رقم المهمة: '+job.job_id+'\\nالحالة: '+job.state+
 (job.artifact_sha256?'\\nبصمة Word SHA-256: '+job.artifact_sha256:'')+
 (job.error?'\\nتحتاج مراجعة: '+job.error:'');
 $('refresh').disabled=false;
 const ready=['review_ready','print_authorized','printer_leased','printer_staged'].includes(job.state);
 $('download').classList.toggle('disabled',!ready);
 $('download').href=ready?'/api/aqsa/v1/r19/jobs/'+encodeURIComponent(job.job_id)+'/download':'#';
 $('approve').disabled=job.state!=='review_ready'||!$('verified').checked;
}
async function refresh(){if(!job)return;job=await api('r19/jobs/'+encodeURIComponent(job.job_id));render();}
try{const s=await api('session');if(s.role!=='owner')throw Error('OWNER_REQUIRED');csrf=s.csrf_token;msg('الجلسة مفعّلة؛ إرسال أي مسودة يتطلب إدخال الحقول كاملة.');}
catch(e){msg('تسجيل الدخول من سُهيل مطلوب: '+e.message);$('send').disabled=true;}
$('letter').addEventListener('submit',async e=>{
 e.preventDefault();$('send').disabled=true;msg('إرسال المهمة...');
 try{
  const req={request_id:crypto.randomUUID(),recipient:$('recipient').value,subject:$('subject').value,body:$('body').value};
  job=await api('r19/jobs','POST',req);$('verified').checked=false;render();msg('المهمة بالطابور، انتظر تنفيذ لابتوب المراجعة.');
 }catch(e){msg('تعذر الإنشاء: '+e.message);}finally{$('send').disabled=false;}
});
$('refresh').addEventListener('click',()=>refresh().catch(e=>msg(e.message)));
$('verified').addEventListener('change',render);
$('approve').addEventListener('click',async()=>{
 if(!job||job.state!=='review_ready'||!$('verified').checked)return;
 $('approve').disabled=true;
 try{job=await api('r19/jobs/'+encodeURIComponent(job.job_id)+'/approve','POST',{sha256:job.artifact_sha256});
  $('verified').checked=false;render();msg('تم السماح بنقل الملف نفسه إلى جهاز الطباعة؛ لا توجد طباعة تلقائية.');}
 catch(e){msg('العملية مرفوضة: '+e.message);await refresh().catch(()=>{});}
});
`;
